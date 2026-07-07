import type {
  AuthPrincipal,
  CreateContentJobInput,
  ContentJobListQuery,
  ContentReviewInput,
  ContentStatus,
  ScheduleContentInput,
} from '@pixel/shared';
import { ROLE, CONTENT_TRANSITIONS } from '@pixel/shared';
import { prisma } from '../../lib/prisma.js';
import { uuidv7 } from '../../lib/uuid.js';
import { notFound, badRequest, conflict } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { cursorArgs, toPage } from '../../lib/pagination.js';
import { writeAudit } from '../audit/audit-service.js';
import { enqueueContentRender, enqueueScheduledPost } from '../../jobs/queues.js';
import { presignDownload, deleteObject } from '../storage/storage-service.js';

/** Presigned review URL lifetime — long enough to watch + scrub a short clip, not indefinite. */
const REVIEW_URL_TTL = 30 * 60; // 30 min

/** Single source of truth for legal status moves (mirrors CONTENT_TRANSITIONS). */
function assertTransition(from: string, to: ContentStatus) {
  if (!CONTENT_TRANSITIONS[from as ContentStatus]?.includes(to)) {
    throw conflict(`Cannot move a content job from '${from}' to '${to}'`);
  }
}

/** Best-effort object-storage cleanup — never let a leftover file fail the request. */
async function tryDeleteObject(key: string | null) {
  if (!key) return;
  try {
    await deleteObject(key);
  } catch (err) {
    logger.warn({ key, err: (err as Error).message }, '[content] failed to delete stored video');
  }
}

/**
 * Content agent (§ Content) — AI avatar videos. A job is created with just a topic; the
 * content-render worker fills in script + video (Gemini → HeyGen) and parks it in `review`.
 * Staff see only jobs they created; Manager/Admin see all. Approval (CONTENT_APPROVE) is
 * the human gate before anything is published.
 */

const jobSelect = {
  id: true, topic: true, agentType: true, brief: true, script: true, status: true, platforms: true,
  avatarId: true, voiceId: true, heygenVideoId: true, videoStorageKey: true, caption: true,
  publishResult: true, reviewNote: true, error: true, campaignId: true, scriptCandidateId: true,
  createdByUserId: true, reviewedByUserId: true, createdAt: true, updatedAt: true,
} as const;

function scopeWhere(principal: AuthPrincipal): Record<string, unknown> {
  const base: Record<string, unknown> = { deletedAt: null };
  if (principal.role === ROLE.ADMIN || principal.role === ROLE.MANAGER) return base;
  return { ...base, createdByUserId: principal.userId };
}

async function loadVisible(principal: AuthPrincipal, id: string) {
  const job = await prisma.contentJob.findFirst({ where: { ...scopeWhere(principal), id }, select: jobSelect });
  if (!job) throw notFound();
  return job;
}

export async function listContentJobs(principal: AuthPrincipal, query: ContentJobListQuery) {
  const where = {
    ...scopeWhere(principal),
    ...(query.status ? { status: query.status } : {}),
    ...(query.search ? { topic: { contains: query.search, mode: 'insensitive' as const } } : {}),
  };
  // Newest first so a just-created/just-rendered job leads the board (ids are uuidv7).
  const [rows, grouped] = await Promise.all([
    prisma.contentJob.findMany({ where, select: jobSelect, ...cursorArgs(query.limit, query.cursor, 'desc') }),
    // Whole-scope counts by status (ignores the page filters) so the summary tiles are accurate
    // regardless of how many pages the client has loaded.
    prisma.contentJob.groupBy({ by: ['status'], where: scopeWhere(principal), _count: { _all: true } }),
  ]);
  const counts: Record<string, number> = {};
  for (const g of grouped) counts[g.status] = g._count._all;
  return { ...toPage(rows, query.limit), counts };
}

export async function getContentJob(principal: AuthPrincipal, id: string) {
  return loadVisible(principal, id);
}

/** A short-lived presigned URL to watch the rendered MP4 during review. */
export async function getContentVideoUrl(principal: AuthPrincipal, id: string) {
  const job = await loadVisible(principal, id);
  if (!job.videoStorageKey) throw badRequest('No rendered video for this job yet');
  return { url: await presignDownload(job.videoStorageKey, REVIEW_URL_TTL) };
}

