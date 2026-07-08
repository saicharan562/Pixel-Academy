import type {
  AuthPrincipal,
  CreateCampaignInput,
  CampaignListQuery,
  ScriptDecisionInput,
  ApproveScriptInput,
  EditScriptInput,
} from '@pixel/shared';
import { ROLE } from '@pixel/shared';
import { prisma } from '../../lib/prisma.js';
import { uuidv7 } from '../../lib/uuid.js';
import { notFound, conflict, unprocessable } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { cursorArgs, toPage } from '../../lib/pagination.js';
import { writeAudit } from '../audit/audit-service.js';
import { chargeSpend, getSpendStatus } from '../../lib/spend-guard.js';
import { enqueueCampaignScripts, enqueueContentRender } from '../../jobs/queues.js';

/**
 * Content campaigns (§ Content game). A campaign is briefed with a topic+CTA or a landing URL,
 * the worker writes N script candidates, the human picks winners, and each approved candidate
 * spawns a ContentJob video (which flows through the existing render → review pipeline).
 * Staff see only their own campaigns; Manager/Admin see all.
 */

const campaignSelect = {
  id: true, source: true, agentType: true, topic: true, cta: true, landingUrl: true, brief: true,
  avatarId: true, voiceId: true, folderId: true, brandId: true,
  platforms: true, scriptCount: true, status: true, error: true,
  createdByUserId: true, createdAt: true, updatedAt: true,
} as const;

function scopeWhere(principal: AuthPrincipal): Record<string, unknown> {
  const base: Record<string, unknown> = { deletedAt: null };
  if (principal.role === ROLE.ADMIN || principal.role === ROLE.MANAGER) return base;
  return { ...base, createdByUserId: principal.userId };
}

async function loadCampaign(principal: AuthPrincipal, id: string) {
  const c = await prisma.contentCampaign.findFirst({ where: { ...scopeWhere(principal), id }, select: campaignSelect });
  if (!c) throw notFound();
  return c;
}

export async function listCampaigns(principal: AuthPrincipal, query: CampaignListQuery) {
  const where = {
    ...scopeWhere(principal),
    ...(query.status ? { status: query.status } : {}),
    ...(query.folderId ? { folderId: query.folderId } : {}),
    ...(query.search ? { topic: { contains: query.search, mode: 'insensitive' as const } } : {}),
  };
  // Newest first so a freshly-created campaign leads the list (ids are uuidv7).
  const rows = await prisma.contentCampaign.findMany({ where, select: campaignSelect, ...cursorArgs(query.limit, query.cursor, 'desc') });
  return toPage(rows, query.limit);
}

/** Full campaign view: the brief, its script candidates, and any videos spawned from them. */
export async function getCampaign(principal: AuthPrincipal, id: string) {
  const campaign = await loadCampaign(principal, id);
  const [candidates, videos, scheduledPosts] = await Promise.all([
    prisma.scriptCandidate.findMany({
      where: { campaignId: id },
      orderBy: { idx: 'asc' },
      select: { id: true, idx: true, script: true, caption: true, model: true, qaScore: true, qaNotes: true, status: true },
    }),
    prisma.contentJob.findMany({
      where: { campaignId: id, deletedAt: null },
      select: { id: true, status: true, scriptCandidateId: true, videoStorageKey: true, caption: true, error: true },
    }),
    prisma.scheduledPost.findMany({
      where: { campaignId: id },
      orderBy: { scheduledAt: 'asc' },
      select: { id: true, contentJobId: true, platform: true, scheduledAt: true, status: true, externalUrl: true, error: true },
    }),
  ]);
  return { ...campaign, candidates, videos, scheduledPosts };
}

/** A brand kit's defaults, used to fill gaps the user left blank in the brief. */
interface BrandDefaults {
  defaultTone: string | null; defaultAudience: string | null; defaultCta: string | null; voiceDescription: string | null;
}

