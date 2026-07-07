import { Router } from 'express';
import { ContentSettingsSchema, AvatarUploadUrlSchema, CreateAvatarSchema, VoiceUploadUrlSchema, CreateVoiceSchema, PERMISSIONS } from '@pixel/shared';
import { asyncHandler, validateBody } from '../../middleware/validate.js';
import { authenticate, type AuthedRequest } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/rbac.js';
import * as settings from './settings-service.js';

/**
 * App settings routes (Admin only). GET returns the masked content-agent config; PUT
 * updates it. Secret values (API keys) are write-only — accepted here, encrypted, and
 * never read back.
 */
export const settingsRouter = Router();
settingsRouter.use(authenticate);

const principalOf = (req: import('express').Request) => (req as AuthedRequest).principal;
const ipOf = (req: import('express').Request) => req.ip ?? null;

settingsRouter.get(
  '/content',
  requirePermission(PERMISSIONS.SETTINGS_VIEW),
  asyncHandler(async (_req, res) => res.json(await settings.getContentSettings())),
);

settingsRouter.get(
  '/heygen/assets',
  requirePermission(PERMISSIONS.SETTINGS_VIEW),
  asyncHandler(async (_req, res) => res.json(await settings.getHeygenAssets())),
);

settingsRouter.patch(
  '/content',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validateBody(ContentSettingsSchema),
  asyncHandler(async (req, res) => res.json(await settings.updateContentSettings(principalOf(req), req.body, ipOf(req)))),
);

/**
 * Avatar IV (HeyGen photo avatar) creation, in two steps so the image bytes never touch the API:
 * 1) POST /heygen/avatar/upload-url — mint a presigned PUT; the browser uploads straight to the bucket.
 * 2) POST /heygen/avatar — hand HeyGen a presigned GET of the uploaded image; get back the new avatar id.
 */
settingsRouter.post(
  '/heygen/avatar/upload-url',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validateBody(AvatarUploadUrlSchema),
  asyncHandler(async (req, res) => res.json(await settings.createAvatarUploadUrl(req.body.contentType))),
);

settingsRouter.post(
  '/heygen/avatar',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validateBody(CreateAvatarSchema),
  asyncHandler(async (req, res) => res.json(await settings.createAvatarFromUpload(req.body.method, req.body.storageKey, req.body.name))),
);

// Poll a training avatar (Avatar V digital twin / Photo Avatar) until it's ready to use.
settingsRouter.get(
  '/heygen/avatar/:id/status',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  asyncHandler(async (req, res) => res.json(await settings.getDigitalTwinStatus(req.params.id))),
);

/**
 * Voice cloning, same two-step pattern as avatars so the audio bytes never touch our API:
 * 1) POST /heygen/voice/upload-url — presigned PUT; the browser uploads the sample to the bucket.
 * 2) POST /heygen/voice — hand HeyGen a presigned GET of the clip; get back the new voice id.
 */
settingsRouter.post(
  '/heygen/voice/upload-url',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validateBody(VoiceUploadUrlSchema),
  asyncHandler(async (req, res) => res.json(await settings.createVoiceUploadUrl(req.body.contentType))),
);

settingsRouter.post(
  '/heygen/voice',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validateBody(CreateVoiceSchema),
  asyncHandler(async (req, res) => res.json(await settings.createVoiceFromUpload(req.body.storageKey, req.body.name))),
);