export async function createContentJob(principal: AuthPrincipal, input: CreateContentJobInput, ip: string | null) {
  const id = uuidv7();
  const job = await prisma.contentJob.create({
    data: {
      id,
      topic: input.topic,
      agentType: input.agent,
      brief: input.brief ?? null,
      script: input.script ?? null,
      status: 'draft',
      platforms: input.platforms,
      avatarId: input.avatarId ?? null,
      voiceId: input.voiceId ?? null,
      createdByUserId: principal.userId,
    },
    select: jobSelect,
  });
  // Enqueue-or-rollback: if the queue is unreachable, don't leave an orphaned 'draft' row
  // that no worker will ever pick up — remove it and surface the failure to the caller.
  try {
    await enqueueContentRender({ contentJobId: id });
  } catch (err) {
    await prisma.contentJob.delete({ where: { id } }).catch(() => undefined);
    logger.error({ err: (err as Error).message }, '[content] enqueue failed; rolled back job');
    throw conflict('Could not queue the render — the job system is temporarily unavailable. Try again.');
  }
  await writeAudit({
    actorId: principal.userId, action: 'content.create', entityType: 'content_job', entityId: id,
    after: { topic: input.topic, platforms: input.platforms }, ip,
  });
  return job;
}

/** Re-run the pipeline for a rejected/failed job (regenerate script + video). */
export async function regenerateContentJob(principal: AuthPrincipal, id: string, ip: string | null) {
  const job = await loadVisible(principal, id);
  assertTransition(job.status, 'scripting'); // only rejected/failed → scripting per CONTENT_TRANSITIONS
  // Clear the prior script/render so the writer runs fresh; keep the topic/brief.
  await prisma.contentJob.update({
    where: { id },
    data: { status: 'scripting', script: null, caption: null, videoStorageKey: null, heygenVideoId: null, error: null },
  });
  try {
    await enqueueContentRender({ contentJobId: id });
  } catch (err) {
    await prisma.contentJob.update({ where: { id }, data: { status: 'failed', error: 'Render could not be queued' } }).catch(() => undefined);
    logger.error({ err: (err as Error).message, id }, '[content] regenerate enqueue failed');
    throw conflict('Could not queue the render — the job system is temporarily unavailable. Try again.');
  }
  // Only now that the row is re-queued is the old render truly superseded — reclaim it. Done
  // AFTER the commit so a failed enqueue can't leave the job pointing at a deleted video.
  await tryDeleteObject(job.videoStorageKey);
  await writeAudit({ actorId: principal.userId, action: 'content.regenerate', entityType: 'content_job', entityId: id, ip });
  return getContentJob(principal, id);
}

export async function approveContentJob(principal: AuthPrincipal, id: string, input: ContentReviewInput, ip: string | null) {
  const job = await loadVisible(principal, id);
  assertTransition(job.status, 'approved');
  const updated = await prisma.contentJob.update({
    where: { id },
    data: { status: 'approved', reviewNote: input.note ?? null, reviewedByUserId: principal.userId },
    select: jobSelect,
  });
  await writeAudit({ actorId: principal.userId, action: 'content.approve', entityType: 'content_job', entityId: id, ip });
  // Phase 3: enqueue publish here once social publishing is wired.
  return updated;
}

export async function rejectContentJob(principal: AuthPrincipal, id: string, input: ContentReviewInput, ip: string | null) {
  const job = await loadVisible(principal, id);
  assertTransition(job.status, 'rejected');
  const updated = await prisma.contentJob.update({
    where: { id },
    data: { status: 'rejected', reviewNote: input.note ?? null, reviewedByUserId: principal.userId },
    select: jobSelect,
  });
  await writeAudit({ actorId: principal.userId, action: 'content.reject', entityType: 'content_job', entityId: id, ip });
  return updated;
}

/**
 * Schedule an approved video to publish. Creates one ScheduledPost per platform at the given
 * time and enqueues a delayed job for each. The video must have passed video review (approved).
 */
