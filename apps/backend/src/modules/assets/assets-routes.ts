import { Router } from 'express';
import {
  CreateBrandKitSchema, UpdateBrandKitSchema, LogoUploadUrlSchema,
  MediaUploadUrlSchema, CreateMediaSchema, MediaListQuerySchema, CreateTalkingPhotoSchema,
  PERMISSIONS, type MediaListQuery,
} from '@pixel/shared';
import { asyncHandler, validateBody, validateQuery } from '../../middleware/validate.js';
import { authenticate, type AuthedRequest } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/rbac.js';
import * as assets from './assets-service.js';

/**
 * Content assets — Brand Kit + Media library. Reuses content.* capabilities: VIEW to list/read,
 * CREATE to add/update, DELETE to remove.
 */
export const assetsRouter = Router();
assetsRouter.use(authenticate);

const principalOf = (req: import('express').Request) => (req as AuthedRequest).principal;
const ipOf = (req: import('express').Request) => req.ip ?? null;

// ── Brand Kit ──
assetsRouter.get(
  '/brand-kits',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) => res.json(await assets.listBrandKits(principalOf(req)))),
);

// Must precede '/brand-kits/:id'.
assetsRouter.post(
  '/brand-kits/logo-upload-url',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(LogoUploadUrlSchema),
  asyncHandler(async (req, res) => res.json(await assets.createLogoUploadUrl(req.body.contentType))),
);

assetsRouter.post(
  '/brand-kits',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(CreateBrandKitSchema),
  asyncHandler(async (req, res) => res.status(201).json(await assets.createBrandKit(principalOf(req), req.body, ipOf(req)))),
);

assetsRouter.get(
  '/brand-kits/:id',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) => res.json(await assets.getBrandKit(principalOf(req), req.params.id))),
);

assetsRouter.patch(
  '/brand-kits/:id',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(UpdateBrandKitSchema),
  asyncHandler(async (req, res) => res.json(await assets.updateBrandKit(principalOf(req), req.params.id, req.body, ipOf(req)))),
);

assetsRouter.delete(
  '/brand-kits/:id',
  requirePermission(PERMISSIONS.CONTENT_DELETE),
  asyncHandler(async (req, res) => {
    await assets.deleteBrandKit(principalOf(req), req.params.id, ipOf(req));
    res.status(204).send();
  }),
);

// ── Media library ──
assetsRouter.get(
  '/media',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  validateQuery(MediaListQuerySchema),
  asyncHandler(async (req, res) => {
    const query = (req as AuthedRequest & { validatedQuery: MediaListQuery }).validatedQuery;
    res.json(await assets.listMedia(principalOf(req), query));
  }),
);

assetsRouter.post(
  '/media/upload-url',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(MediaUploadUrlSchema),
  asyncHandler(async (req, res) => res.json(await assets.createMediaUploadUrl(req.body.contentType))),
);

// Talking Photo (Captions.ai / Mirage): portrait image + audio clip → a new video asset.
assetsRouter.post(
  '/media/talking-photo',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(CreateTalkingPhotoSchema),
  asyncHandler(async (req, res) =>
    res.status(201).json(await assets.createTalkingPhoto(principalOf(req), req.body.imageMediaId, req.body.audioMediaId, req.body.name, ipOf(req)))),
);

assetsRouter.post(
  '/media',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(CreateMediaSchema),
  asyncHandler(async (req, res) => res.status(201).json(await assets.createMedia(principalOf(req), req.body, ipOf(req)))),
);

assetsRouter.delete(
  '/media/:id',
  requirePermission(PERMISSIONS.CONTENT_DELETE),
  asyncHandler(async (req, res) => {
    await assets.deleteMedia(principalOf(req), req.params.id, ipOf(req));
    res.status(204).send();
  }),
);
