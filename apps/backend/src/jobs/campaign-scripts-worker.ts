import { Worker } from 'bullmq';
import { bullConnection, QUEUE_NAMES, type CampaignScriptsJob } from './queues.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { uuidv7 } from '../lib/uuid.js';
import { generateScriptBatch, scoreScriptBatch, deriveBriefFromPage } from '../lib/gemini.js';
import { fetchPageText } from '../lib/landing-page.js';
import { resolveContentConfig } from '../lib/app-settings.js';
import { pushToUser } from '../realtime/io.js';
import type { ContentAgent } from '@pixel/shared';

/**
 * Campaign-scripts worker — level 1 of the content game. For a campaign it (optionally)
 * fetches the landing page to derive a topic + CTA, then writes N script candidates and
 * parks the campaign in `scripts_ready` for the human to pick winners.
 *
 * Delete-safe: all writes are scoped to non-deleted campaigns.
 */

async function setStatus(id: string, data: Record<string, unknown>): Promise<boolean> {
  const res = await prisma.contentCampaign.updateMany({ where: { id, deletedAt: null }, data });
  if (res.count === 0) return false;
  const c = await prisma.contentCampaign.findUnique({ where: { id }, select: { createdByUserId: true, status: true } });
  if (c) pushToUser(c.createdByUserId, 'campaign:updated', { id, status: c.status });
  return true;
}

export function startCampaignScriptsWorker() {
  const worker = new Worker<CampaignScriptsJob>(
    QUEUE_NAMES.CAMPAIGN_SCRIPTS,
    async (bullJob) => {
      const { campaignId } = bullJob.data;
      const campaign = await prisma.contentCampaign.findFirst({ where: { id: campaignId, deletedAt: null } });
      if (!campaign) {
        logger.warn({ campaignId }, '[content] campaign missing/deleted; skipping scripts');
        return;
      }

      const cfg = await resolveContentConfig();
      const scriptCfg = { provider: cfg.llmProvider, apiKey: cfg.geminiApiKey, model: cfg.geminiModel };

      // Derive topic + CTA from the landing page if the campaign was briefed with a URL.
      let topic = campaign.topic ?? '';
      let cta = campaign.cta ?? '';
      if (campaign.source === 'landing' && campaign.landingUrl) {
        const pageText = await fetchPageText(campaign.landingUrl);
        const derived = await deriveBriefFromPage(pageText, scriptCfg);
        topic = topic || derived.topic;
        cta = cta || derived.cta;
        await setStatus(campaignId, { topic, cta });
      }

      // Write N distinct candidates in the campaign's agent style (prompt = Settings override or default).
      const agent = campaign.agentType as ContentAgent;
      const scriptReq = { topic, agent, system: cfg.agentPrompts[agent], cta: cta || undefined, brief: campaign.brief ?? undefined };
      const batch = await generateScriptBatch(scriptReq, campaign.scriptCount, scriptCfg);

      // Auto QA score (LLM-as-judge) — best-effort; never blocks the batch.
      const scores = await scoreScriptBatch(
        batch.map((b) => ({ script: b.script, caption: b.caption })),
        scriptReq,
        scriptCfg,
      );

      // Replace any prior candidates (regeneration) then insert the fresh batch — atomically,
      // so a crash between the two can't leave the campaign with zero candidates.
      await prisma.$transaction([
        prisma.scriptCandidate.deleteMany({ where: { campaignId } }),
        prisma.scriptCandidate.createMany({
          data: batch.map((b, i) => ({
            id: uuidv7(),
            campaignId,
            idx: i + 1,
            script: b.script,
            caption: b.caption || null,
            model: b.model, // 'stub' or the Gemini model id — surfaced in the UI
            qaScore: scores[i]?.score ?? null,
            qaNotes: scores[i]?.notes ?? null,
            status: 'proposed',
          })),
        }),
      ]);

      await setStatus(campaignId, { status: 'scripts_ready', error: null });
      logger.info({ campaignId, count: batch.length }, '[content] campaign scripts ready');
    },
    { connection: bullConnection, concurrency: 3 },
  );

  worker.on('failed', async (bullJob, err) => {
    const campaignId = bullJob?.data?.campaignId;
    logger.warn({ campaignId, err: err.message }, '[content] campaign scripts job failed');
    if (campaignId && bullJob && bullJob.attemptsMade >= (bullJob.opts.attempts ?? 1)) {
      await setStatus(campaignId, { status: 'failed', error: err.message.slice(0, 500) }).catch(() => undefined);
    }
  });

  return worker;
}