export async function scheduleContentPosts(principal: AuthPrincipal, id: string, input: ScheduleContentInput, ip: string | null) {
  const job = await loadVisible(principal, id);
  if (job.status !== 'approved') throw conflict(`Only an approved video can be scheduled (status: ${job.status})`);
  if (!job.videoStorageKey) throw badRequest('This video has no rendered file to post');

  // Don't double-book a platform: reject any that already has a live post for this video. This
  // is the common guard against a repeated schedule click (a DB unique would also close the
  // concurrent-request race, but that needs a migration).
  const clash = await prisma.scheduledPost.findMany({
    where: { contentJobId: id, platform: { in: input.platforms }, status: { in: ['scheduled', 'publishing', 'posted'] } },
    select: { platform: true },
  });
  if (clash.length > 0) {
    throw conflict(`Already scheduled or posted on: ${[...new Set(clash.map((c) => c.platform))].join(', ')}`);
  }

  const when = new Date(input.scheduledAt);
  const posts = input.platforms.map((platform) => ({ id: uuidv7(), platform }));
  // Create all rows atomically FIRST, then enqueue. This way a mid-loop failure can't leave
  // some platforms committed-and-live-scheduled while the caller sees an error and retries
  // (which previously double-posted the already-committed ones).
  await prisma.$transaction(
    posts.map((p) =>
      prisma.scheduledPost.create({
        data: {
          id: p.id,
          contentJobId: id,
          campaignId: job.campaignId,
          platform: p.platform,
          scheduledAt: when,
          status: 'scheduled',
          createdByUserId: principal.userId,
        },
      }),
    ),
  );
  for (const p of posts) {
    try {
      await enqueueScheduledPost(p.id, when);
    } catch (err) {
      // Don't leave a 'scheduled' post with no job that will never fire — mark it failed. It's
      // recoverable via the retry endpoint; the successfully-queued siblings stay valid.
      logger.error({ err: (err as Error).message, postId: p.id }, '[publish] enqueue failed; marking post failed');
      await prisma.scheduledPost.update({ where: { id: p.id }, data: { status: 'failed', error: 'Could not queue the post' } }).catch(() => undefined);
      throw conflict('Could not queue one or more posts — retry the failed post from the campaign.');
    }
  }
  const created = posts;

  // Reflect scheduling on the parent campaign.
  if (job.campaignId) {
    await prisma.contentCampaign.updateMany({
      where: { id: job.campaignId, deletedAt: null, status: 'producing' },
      data: { status: 'scheduled' },
    });
  }
  await writeAudit({
    actorId: principal.userId, action: 'content.schedule', entityType: 'content_job', entityId: id,
    after: { platforms: input.platforms, scheduledAt: input.scheduledAt }, ip,
  });
  return { scheduled: created.length, contentJobId: id };
}

/** Cancel a still-pending scheduled post. */
export async function cancelScheduledPost(principal: AuthPrincipal, postId: string, ip: string | null) {
  const post = await prisma.scheduledPost.findUnique({ where: { id: postId } });
  if (!post) throw notFound();
  await loadVisible(principal, post.contentJobId); // scope check via the video
  if (post.status !== 'scheduled') throw conflict(`Can only cancel a pending post (status: ${post.status})`);
  await prisma.scheduledPost.update({ where: { id: postId }, data: { status: 'canceled' } });
  await writeAudit({ actorId: principal.userId, action: 'content.post.cancel', entityType: 'scheduled_post', entityId: postId, ip });
}

/**
 * Re-queue a failed post to publish now. The only operator recovery path for a post the worker
 * failed (the worker deliberately does not auto-retry a publish, to avoid a double post). Only a
 * `failed` post is eligible; it goes back to `scheduled` and fires immediately.
 */
export async function retryScheduledPost(principal: AuthPrincipal, postId: string, ip: string | null) {
  const post = await prisma.scheduledPost.findUnique({ where: { id: postId } });
  if (!post) throw notFound();
  await loadVisible(principal, post.contentJobId); // scope check via the video
  if (post.status !== 'failed') throw conflict(`Can only retry a failed post (status: ${post.status})`);
  const when = new Date();
  await prisma.scheduledPost.update({ where: { id: postId }, data: { status: 'scheduled', scheduledAt: when, error: null } });
  try {
    await enqueueScheduledPost(postId, when);
  } catch (err) {
    logger.error({ err: (err as Error).message, postId }, '[publish] retry enqueue failed');
    await prisma.scheduledPost.update({ where: { id: postId }, data: { status: 'failed', error: 'Could not queue the retry' } }).catch(() => undefined);
    throw conflict('Could not queue the retry — the job system is temporarily unavailable. Try again.');
  }
  await writeAudit({ actorId: principal.userId, action: 'content.post.retry', entityType: 'scheduled_post', entityId: postId, ip });
  return { retried: true, postId };
}

export async function softDeleteContentJob(principal: AuthPrincipal, id: string, ip: string | null) {
  const job = await loadVisible(principal, id);
  await prisma.contentJob.update({ where: { id }, data: { deletedAt: new Date() } });
  // Reclaim the rendered MP4 — a soft-deleted job's video is unreachable, so don't leak it.
  await tryDeleteObject(job.videoStorageKey);
  await writeAudit({ actorId: principal.userId, action: 'content.delete', entityType: 'content_job', entityId: id, ip });
}
