import { Worker } from 'bullmq';
import { bullConnection, QUEUE_NAMES, type ContentRenderJob } from './queues.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { generateScript, generateCaption } from '../lib/gemini.js';
import { submitAvatarVideo, pollAvatarVideo, downloadVideo } from '../lib/heygen.js';
import { putObject, presignDownload } from '../modules/storage/storage-service.js';
import { pushToUser } from '../realtime/io.js';
import { resolveContentConfig, resolveEditConfig } from '../lib/app-settings.js';
import { editingEnabled, editVideo } from '../lib/video-editor.js';
import { fetchBroll } from '../lib/broll.js';
import type { ContentAgent } from '@pixel/shared';

/**
 * Resolve the brand logo for a job's campaign (if it carries a Brand Kit) → a presigned URL the
 * editor can overlay as a watermark. Returns null when there's no campaign/brand/logo.
 */
async function resolveBrandLogoUrl(campaignId: string | null): Promise<string | null> {
  if (!campaignId) return null;
  const campaign = await prisma.contentCampaign.findUnique({ where: { id: campaignId }, select: { brandId: true } });
  if (!campaign?.brandId) return null;
  const brand = await prisma.contentBrandKit.findFirst({
    where: { id: campaign.brandId, deletedAt: null }, select: { logoStorageKey: true },
  });
  if (!brand?.logoStorageKey) return null;
  return presignDownload(brand.logoStorageKey, 3600).catch(() => null);
}

/**
 * Content-render worker — the AI avatar-video pipeline (§ Content). One BullMQ job per
 * ContentJob, walked through CONTENT_STATUS:
 *   draft → scripting (Gemini) → rendering (HeyGen) → review (MP4 in object storage).
 * A human then approves/rejects via the content module; publishing is Phase 3.
 *
 * With no HeyGen key the render step is skipped (stub) so the queue + review UX is
 * exercisable dry — the job still lands in `review`, just without an MP4.
 *
 * Runs in-process alongside the API in Phase 0 (see server.ts); split out at scale.
 */

/**
 * Patch a job's status/fields and notify its creator over realtime. Scoped to non-deleted
 * rows: if the job was soft-deleted mid-pipeline the update is a no-op (returns false) so the
 * worker never resurrects a deleted job.
 */
async function advance(id: string, data: Record<string, unknown>): Promise<boolean> {
  const res = await prisma.contentJob.updateMany({ where: { id, deletedAt: null }, data });
  if (res.count === 0) return false;
  const job = await prisma.contentJob.findUnique({
    where: { id },
    select: { createdByUserId: true, status: true, topic: true },
  });
  if (job) pushToUser(job.createdByUserId, 'content:updated', { id, status: job.status, topic: job.topic });
  return true;
}

