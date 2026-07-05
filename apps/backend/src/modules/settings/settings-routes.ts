import { Router } from 'express';
import { ContentSettingsSchema, PERMISSIONS } from '@pixel/shared';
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
