import { Worker } from 'bullmq';
import { bullConnection, QUEUE_NAMES, type CourseOutlineJob } from './queues.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { uuidv7 } from '../lib/uuid.js';
import { generateCurriculum } from '../lib/gemini.js';
import { fetchPageText } from '../lib/landing-page.js';
import { deriveBriefFromPage } from '../lib/gemini.js';
import { resolveContentConfig } from '../lib/app-settings.js';
import { pushToUser } from '../realtime/io.js';
import type { ContentAgent } from '@pixel/shared';

/**
 * Course-outline worker (§ Course Creation) — the course analogue of campaign-scripts-worker.
 * For a course it (optionally) fetches the landing page to derive a topic, then generates an
 * ordered curriculum (modules → lessons) and parks the course in `outline_ready` for the human
 * to edit/reorder/approve. Every lesson is kept and ordered (unlike a campaign's competitive
 * candidates). Delete-safe: all writes are scoped to non-deleted courses.
 */

async function setStatus(id: string, data: Record<string, unknown>): Promise<boolean> {
  const res = await prisma.course.updateMany({ where: { id, deletedAt: null }, data });
  if (res.count === 0) return false;
  const c = await prisma.course.findUnique({ where: { id }, select: { createdByUserId: true, status: true } });
  if (c) pushToUser(c.createdByUserId, 'course:updated', { id, status: c.status });
  return true;
}

export function startCourseOutlineWorker() {
  const worker = new Worker<CourseOutlineJob>(
    QUEUE_NAMES.COURSE_OUTLINE,
    async (bullJob) => {
      const { courseId } = bullJob.data;
      const course = await prisma.course.findFirst({ where: { id: courseId, deletedAt: null } });
      if (!course) {
        logger.warn({ courseId }, '[course] course missing/deleted; skipping outline');
        return;
      }

      // Mark in-progress so the UI shows a spinner even if the create path left it as draft.
      await setStatus(courseId, { status: 'outlining' });

      const cfg = await resolveContentConfig();
      const scriptCfg = { provider: cfg.llmProvider, apiKey: cfg.geminiApiKey, model: cfg.geminiModel };

      // Derive the topic from the landing page if the course was briefed with a URL.
      let topic = course.topic ?? '';
      if (course.source === 'landing' && course.landingUrl) {
        const pageText = await fetchPageText(course.landingUrl);
        const derived = await deriveBriefFromPage(pageText, scriptCfg);
        topic = topic || derived.topic;
        await setStatus(courseId, { topic });
      }

      const agent = course.agentType as ContentAgent;
      const curriculum = await generateCurriculum(
        { topic, agent, system: cfg.agentPrompts[agent], brief: course.brief ?? undefined },
        scriptCfg,
      );

      // Build ordered module + lesson rows. idx is 1-based array position (array order IS order).
      const moduleRows = curriculum.map((m, mi) => ({
        id: uuidv7(),
        courseId,
        idx: mi + 1,
        title: m.title,
        summary: m.summary || null,
      }));
      const lessonRows = curriculum.flatMap((m, mi) =>
        m.lessons.map((l, li) => ({
          id: uuidv7(),
          courseId,
          moduleId: moduleRows[mi].id,
          idx: li + 1,
          title: l.title,
          objective: l.objective || null,
          status: 'outlined',
        })),
      );

      // Replace any prior outline (regeneration) then insert the fresh one — atomically, so a
      // crash between can't leave the course with a half-written outline. Lessons FK modules, so
      // delete lessons→modules and create modules→lessons in order.
      await prisma.$transaction([
        prisma.courseLesson.deleteMany({ where: { courseId } }),
        prisma.courseModule.deleteMany({ where: { courseId } }),
        prisma.courseModule.createMany({ data: moduleRows }),
        prisma.courseLesson.createMany({ data: lessonRows }),
      ]);

      await setStatus(courseId, { status: 'outline_ready', error: null });
      logger.info({ courseId, modules: moduleRows.length, lessons: lessonRows.length }, '[course] outline ready');
    },
    { connection: bullConnection, concurrency: 3 },
  );

  worker.on('failed', async (bullJob, err) => {
    const courseId = bullJob?.data?.courseId;
    logger.warn({ courseId, err: err.message }, '[course] outline job failed');
    if (courseId && bullJob && bullJob.attemptsMade >= (bullJob.opts.attempts ?? 1)) {
      await setStatus(courseId, { status: 'failed', error: err.message.slice(0, 500) }).catch(() => undefined);
    }
  });

  return worker;
}
