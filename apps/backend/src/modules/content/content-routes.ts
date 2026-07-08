import { Router } from 'express';
import {
  CreateContentJobSchema,
  ContentJobListQuerySchema,
  ContentReviewSchema,
  ScheduleContentSchema,
  TranslateVideoSchema,
  PERMISSIONS,
  type ContentJobListQuery,
} from '@pixel/shared';
import { asyncHandler, validateBody, validateQuery } from '../../middleware/validate.js';
import { authenticate, type AuthedRequest } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/rbac.js';
import * as content from './content-service.js';

/**
 * Content agent routes (§ Content). Create → the render pipeline runs async; poll the job or
 * listen on realtime `content:updated`. Approve/reject is the human gate (CONTENT_APPROVE).
 */
export const contentRouter = Router();
contentRouter.use(authenticate);

const principalOf = (req: import('express').Request) => (req as AuthedRequest).principal;
const ipOf = (req: import('express').Request) => req.ip ?? null;

contentRouter.get(
  '/',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  validateQuery(ContentJobListQuerySchema),
  asyncHandler(async (req, res) => {
    const query = (req as AuthedRequest & { validatedQuery: ContentJobListQuery }).validatedQuery;
    res.json(await content.listContentJobs(principalOf(req), query));
  }),
);

contentRouter.post(
  '/',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(CreateContentJobSchema),
  asyncHandler(async (req, res) =>
    res.status(201).json(await content.createContentJob(principalOf(req), req.body, ipOf(req))),
  ),
);

contentRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) => res.json(await content.getContentJob(principalOf(req), req.params.id))),
);

contentRouter.get(
  '/:id/video-url',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) => res.json(await content.getContentVideoUrl(principalOf(req), req.params.id))),
);

contentRouter.post(
  '/:id/regenerate',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  asyncHandler(async (req, res) => res.json(await content.regenerateContentJob(principalOf(req), req.params.id, ipOf(req)))),
);

contentRouter.post(
  '/:id/approve',
  requirePermission(PERMISSIONS.CONTENT_APPROVE),
  validateBody(ContentReviewSchema),
  asyncHandler(async (req, res) => res.json(await content.approveContentJob(principalOf(req), req.params.id, req.body, ipOf(req)))),
);

contentRouter.post(
  '/:id/reject',
  requirePermission(PERMISSIONS.CONTENT_APPROVE),
  validateBody(ContentReviewSchema),
  asyncHandler(async (req, res) => res.json(await content.rejectContentJob(principalOf(req), req.params.id, req.body, ipOf(req)))),
);

contentRouter.post(
  '/:id/schedule',
  requirePermission(PERMISSIONS.CONTENT_APPROVE),
  validateBody(ScheduleContentSchema),
  asyncHandler(async (req, res) => res.json(await content.scheduleContentPosts(principalOf(req), req.params.id, req.body, ipOf(req)))),
);

// Video translation (dubbing) — submit, then poll status; result lands in the Media library.
contentRouter.post(
  '/:id/translate',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(TranslateVideoSchema),
  asyncHandler(async (req, res) => res.json(await content.translateVideo(principalOf(req), req.params.id, req.body.language, ipOf(req)))),
);

contentRouter.get(
  '/:id/translate/:translateId/status',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) =>
    res.json(await content.getTranslationStatus(principalOf(req), req.params.id, req.params.translateId, String(req.query.language ?? '')))),
);

contentRouter.post(
  '/posts/:postId/cancel',
  requirePermission(PERMISSIONS.CONTENT_APPROVE),
  asyncHandler(async (req, res) => {
    await content.cancelScheduledPost(principalOf(req), req.params.postId, ipOf(req));
    res.status(204).send();
  }),
);

contentRouter.post(
  '/posts/:postId/retry',
  requirePermission(PERMISSIONS.CONTENT_APPROVE),
  asyncHandler(async (req, res) => res.json(await content.retryScheduledPost(principalOf(req), req.params.postId, ipOf(req)))),
);

contentRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.CONTENT_DELETE),
  asyncHandler(async (req, res) => {
    await content.softDeleteContentJob(principalOf(req), req.params.id, ipOf(req));
    res.status(204).send();
  }),
);