export function startContentRenderWorker() {
  const worker = new Worker<ContentRenderJob>(
    QUEUE_NAMES.CONTENT_RENDER,
    async (bullJob) => {
      const { contentJobId } = bullJob.data;
      const job = await prisma.contentJob.findFirst({ where: { id: contentJobId, deletedAt: null } });
      if (!job) {
        logger.warn({ contentJobId }, '[content] job missing/deleted; skipping render');
        return;
      }

      // Resolve effective config (Settings UI values in DB override env).
      const cfg = await resolveContentConfig();
      const scriptCfg = { provider: cfg.llmProvider, apiKey: cfg.geminiApiKey, model: cfg.geminiModel };

      // 1) Script + caption. Reuse a human-supplied script verbatim; always ensure a caption
      //    exists (a supplied-script job would otherwise have none).
      const agent = job.agentType as ContentAgent;
      let script = job.script ?? '';
      let caption = job.caption ?? '';
      if (!script) {
        await advance(contentJobId, { status: 'scripting' });
        const result = await generateScript({ topic: job.topic, agent, system: cfg.agentPrompts[agent], brief: job.brief ?? undefined }, scriptCfg);
        script = result.script;
        caption = caption || result.caption;
        await advance(contentJobId, { script, caption });
      } else if (!caption) {
        // Human supplied the script but there's no caption yet — generate one for it.
        caption = await generateCaption({ topic: job.topic, agent, brief: job.brief ?? undefined }, script, scriptCfg);
        await advance(contentJobId, { caption });
      }

      // 2) Render — HeyGen avatar video (async) → object storage.
      await advance(contentJobId, { status: 'rendering' });

      const avatarId = job.avatarId ?? cfg.heygenAvatarId;
      if (cfg.heygenApiKey && avatarId) {
        const heygenCfg = { apiKey: cfg.heygenApiKey, dimensionW: cfg.dimensionW, dimensionH: cfg.dimensionH };
        // Resume an in-flight render on retry instead of paying for a fresh one: if a prior
        // attempt already submitted, job.heygenVideoId is set — just poll it.
        let videoId = job.heygenVideoId;
        if (!videoId) {
          videoId = await submitAvatarVideo(
            {
              script,
              avatarId,
              voiceId: job.voiceId ?? cfg.heygenVoiceId ?? undefined,
              // A per-job avatarId is assumed to be a standard avatar; the configured account
              // default carries its kind (Avatar IV "talking photo" vs standard) from settings.
              avatarKind: job.avatarId ? 'avatar' : cfg.heygenAvatarKind,
            },
            heygenCfg,
          );
          // Persist the id immediately so a retry after this point resumes rather than re-submits.
          await advance(contentJobId, { heygenVideoId: videoId });
        }
        const { videoUrl } = await pollAvatarVideo(videoId, heygenCfg);
        const buffer = await downloadVideo(videoUrl);
        // Deterministic keys (keyed by job id) so a retry overwrites the same object instead
        // of leaving an orphaned MP4 in storage on every attempt.
        const rawKey = `content/${contentJobId}-raw.mp4`;
        await putObject(rawKey, buffer, 'video/mp4');

        // 3) Edit — captions / hook / music / B-roll. Passthrough unless an editor is configured.
        let finalKey = rawKey;
        let editProvider: string | null = null;
        const editCfg = await resolveEditConfig();
        if (editingEnabled(editCfg)) {
          await advance(contentJobId, { status: 'editing', rawVideoStorageKey: rawKey });
          const rawUrl = await presignDownload(rawKey, 3600);
          // Pictory-style enrichment: auto-match stock B-roll to the script (if the feature + a
          // Pexels key are on) and overlay the campaign's brand logo. Both best-effort — a miss
          // just means fewer overlays, never a failed edit.
          const brollClips = editCfg.features.includes('broll') ? await fetchBroll(script, editCfg.pexelsApiKey) : [];
          const logoUrl = await resolveBrandLogoUrl(job.campaignId);
          const edited = await editVideo(
            { videoUrl: rawUrl, hookText: script.split(/[.!?\n]/)[0]?.trim() ?? '', script, brollClips, logoUrl },
            editCfg,
          );
          finalKey = `content/${contentJobId}.mp4`;
          await putObject(finalKey, edited.videoBuffer, 'video/mp4');
          editProvider = edited.provider;
          logger.info({ contentJobId, editProvider }, '[content] edit complete');
        }

        await advance(contentJobId, {
          status: 'review',
          videoStorageKey: finalKey,
          rawVideoStorageKey: editProvider ? rawKey : null,
          editProvider,
          caption,
          error: null,
        });
        logger.info({ contentJobId, finalKey }, '[content] render complete → review');
      } else {
        // Stub: no HeyGen key (or no avatar) — surface the script for review without an MP4.
        const reason = !cfg.heygenApiKey
          ? 'HeyGen API key not set (add it in Settings)'
          : 'no avatar id (set HeyGen Avatar ID in Settings, or pass avatarId)';
        await advance(contentJobId, {
          status: 'review',
          caption,
          error: `stub render — ${reason}`,
        });
        logger.info({ contentJobId, reason }, '[content] stub render → review (no video)');
      }
    },
    { connection: bullConnection, concurrency: 2 },
  );

  worker.on('failed', async (bullJob, err) => {
    const contentJobId = bullJob?.data?.contentJobId;
    logger.warn({ contentJobId, err: err.message }, '[content] render job failed');
    // On the final attempt, mark the job failed so it surfaces in the UI (skip if deleted).
    if (contentJobId && bullJob && bullJob.attemptsMade >= (bullJob.opts.attempts ?? 1)) {
      await advance(contentJobId, { status: 'failed', error: err.message.slice(0, 500) }).catch(() => undefined);
    }
  });

  return worker;
}
