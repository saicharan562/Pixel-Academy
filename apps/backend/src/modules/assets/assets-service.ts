import type {
  AuthPrincipal, CreateBrandKitInput, UpdateBrandKitInput,
  CreateMediaInput, MediaListQuery,
} from '@pixel/shared';
import { ROLE } from '@pixel/shared';
import { prisma } from '../../lib/prisma.js';
import { uuidv7 } from '../../lib/uuid.js';
import { notFound, badRequest } from '../../lib/errors.js';
import { cursorArgs, toPage } from '../../lib/pagination.js';
import { writeAudit } from '../audit/audit-service.js';
import { presignUpload, presignDownload, buildStorageKey, deleteObject, putObject } from '../storage/storage-service.js';
import { resolveEditConfig } from '../../lib/app-settings.js';
import { chargeSpend } from '../../lib/spend-guard.js';
import { generateTalkingPhoto } from '../../lib/captions.js';

/**
 * Content assets (§ Content) — Brand Kit + Media library. Both are scoped per creator (Staff see
 * their own; Manager/Admin see all), mirroring campaigns. Brand Kits pre-fill briefs and carry
 * logo/colours into renders; Media are reusable clips/images the edit stage can composite.
 */

function scopeWhere(principal: AuthPrincipal): Record<string, unknown> {
  const base: Record<string, unknown> = { deletedAt: null };
  if (principal.role === ROLE.ADMIN || principal.role === ROLE.MANAGER) return base;
  return { ...base, createdByUserId: principal.userId };
}

// ───────────────────────── Brand Kit ─────────────────────────
const brandSelect = {
  id: true, name: true, primaryColor: true, accentColor: true, logoStorageKey: true,
  defaultCta: true, defaultTone: true, defaultAudience: true, voiceDescription: true,
  createdByUserId: true, createdAt: true, updatedAt: true,
} as const;

/** Empty strings from the form mean "clear this field" → store null. */
function clean<T extends Record<string, unknown>>(input: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) out[k] = v === '' ? null : v;
  return out as T;
}

export async function listBrandKits(principal: AuthPrincipal) {
  const rows = await prisma.contentBrandKit.findMany({
    where: scopeWhere(principal), orderBy: { createdAt: 'asc' }, select: brandSelect,
  });
  return withLogoUrls(rows);
}

async function loadBrandKit(principal: AuthPrincipal, id: string) {
  const b = await prisma.contentBrandKit.findFirst({ where: { ...scopeWhere(principal), id }, select: brandSelect });
  if (!b) throw notFound('Brand kit not found');
  return b;
}

export async function getBrandKit(principal: AuthPrincipal, id: string) {
  return (await withLogoUrls([await loadBrandKit(principal, id)]))[0];
}

export async function createBrandKit(principal: AuthPrincipal, input: CreateBrandKitInput, ip: string | null) {
  const id = uuidv7();
  const kit = await prisma.contentBrandKit.create({
    data: { id, ...clean(input), createdByUserId: principal.userId }, select: brandSelect,
  });
  await writeAudit({ actorId: principal.userId, action: 'brandkit.create', entityType: 'content_brand_kit', entityId: id, after: { name: input.name }, ip });
  return (await withLogoUrls([kit]))[0];
}

export async function updateBrandKit(principal: AuthPrincipal, id: string, input: UpdateBrandKitInput, ip: string | null) {
  await loadBrandKit(principal, id);
  const kit = await prisma.contentBrandKit.update({ where: { id }, data: clean(input), select: brandSelect });
  await writeAudit({ actorId: principal.userId, action: 'brandkit.update', entityType: 'content_brand_kit', entityId: id, ip });
  return (await withLogoUrls([kit]))[0];
}

export async function deleteBrandKit(principal: AuthPrincipal, id: string, ip: string | null) {
  const kit = await loadBrandKit(principal, id);
  // Un-link the brand from any campaigns (keep them), then soft-delete.
  await prisma.contentCampaign.updateMany({ where: { brandId: id }, data: { brandId: null } });
  await prisma.contentBrandKit.update({ where: { id }, data: { deletedAt: new Date() } });
  if (kit.logoStorageKey) await deleteObject(kit.logoStorageKey).catch(() => undefined);
  await writeAudit({ actorId: principal.userId, action: 'brandkit.delete', entityType: 'content_brand_kit', entityId: id, ip });
}

/** Presigned PUT so the browser uploads a brand logo straight to the bucket. */
export async function createLogoUploadUrl(contentType: string) {
  const ext = (contentType.split('/')[1] ?? 'png').replace('+xml', '');
  const storageKey = buildStorageKey('brand-logos', `logo.${ext}`);
  const uploadUrl = await presignUpload(storageKey, contentType);
  return { uploadUrl, storageKey };
}

/** Attach short-lived presigned URLs so the UI can render logo previews. */
async function withLogoUrls<T extends { logoStorageKey: string | null }>(rows: T[]): Promise<(T & { logoUrl: string | null })[]> {
  return Promise.all(rows.map(async (r) => ({
    ...r,
    logoUrl: r.logoStorageKey ? await presignDownload(r.logoStorageKey, 3600).catch(() => null) : null,
  })));
}