/**
 * Fold the structured brief questions + free-form brief into one guidance string for the writer.
 * A brand kit (if applied) fills any field the user left blank and always appends its brand-voice.
 */
function composeBrief(input: CreateCampaignInput, brand?: BrandDefaults | null): string | null {
  const parts = [
    (input.audience || brand?.defaultAudience) && `Target audience: ${input.audience || brand?.defaultAudience}`,
    (input.tone || brand?.defaultTone) && `Tone/style: ${input.tone || brand?.defaultTone}`,
    input.goal && `Goal / desired action: ${input.goal}`,
    input.keyPoints && `Key points to cover: ${input.keyPoints}`,
    brand?.voiceDescription && `Brand voice: ${brand.voiceDescription}`,
    input.brief,
  ].filter(Boolean);
  return parts.length ? parts.join('\n') : null;
}

/** Today's spend + the user's cap, for the UI usage indicator. */
export async function getUsage(principal: AuthPrincipal) {
  return getSpendStatus(principal.userId);
}

export async function createCampaign(principal: AuthPrincipal, input: CreateCampaignInput, ip: string | null) {
  // A draft just parks the brief — no scripts generated yet, so no spend and no queue.
  if (!input.draft) await chargeSpend(principal.userId, 'script_batch');
  const source = input.landingUrl ? 'landing' : 'topic';
  const id = uuidv7();
  // Apply a brand kit if chosen: verify it's the caller's, fold its defaults into the brief and
  // fall back to its CTA. Silently ignore a stale/foreign brandId rather than failing the create.
  const brand = input.brandId
    ? await prisma.contentBrandKit.findFirst({
        where: { id: input.brandId, ...scopeWhere(principal) },
        select: { defaultTone: true, defaultAudience: true, defaultCta: true, voiceDescription: true },
      })
    : null;
  const campaign = await prisma.contentCampaign.create({
    data: {
      id,
      source,
      agentType: input.agent,
      topic: input.topic ?? null,
      cta: input.cta ?? brand?.defaultCta ?? null,
      landingUrl: input.landingUrl ?? null,
      brief: composeBrief(input, brand),
      avatarId: input.avatarId ?? null,
      voiceId: input.voiceId ?? null,
      folderId: input.folderId ?? null,
      brandId: brand ? input.brandId ?? null : null,
      platforms: input.platforms,
      scriptCount: input.scriptCount,
      status: input.draft ? 'draft' : 'scripting',
      createdByUserId: principal.userId,
    },
    select: campaignSelect,
  });
  if (!input.draft) {
    try {
      await enqueueCampaignScripts({ campaignId: id });
    } catch (err) {
      await prisma.contentCampaign.delete({ where: { id } }).catch(() => undefined);
      logger.error({ err: (err as Error).message }, '[content] campaign enqueue failed; rolled back');
      throw conflict('Could not start the campaign — the job system is temporarily unavailable. Try again.');
    }
  }
  await writeAudit({
    actorId: principal.userId, action: input.draft ? 'campaign.draft' : 'campaign.create',
    entityType: 'content_campaign', entityId: id,
    after: { source, topic: input.topic ?? null, landingUrl: input.landingUrl ?? null }, ip,
  });
  return campaign;
}

/** Start generating scripts for a parked draft (charges spend + enqueues). */
export async function generateDraft(principal: AuthPrincipal, id: string, ip: string | null) {
  const campaign = await loadCampaign(principal, id);
  if (campaign.status !== 'draft') throw conflict(`Only a draft can be started (status: ${campaign.status})`);
  await chargeSpend(principal.userId, 'script_batch');
  await prisma.contentCampaign.update({ where: { id }, data: { status: 'scripting', error: null } });
  try {
    await enqueueCampaignScripts({ campaignId: id });
  } catch (err) {
    await prisma.contentCampaign.update({ where: { id }, data: { status: 'draft' } }).catch(() => undefined);
    logger.error({ err: (err as Error).message }, '[content] draft generate enqueue failed');
    throw conflict('Could not start the campaign — the job system is temporarily unavailable. Try again.');
  }
  await writeAudit({ actorId: principal.userId, action: 'campaign.generate', entityType: 'content_campaign', entityId: id, ip });
  return getCampaign(principal, id);
}

