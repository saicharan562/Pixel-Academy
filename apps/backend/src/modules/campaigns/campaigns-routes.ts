import { Router } from 'express';
import {
  CreateCampaignSchema,
  CampaignListQuerySchema,
  ScriptDecisionSchema,
  ApproveScriptSchema,
  EditScriptSchema,
  CreateFolderSchema,
  MoveCampaignSchema,
  PERMISSIONS,
  type CampaignListQuery,
} from '@pixel/shared';
import { asyncHandler, validateBody, validateQuery } from '../../middleware/validate.js';
import { authenticate, type AuthedRequest } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/rbac.js';
import * as campaigns from './campaigns-service.js';

/**
 * Content campaign routes. Reuses the content.* capabilities (a campaign is content):
 * VIEW to list/read, CREATE to start/regenerate, APPROVE to pick winners, DELETE to remove.
 */
export const campaignsRouter = Router();
campaignsRouter.use(authenticate);

const principalOf = (req: import('express').Request) => (req as AuthedRequest).principal;
const ipOf = (req: import('express').Request) => req.ip ?? null;

campaignsRouter.get(
  '/',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  validateQuery(CampaignListQuerySchema),
  asyncHandler(async (req, res) => {
    const query = (req as AuthedRequest & { validatedQuery: CampaignListQuery }).validatedQuery;
    res.json(await campaigns.listCampaigns(principalOf(req), query));
  }),
);

campaignsRouter.post(
  '/',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(CreateCampaignSchema),
  asyncHandler(async (req, res) => res.status(201).json(await campaigns.createCampaign(principalOf(req), req.body, ipOf(req)))),
);

// NB: must precede '/:id' so it isn't captured as a campaign id.
campaignsRouter.get(
  '/usage',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) => res.json(await campaigns.getUsage(principalOf(req)))),
);

// ── Folders (also precede '/:id') ──
campaignsRouter.get(
  '/folders',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) => res.json(await campaigns.listFolders(principalOf(req)))),
);

campaignsRouter.post(
  '/folders',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(CreateFolderSchema),
  asyncHandler(async (req, res) => res.status(201).json(await campaigns.createFolder(principalOf(req), req.body.name, ipOf(req)))),
);

campaignsRouter.delete(
  '/folders/:folderId',
  requirePermission(PERMISSIONS.CONTENT_DELETE),
  asyncHandler(async (req, res) => {
    await campaigns.deleteFolder(principalOf(req), req.params.folderId, ipOf(req));
    res.status(204).send();
  }),
);

campaignsRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.CONTENT_VIEW),
  asyncHandler(async (req, res) => res.json(await campaigns.getCampaign(principalOf(req), req.params.id))),
);

campaignsRouter.post(
  '/:id/generate',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  asyncHandler(async (req, res) => res.json(await campaigns.generateDraft(principalOf(req), req.params.id, ipOf(req)))),
);

campaignsRouter.patch(
  '/:id/folder',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(MoveCampaignSchema),
  asyncHandler(async (req, res) => res.json(await campaigns.moveCampaign(principalOf(req), req.params.id, req.body.folderId, ipOf(req)))),
);

campaignsRouter.post(
  '/:id/regenerate',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  asyncHandler(async (req, res) => res.json(await campaigns.regenerateScripts(principalOf(req), req.params.id, ipOf(req)))),
);

campaignsRouter.post(
  '/:id/scripts/:candidateId/approve',
  requirePermission(PERMISSIONS.CONTENT_APPROVE),
  validateBody(ApproveScriptSchema),
  asyncHandler(async (req, res) => res.json(await campaigns.approveScript(principalOf(req), req.params.id, req.params.candidateId, req.body, ipOf(req)))),
);

campaignsRouter.patch(
  '/:id/scripts/:candidateId',
  requirePermission(PERMISSIONS.CONTENT_CREATE),
  validateBody(EditScriptSchema),
  asyncHandler(async (req, res) => res.json(await campaigns.editScript(principalOf(req), req.params.id, req.params.candidateId, req.body, ipOf(req)))),
);

campaignsRouter.post(
  '/:id/scripts/:candidateId/reject',
  requirePermission(PERMISSIONS.CONTENT_APPROVE),
  validateBody(ScriptDecisionSchema),
  asyncHandler(async (req, res) => res.json(await campaigns.rejectScript(principalOf(req), req.params.id, req.params.candidateId, req.body, ipOf(req)))),
);

campaignsRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.CONTENT_DELETE),
  asyncHandler(async (req, res) => {
    await campaigns.softDeleteCampaign(principalOf(req), req.params.id, ipOf(req));
    res.status(204).send();
  }),
);
