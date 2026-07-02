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
      const post = await prisma.scheduledPost.findUnique({ where: { id: scheduledPostId } });
      if (!post) {
        logger.warn({ scheduledPostId }, '[publish] scheduled post missing; skipping');
        return;
      }
      if (post.status !== 'scheduled') {
        logger.info({ scheduledPostId, status: post.status }, '[publish] not in scheduled state; skipping');
        return; // canceled or already handled
      }

      const job = await prisma.contentJob.findFirst({ where: { id: post.contentJobId, deletedAt: null } });
      if (!job) throw new Error('Video no longer exists');
      if (!job.videoStorageKey) throw new Error('Video has no rendered file to post');

      await prisma.scheduledPost.update({ where: { id: scheduledPostId }, data: { status: 'publishing' } });
      await notify(scheduledPostId);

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

      // If the campaign's posts are all settled, mark it done.
      if (post.campaignId) await maybeFinishCampaign(post.campaignId);
    },
    { connection: bullConnection, concurrency: 2 },
  );

  worker.on('failed', async (bullJob, err) => {
    const id = bullJob?.data?.scheduledPostId;
    logger.warn({ scheduledPostId: id, err: err.message }, '[publish] post job failed');
    if (id && bullJob && bullJob.attemptsMade >= (bullJob.opts.attempts ?? 1)) {
      await prisma.scheduledPost.update({ where: { id }, data: { status: 'failed', error: err.message.slice(0, 500) } })
        .then(() => notify(id))
        .catch(() => undefined);
    }
  });

  return worker;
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