// ───────────────────────── Folders ─────────────────────────
export async function listFolders(principal: AuthPrincipal) {
  return prisma.contentFolder.findMany({
    where: { createdByUserId: principal.userId, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true, createdAt: true },
  });
}

export async function createFolder(principal: AuthPrincipal, name: string, ip: string | null) {
  const id = uuidv7();
  const folder = await prisma.contentFolder.create({
    data: { id, name, createdByUserId: principal.userId },
    select: { id: true, name: true, createdAt: true },
  });
  await writeAudit({ actorId: principal.userId, action: 'folder.create', entityType: 'content_folder', entityId: id, after: { name }, ip });
  return folder;
}

export async function deleteFolder(principal: AuthPrincipal, id: string, ip: string | null) {
  const folder = await prisma.contentFolder.findFirst({ where: { id, createdByUserId: principal.userId, deletedAt: null }, select: { id: true } });
  if (!folder) throw notFound();
  // Un-file the folder's campaigns (don't delete them), then soft-delete the folder.
  await prisma.contentCampaign.updateMany({ where: { folderId: id }, data: { folderId: null } });
  await prisma.contentFolder.update({ where: { id }, data: { deletedAt: new Date() } });
  await writeAudit({ actorId: principal.userId, action: 'folder.delete', entityType: 'content_folder', entityId: id, ip });
}

/** Move a campaign into a folder (or out of any folder when folderId is null). */
export async function moveCampaign(principal: AuthPrincipal, id: string, folderId: string | null, ip: string | null) {
  await loadCampaign(principal, id);
  if (folderId) {
    const folder = await prisma.contentFolder.findFirst({ where: { id: folderId, createdByUserId: principal.userId, deletedAt: null }, select: { id: true } });
    if (!folder) throw notFound('Folder not found');
  }
  await prisma.contentCampaign.update({ where: { id }, data: { folderId } });
  await writeAudit({ actorId: principal.userId, action: 'campaign.move', entityType: 'content_campaign', entityId: id, after: { folderId }, ip });
  return getCampaign(principal, id);
}

/** Re-run script generation (e.g. to get a fresh batch). Allowed once scripts exist or failed. */
export async function regenerateScripts(principal: AuthPrincipal, id: string, ip: string | null) {
  const campaign = await loadCampaign(principal, id);
  if (!['scripts_ready', 'failed'].includes(campaign.status)) {
    throw conflict(`Can only regenerate scripts for a ready or failed campaign (status: ${campaign.status})`);
  }
  await prisma.contentCampaign.update({ where: { id }, data: { status: 'scripting', error: null } });
  await enqueueCampaignScripts({ campaignId: id });
  await writeAudit({ actorId: principal.userId, action: 'campaign.regenerate', entityType: 'content_campaign', entityId: id, ip });
  return getCampaign(principal, id);
}