// ───────────────────────── Media library ─────────────────────────
const mediaSelect = {
  id: true, name: true, kind: true, storageKey: true, mimeType: true, sizeBytes: true,
  createdByUserId: true, createdAt: true,
} as const;

export async function listMedia(principal: AuthPrincipal, query: MediaListQuery) {
  const where = { ...scopeWhere(principal), ...(query.kind ? { kind: query.kind } : {}) };
  const rows = await prisma.contentMedia.findMany({ where, select: mediaSelect, ...cursorArgs(query.limit, query.cursor, 'desc') });
  const page = toPage(rows, query.limit);
  page.data = await Promise.all(page.data.map(async (m) => ({ ...m, url: await presignDownload(m.storageKey, 3600).catch(() => null) })));
  return page;
}

/** Presigned PUT for a media asset (image / video / audio). */
export async function createMediaUploadUrl(contentType: string) {
  const [type, sub] = contentType.split('/');
  const ext = (sub ?? 'bin').replace('x-', '').replace('+xml', '');
  const storageKey = buildStorageKey(`media/${type}`, `asset.${ext}`);
  const uploadUrl = await presignUpload(storageKey, contentType);
  return { uploadUrl, storageKey };
}

export async function createMedia(principal: AuthPrincipal, input: CreateMediaInput, ip: string | null) {
  // Only ever register a media-upload key — never an arbitrary object (see avatar/voice guards).
  if (!/^media\//.test(input.storageKey)) throw notFound('Invalid media upload reference');
  const id = uuidv7();
  const media = await prisma.contentMedia.create({
    data: {
      id, name: input.name, kind: input.kind, storageKey: input.storageKey,
      mimeType: input.mimeType, sizeBytes: input.sizeBytes, createdByUserId: principal.userId,
    },
    select: mediaSelect,
  });
  await writeAudit({ actorId: principal.userId, action: 'media.create', entityType: 'content_media', entityId: id, after: { name: input.name, kind: input.kind }, ip });
  return { ...media, url: await presignDownload(media.storageKey, 3600).catch(() => null) };
}

export async function deleteMedia(principal: AuthPrincipal, id: string, ip: string | null) {
  const m = await prisma.contentMedia.findFirst({ where: { ...scopeWhere(principal), id }, select: { id: true, storageKey: true } });
  if (!m) throw notFound();
  await prisma.contentMedia.update({ where: { id }, data: { deletedAt: new Date() } });
  await deleteObject(m.storageKey).catch(() => undefined);
  await writeAudit({ actorId: principal.userId, action: 'media.delete', entityType: 'content_media', entityId: id, ip });
}

/** Fetch an object's bytes via a short-lived presigned GET. */
async function fetchBytes(storageKey: string): Promise<Buffer> {
  const url = await presignDownload(storageKey, 600);
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`asset fetch failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Generate a talking-photo video via Captions.ai (Mirage) from a library portrait image + audio
 * clip, storing the result as a new video asset. Mirage needs image+audio (no TTS) — the caller
 * supplies both. Charges 1 credit. Best-effort against the Mirage API.
 */
export async function createTalkingPhoto(
  principal: AuthPrincipal,
  imageMediaId: string, audioMediaId: string, name: string, ip: string | null,
) {
  const [image, audio] = await Promise.all([
    prisma.contentMedia.findFirst({ where: { ...scopeWhere(principal), id: imageMediaId }, select: { storageKey: true, mimeType: true, kind: true } }),
    prisma.contentMedia.findFirst({ where: { ...scopeWhere(principal), id: audioMediaId }, select: { storageKey: true, mimeType: true, kind: true } }),
  ]);
  if (!image || image.kind !== 'image') throw badRequest('Pick a portrait image from your Media library');
  if (!audio || audio.kind !== 'audio') throw badRequest('Pick an audio clip from your Media library');
  const editCfg = await resolveEditConfig();
  if (!editCfg.captionsApiKey) throw badRequest('Add a Captions.ai (Mirage) API key in Settings to generate talking photos.');

  await chargeSpend(principal.userId, 'render');
  const [imgBuf, audBuf] = await Promise.all([fetchBytes(image.storageKey), fetchBytes(audio.storageKey)]);
  const videoBuffer = await generateTalkingPhoto(
    editCfg.captionsApiKey,
    { buffer: imgBuf, mimeType: image.mimeType },
    { buffer: audBuf, mimeType: audio.mimeType },
  );

  const storageKey = buildStorageKey('media/video', `talking-photo-${uuidv7()}.mp4`);
  await putObject(storageKey, videoBuffer, 'video/mp4');
  const id = uuidv7();
  const media = await prisma.contentMedia.create({
    data: {
      id, name, kind: 'video', storageKey, mimeType: 'video/mp4', sizeBytes: videoBuffer.length,
      createdByUserId: principal.userId,
    },
    select: mediaSelect,
  });
  await writeAudit({ actorId: principal.userId, action: 'media.talking_photo', entityType: 'content_media', entityId: id, after: { name }, ip });
  return { ...media, url: await presignDownload(storageKey, 3600).catch(() => null) };
}
