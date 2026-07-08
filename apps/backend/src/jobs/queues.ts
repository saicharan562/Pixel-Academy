import { Queue, type ConnectionOptions } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../config/env.js';

/**
 * BullMQ queue registry — §6.4 background jobs.
 *
 * Phase 0 wires the queue layer and the email queue (used by auth + notifications).
 * The scheduled jobs (recurring-task-gen, sla-sweep, invoice-overdue, contract-expiry,
 * payment-reminders, scheduled-reports, calendar-watch-renew, leave-rollover) are
 * registered here as named queues so later phases attach workers without re-plumbing.
 *
 * All jobs are configured idempotent + retried with backoff + dead-lettered on repeated
 * failure (default opts below).
 */

/**
 * A raw IORedis instance for app-level use (rate limiting, caching).
 * BullMQ gets its own ConnectionOptions (not this instance) to avoid the
 * nested-ioredis type clash between bullmq's bundled ioredis and ours.
 */
export const connection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null, // required by BullMQ-style usage
});

const bullConnection: ConnectionOptions = { url: env.REDIS_URL };
export { bullConnection };

const defaultJobOpts = {
  attempts: 5,
  backoff: { type: 'exponential' as const, delay: 2000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: false, // keep failed jobs for inspection / dead-letter review
};

export const QUEUE_NAMES = {
  EMAIL: 'email',
  RECURRING_TASK_GEN: 'recurring-task-gen',
  SLA_SWEEP: 'sla-sweep',
  INVOICE_OVERDUE: 'invoice-overdue',
  CONTRACT_EXPIRY: 'contract-expiry-alert',
  PAYMENT_REMINDERS: 'payment-reminders',
  SCHEDULED_REPORTS: 'scheduled-reports',
  CALENDAR_WATCH_RENEW: 'calendar-watch-renew',
  LEAVE_ROLLOVER: 'leave-balance-rollover',
  CONTENT_RENDER: 'content-render',
  CAMPAIGN_SCRIPTS: 'campaign-scripts',
  COURSE_OUTLINE: 'course-outline',
  SCHEDULED_POST: 'scheduled-post',
} as const;

export const emailQueue = new Queue(QUEUE_NAMES.EMAIL, {
  connection: bullConnection,
  defaultJobOptions: defaultJobOpts,
});

export interface EmailJob {
  to: string;
  subject: string;
  text?: string;
  html?: string;
}

export async function enqueueEmail(job: EmailJob) {
  await emailQueue.add('send', job);
}

/**
 * Content-render queue — drives the AI avatar-video pipeline (script → HeyGen → store → review).
 * A render can take minutes, so it lives off the request path. The job carries only the
 * ContentJob id; the worker loads the row and walks it through CONTENT_STATUS.
 */
export const contentRenderQueue = new Queue(QUEUE_NAMES.CONTENT_RENDER, {
  connection: bullConnection,
  // Renders are long + externally rate-limited: fewer attempts, longer backoff than the default.
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential' as const, delay: 15_000 },
    removeOnComplete: { age: 24 * 3600, count: 500 },
    removeOnFail: false,
  },
});

export interface ContentRenderJob {
  contentJobId: string;
}

export async function enqueueContentRender(job: ContentRenderJob) {
  // NB: do NOT pin jobId to contentJobId. BullMQ ignores an add() whose jobId matches a
  // still-retained job (completed jobs live 24h, failed jobs are kept), which would make
  // Regenerate a silent no-op. A fresh auto-id per enqueue lets the same ContentJob re-run.
  await contentRenderQueue.add('render', job);
}

/**
 * Campaign-scripts queue — writes the N script candidates for a campaign (and fetches the
 * landing page first, if the campaign was briefed with a URL). Text-only, so it's cheap and
 * fast relative to the render queue.
 */
export const campaignScriptsQueue = new Queue(QUEUE_NAMES.CAMPAIGN_SCRIPTS, {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential' as const, delay: 5000 },
    removeOnComplete: { age: 24 * 3600, count: 500 },
    removeOnFail: false,
  },
});

export interface CampaignScriptsJob {
  campaignId: string;
}

export async function enqueueCampaignScripts(job: CampaignScriptsJob) {
  await campaignScriptsQueue.add('scripts', job);
}

/**
 * Course-outline queue — turns a course brief (topic/outline/landing URL) into modules + lessons
 * (§ Course Creation). Text-only like campaign-scripts, so it's cheap/fast relative to renders.
 * The job carries only the Course id; the worker loads the row and walks it to `outline_ready`.
 */
export const courseOutlineQueue = new Queue(QUEUE_NAMES.COURSE_OUTLINE, {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential' as const, delay: 5000 },
    removeOnComplete: { age: 24 * 3600, count: 500 },
    removeOnFail: false,
  },
});

export interface CourseOutlineJob {
  courseId: string;
}

export async function enqueueCourseOutline(job: CourseOutlineJob) {
  await courseOutlineQueue.add('outline', job);
}

/**
 * Scheduled-post queue — fires a publish at a chosen time via a BullMQ delayed job. The job
 * carries only the ScheduledPost id; the worker re-checks status at fire time (so a cancel
 * before firing is respected).
 */
export const scheduledPostQueue = new Queue(QUEUE_NAMES.SCHEDULED_POST, {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential' as const, delay: 30_000 },
    removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
    removeOnFail: false,
  },
});

export interface ScheduledPostJob {
  scheduledPostId: string;
}

/** Enqueue a publish to fire at `scheduledAt` (fires immediately if that's in the past). */
export async function enqueueScheduledPost(scheduledPostId: string, scheduledAt: Date) {
  const delay = Math.max(0, scheduledAt.getTime() - Date.now());
  await scheduledPostQueue.add('publish', { scheduledPostId }, { delay });
}