/** Approve one script candidate → spawn a video (ContentJob) that renders via the existing pipeline. */
export async function approveScript(principal: AuthPrincipal, id: string, candidateId: string, input: ApproveScriptInput, ip: string | null) {
  const campaign = await loadCampaign(principal, id);
  const candidate = await prisma.scriptCandidate.findFirst({ where: { id: candidateId, campaignId: id } });
  if (!candidate) throw notFound();
  if (candidate.status === 'approved') throw conflict('Script already approved');
  // Stub scripts are offline placeholders (no LLM configured) — never let one reach render/publish.
  if (candidate.model === 'stub') {
    throw unprocessable('This script was generated in stub mode (no AI writer configured). Set up Gemini in Settings and regenerate before approving.');
  }
  await chargeSpend(principal.userId, 'render'); // cost governor — a render is the expensive action

  const jobId = uuidv7();
  try {
    await prisma.$transaction([
      prisma.scriptCandidate.update({ where: { id: candidateId }, data: { status: 'approved' } }),
      prisma.contentJob.create({
        data: {
          id: jobId,
          topic: campaign.topic ?? 'Campaign video',
          agentType: campaign.agentType,
          brief: campaign.brief ?? null,
          script: candidate.script,
          caption: candidate.caption,
          status: 'draft',
          platforms: campaign.platforms,
          // Avatar/voice resolution: per-approval override → campaign's brief choice → account
          // default (null lets the render worker fall back to Settings).
          avatarId: input.avatarId ?? campaign.avatarId ?? null,
          voiceId: input.voiceId ?? campaign.voiceId ?? null,
          campaignId: id,
          scriptCandidateId: candidateId,
          createdByUserId: principal.userId,
        },
      }),
      prisma.contentCampaign.update({ where: { id }, data: { status: 'producing' } }),
    ]);
  } catch (err) {
    // Unique(scriptCandidateId) violation → a concurrent approve already spawned the video.
    if ((err as { code?: string }).code === 'P2002') throw conflict('Script already approved');
    throw err;
  }
  try {
    await enqueueContentRender({ contentJobId: jobId });
  } catch (err) {
    // The row committed but the render couldn't be queued — mark it failed (not stuck in
    // 'draft') so it's recoverable via Regenerate in the Content studio.
    logger.error({ err: (err as Error).message, jobId }, '[content] render enqueue failed for approved script');
    await prisma.contentJob.update({ where: { id: jobId }, data: { status: 'failed', error: 'Render could not be queued' } }).catch(() => undefined);
    throw conflict('Script approved but the render could not be queued — retry it from the Content studio.');
  }
  await writeAudit({ actorId: principal.userId, action: 'campaign.script.approve', entityType: 'script_candidate', entityId: candidateId, ip });
  return getCampaign(principal, id);
}

/** Edit a proposed script's text/caption before it's approved. */
export async function editScript(principal: AuthPrincipal, id: string, candidateId: string, input: EditScriptInput, ip: string | null) {
  await loadCampaign(principal, id);
  const candidate = await prisma.scriptCandidate.findFirst({ where: { id: candidateId, campaignId: id }, select: { id: true, status: true } });
  if (!candidate) throw notFound();
  if (candidate.status !== 'proposed') throw conflict(`Can only edit a proposed script (status: ${candidate.status})`);
  await prisma.scriptCandidate.update({
    where: { id: candidateId },
    data: {
      ...(input.script !== undefined ? { script: input.script } : {}),
      ...(input.caption !== undefined ? { caption: input.caption } : {}),
    },
  });
  await writeAudit({ actorId: principal.userId, action: 'campaign.script.edit', entityType: 'script_candidate', entityId: candidateId, ip });
  return getCampaign(principal, id);
}

export async function rejectScript(principal: AuthPrincipal, id: string, candidateId: string, _input: ScriptDecisionInput, ip: string | null) {
  await loadCampaign(principal, id);
  const candidate = await prisma.scriptCandidate.findFirst({ where: { id: candidateId, campaignId: id }, select: { id: true, status: true } });
  if (!candidate) throw notFound();
  if (candidate.status === 'approved') throw conflict('Cannot reject an already-approved script');
  await prisma.scriptCandidate.update({ where: { id: candidateId }, data: { status: 'rejected' } });
  await writeAudit({ actorId: principal.userId, action: 'campaign.script.reject', entityType: 'script_candidate', entityId: candidateId, ip });
  return getCampaign(principal, id);
}

export async function softDeleteCampaign(principal: AuthPrincipal, id: string, ip: string | null) {
  await loadCampaign(principal, id);
  await prisma.contentCampaign.update({ where: { id }, data: { deletedAt: new Date() } });
  await writeAudit({ actorId: principal.userId, action: 'campaign.delete', entityType: 'content_campaign', entityId: id, ip });
}
