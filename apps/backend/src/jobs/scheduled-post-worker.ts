import { Worker } from 'bullmq';
import { bullConnection, QUEUE_NAMES, type ScheduledPostJob } from './queues.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { resolvePublishConfig } from '../lib/app-settings.js';
import { publish } from '../lib/publisher.js';
import { presignDownload } from '../modules/storage/storage-service.js';
import { pushToUser } from '../realtime/io.js';
import type { ContentPlatform } from '@pixel/shared';

/**
 * Scheduled-post worker (§ Content Phase C). Fires when a ScheduledPost's delay elapses:
 * re-checks it's still `scheduled` (respecting a cancel), resolves the rendered video to a
 * presigned URL, and hands off to the active publisher. Updates status → posted | failed and
 * marks the parent campaign `done` once all its posts are settled.
 */

async function notify(scheduledPostId: string) {
  const p = await prisma.scheduledPost.findUnique({
    where: { id: scheduledPostId },
    select: { createdByUserId: true, status: true, platform: true, campaignId: true },
  });
  if (p) pushToUser(p.createdByUserId, 'post:updated', { id: scheduledPostId, status: p.status, platform: p.platform });
  return p;
}

export function startScheduledPostWorker() {
  const worker = new Worker<ScheduledPostJob>(
    QUEUE_NAMES.SCHEDULED_POST,
    async (bullJob) => {
      const { scheduledPostId } = bullJob.data;

      // Atomically claim the post. Only a still-actionable post (scheduled, or a `publishing`
      // one we're resuming after a crash) is claimed → 'publishing'. A concurrent cancel that
      // set 'canceled', or an already 'posted' row, yields count 0 and we skip. This single
      // guarded write closes both the double-publish-on-retry no-op (the old `!== 'scheduled'`
      // early-return made every retry a silent success) and the cancel/publish race.
      const claim = await prisma.scheduledPost.updateMany({
        where: { id: scheduledPostId, status: { in: ['scheduled', 'publishing'] } },
        data: { status: 'publishing' },
      });
      if (claim.count === 0) {
        logger.info({ scheduledPostId }, '[publish] not claimable (canceled/posted/missing); skipping');
        return;
      }
      await notify(scheduledPostId);

      try {
        const post = await prisma.scheduledPost.findUnique({ where: { id: scheduledPostId } });
        if (!post) throw new Error('Scheduled post no longer exists');

        const job = await prisma.contentJob.findFirst({ where: { id: post.contentJobId, deletedAt: null } });
        if (!job) throw new Error('Video no longer exists');
        if (!job.videoStorageKey) throw new Error('Video has no rendered file to post');

        // Reflect approved → publishing on the parent video the moment its first post fires.
        await prisma.contentJob.updateMany({
          where: { id: job.id, deletedAt: null, status: 'approved' },
          data: { status: 'publishing' },
        });

        const cfg = await resolvePublishConfig();
        // Presign the MP4 with a longer TTL so the platform can fetch it during processing.
        const videoUrl = await presignDownload(job.videoStorageKey, 3600);
        const result = await publish(
          { platform: post.platform as ContentPlatform, caption: job.caption ?? job.topic, videoUrl },
          cfg,
        );

        await prisma.scheduledPost.update({
          where: { id: scheduledPostId },
          data: { status: 'posted', provider: result.provider, externalId: result.externalId, externalUrl: result.externalUrl, error: null },
        });
        await notify(scheduledPostId);
        logger.info({ scheduledPostId, platform: post.platform, provider: result.provider }, '[publish] posted');

        // Advance the video's lifecycle (→ published once every platform is live) and, if the
        // whole campaign's posts are settled, mark it done.
        await maybeAdvanceContentJob(post.contentJobId);
        if (post.campaignId) await maybeFinishCampaign(post.campaignId);
      } catch (err) {
        // At-most-once publish: on failure, mark THIS post failed and stop — deliberately do
        // NOT rethrow, so BullMQ won't retry and risk a double post to a live social account.
        // Recovery is an explicit operator action (POST /content/posts/:id/retry).
        logger.warn({ scheduledPostId, err: (err as Error).message }, '[publish] post failed');
        await prisma.scheduledPost
          .update({ where: { id: scheduledPostId }, data: { status: 'failed', error: (err as Error).message.slice(0, 500) } })
          .then(() => notify(scheduledPostId))
          .catch(() => undefined);
      }
    },
    { connection: bullConnection, concurrency: 2 },
  );

  // Safety net for infra-level throws (e.g. the claim query itself fails): mark the post failed
  // on the final attempt, but only if it's still in an unsettled state so we never clobber a
  // 'posted' or 'canceled' row.
  worker.on('failed', async (bullJob, err) => {
    const id = bullJob?.data?.scheduledPostId;
    logger.warn({ scheduledPostId: id, err: err.message }, '[publish] post job errored');
    if (id && bullJob && bullJob.attemptsMade >= (bullJob.opts.attempts ?? 1)) {
      await prisma.scheduledPost
        .updateMany({ where: { id, status: { in: ['scheduled', 'publishing'] } }, data: { status: 'failed', error: err.message.slice(0, 500) } })
        .then(() => notify(id))
        .catch(() => undefined);
    }
  });

  return worker;
}

/**
 * Advance the parent ContentJob as its scheduled posts settle. Records each posted platform's
 * result on `publishResult`, and marks the video `published` only once EVERY post has posted —
 * a job with a still-pending or failed post stays `publishing` so it isn't misreported as done.
 */
async function maybeAdvanceContentJob(contentJobId: string) {
  const posts = await prisma.scheduledPost.findMany({
    where: { contentJobId },
    select: { platform: true, status: true, provider: true, externalId: true, externalUrl: true },
  });
  if (posts.length === 0) return;
  const publishResult = Object.fromEntries(
    posts
      .filter((p) => p.status === 'posted')
      .map((p) => [p.platform, { provider: p.provider, externalId: p.externalId, externalUrl: p.externalUrl }]),
  );
  const allPosted = posts.every((p) => p.status === 'posted');
  await prisma.contentJob.updateMany({
    where: { id: contentJobId, deletedAt: null, status: { in: ['approved', 'publishing'] } },
    data: { publishResult, ...(allPosted ? { status: 'published' as const } : {}) },
  });
}

/**
 * Mark a campaign `done` only once every post has actually published — i.e. none are still
 * scheduled/publishing AND none failed. A campaign with a failed post is left as-is so it
 * isn't misreported as successfully completed.
 */
async function maybeFinishCampaign(campaignId: string) {
  const unresolved = await prisma.scheduledPost.count({
    where: { campaignId, status: { in: ['scheduled', 'publishing', 'failed'] } },
  });
  if (unresolved === 0) {
    await prisma.contentCampaign.updateMany({
      where: { id: campaignId, deletedAt: null, status: { in: ['producing', 'scheduled'] } },
      data: { status: 'done' },
    });
  }
}
