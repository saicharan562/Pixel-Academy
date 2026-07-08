import type { AuthPrincipal, ContentSettingsInput, ContentSettingsView, SecretSettingView, EditFeature, AvatarCreateMethod } from '@pixel/shared';
import { CONTENT_AGENT, EDIT_FEATURE } from '@pixel/shared';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { encryptSecret, decryptSecret, last4 } from '../../lib/secret-crypto.js';
import { SETTING_KEYS, SECRET_KEYS, agentPromptKey, resolveContentConfig } from '../../lib/app-settings.js';
import { DEFAULT_AGENT_SYSTEM } from '../../lib/gemini.js';
import { listAvatars, listVoices, createAvatar, getAvatarStatus, createVoiceClone, type HeygenAvatarOption, type HeygenVoiceOption, type AvatarTrainingStatus } from '../../lib/heygen.js';
import { presignUpload, presignDownload, buildStorageKey } from '../storage/storage-service.js';
import { badRequest } from '../../lib/errors.js';
import { writeAudit } from '../audit/audit-service.js';

/**
 * App settings service — runtime config edited from the UI (currently the content-agent's
 * LLM/HeyGen keys). Secrets are encrypted at rest and NEVER returned to the client: the
 * view carries only `configured` + `last4` + where the effective value comes from
 * (DB setting, else process env). DB values win over env at read time (see lib/app-settings).
 */

/** Build the masked status of one secret: prefer a DB value, else fall back to env. */
function secretView(key: string, dbCiphertext: string | undefined, envVal: string | undefined): SecretSettingView {
  if (dbCiphertext) {
    const plain = decryptSecret(dbCiphertext, key);
    if (plain) return { configured: true, last4: last4(plain), source: 'db' };
  }
  if (envVal && envVal.length > 0) return { configured: true, last4: last4(envVal), source: 'env' };
  return { configured: false, last4: null, source: 'none' };
}

export async function getContentSettings(): Promise<ContentSettingsView> {
  const rows = await prisma.appSetting.findMany();
  const raw = new Map(rows.map((r) => [r.key, r.value] as const));

  const llmProvider = (raw.get(SETTING_KEYS.LLM_PROVIDER) ?? env.LLM_PROVIDER) === 'gemini' ? 'gemini' : 'stub';
  const geminiModel = raw.get(SETTING_KEYS.GEMINI_MODEL) || env.GEMINI_MODEL;
  const heygenAvatarId = raw.get(SETTING_KEYS.HEYGEN_AVATAR_ID) ?? env.HEYGEN_AVATAR_ID ?? '';
  const heygenAvatarKind =
    (raw.get(SETTING_KEYS.HEYGEN_AVATAR_KIND) ?? env.HEYGEN_AVATAR_KIND) === 'talking_photo' ? 'talking_photo' : 'avatar';
  const heygenVoiceId = raw.get(SETTING_KEYS.HEYGEN_VOICE_ID) ?? env.HEYGEN_VOICE_ID ?? '';

  const geminiApiKey = secretView(SETTING_KEYS.GEMINI_API_KEY, raw.get(SETTING_KEYS.GEMINI_API_KEY), env.GEMINI_API_KEY);
  const heygenApiKey = secretView(SETTING_KEYS.HEYGEN_API_KEY, raw.get(SETTING_KEYS.HEYGEN_API_KEY), env.HEYGEN_API_KEY);

  // Publishing
  const pv = raw.get(SETTING_KEYS.PUBLISH_PROVIDER) ?? env.PUBLISH_PROVIDER;
  const publishProvider = pv === 'ayrshare' || pv === 'meta_youtube' ? pv : 'stub';
  const metaIgUserId = raw.get(SETTING_KEYS.META_IG_USER_ID) ?? env.META_IG_USER_ID ?? '';
  const ayrshareApiKey = secretView(SETTING_KEYS.AYRSHARE_API_KEY, raw.get(SETTING_KEYS.AYRSHARE_API_KEY), env.AYRSHARE_API_KEY);
  const metaAccessToken = secretView(SETTING_KEYS.META_ACCESS_TOKEN, raw.get(SETTING_KEYS.META_ACCESS_TOKEN), env.META_ACCESS_TOKEN);
  const youtubeAccessToken = secretView(SETTING_KEYS.YOUTUBE_ACCESS_TOKEN, raw.get(SETTING_KEYS.YOUTUBE_ACCESS_TOKEN), env.YOUTUBE_ACCESS_TOKEN);
  const publishReady =
    publishProvider === 'ayrshare' ? ayrshareApiKey.configured
      : publishProvider === 'meta_youtube' ? (metaAccessToken.configured && metaIgUserId.length > 0)
      : false;

  // Effective per-agent prompts: a saved override, else the built-in default.
  const agentPrompts = CONTENT_AGENT.map((agent) => {
    const override = raw.get(agentPromptKey(agent));
    return { agent, prompt: override ?? DEFAULT_AGENT_SYSTEM[agent], isDefault: !override };
  });

  // Video editing
  const ep = raw.get(SETTING_KEYS.EDIT_PROVIDER) ?? env.EDIT_PROVIDER;
  const editProvider = ep === 'cloud' || ep === 'remotion' || ep === 'captions_ai' ? ep : 'stub';
  const editFeatures = (raw.get(SETTING_KEYS.EDIT_FEATURES) ?? env.EDIT_FEATURES)
    .split(',').map((f) => f.trim()).filter((f): f is EditFeature => (EDIT_FEATURE as readonly string[]).includes(f));
  const remotionRenderUrl = raw.get(SETTING_KEYS.REMOTION_RENDER_URL) ?? env.REMOTION_RENDER_URL ?? '';
  const editMusicUrl = raw.get(SETTING_KEYS.EDIT_MUSIC_URL) ?? env.EDIT_MUSIC_URL ?? '';
  const shotstackApiKey = secretView(SETTING_KEYS.SHOTSTACK_API_KEY, raw.get(SETTING_KEYS.SHOTSTACK_API_KEY), env.SHOTSTACK_API_KEY);
  const pexelsApiKey = secretView(SETTING_KEYS.PEXELS_API_KEY, raw.get(SETTING_KEYS.PEXELS_API_KEY), env.PEXELS_API_KEY);
  const captionsApiKey = secretView(SETTING_KEYS.CAPTIONS_API_KEY, raw.get(SETTING_KEYS.CAPTIONS_API_KEY), env.CAPTIONS_API_KEY);
  const captionsTemplateId = raw.get(SETTING_KEYS.CAPTIONS_TEMPLATE_ID) ?? env.CAPTIONS_TEMPLATE_ID ?? '';
  const editReady =
    editProvider === 'cloud' ? shotstackApiKey.configured
      : editProvider === 'remotion' ? remotionRenderUrl.length > 0
      : editProvider === 'captions_ai' ? captionsApiKey.configured && captionsTemplateId.length > 0
      : true;

  // Edit-Analysis engine
  const ap = raw.get(SETTING_KEYS.EDIT_ANALYSIS_PROVIDER) ?? env.EDIT_ANALYSIS_PROVIDER;
  const analysisProvider = ap === 'local' || ap === 'cloud' ? ap : 'stub';
  const analysisServiceUrl = raw.get(SETTING_KEYS.ANALYSIS_SERVICE_URL) ?? env.ANALYSIS_SERVICE_URL ?? '';
  const analysisModel = raw.get(SETTING_KEYS.ANALYSIS_MODEL) || env.ANALYSIS_MODEL;
  const anthropicApiKey = secretView(SETTING_KEYS.ANTHROPIC_API_KEY, raw.get(SETTING_KEYS.ANTHROPIC_API_KEY), env.ANTHROPIC_API_KEY);
  const analysisReady =
    analysisProvider === 'stub' ? true
      : analysisProvider === 'local' ? analysisServiceUrl.length > 0
      : anthropicApiKey.configured;

  // Spend controls
  const numSetting = (key: string, envVal: string | undefined) => {
    const v = raw.get(key) ?? envVal;
    const n = v ? Number(v) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const dailySpendCap = numSetting(SETTING_KEYS.DAILY_SPEND_CAP, env.DAILY_SPEND_CAP);
  const globalSpendCap = numSetting(SETTING_KEYS.GLOBAL_SPEND_CAP, env.GLOBAL_SPEND_CAP);
  const spendKillSwitch = (raw.get(SETTING_KEYS.SPEND_KILL_SWITCH) ?? env.SPEND_KILL_SWITCH ?? 'false') === 'true';

  return {
    llmProvider,
    geminiModel,
    heygenAvatarId,
    heygenAvatarKind,
    heygenVoiceId,
    geminiApiKey,
    heygenApiKey,
    renderReady: heygenApiKey.configured && heygenAvatarId.length > 0,
    publishProvider,
    metaIgUserId,
    ayrshareApiKey,
    metaAccessToken,
    youtubeAccessToken,
    publishReady,
    agentPrompts,
    editProvider,
    editFeatures,
    remotionRenderUrl,
    editMusicUrl,
    shotstackApiKey,
    pexelsApiKey,
    captionsApiKey,
    captionsTemplateId,
    editReady,
    analysisProvider,
    analysisServiceUrl,
    analysisModel,
    anthropicApiKey,
    analysisReady,
    dailySpendCap,
    globalSpendCap,
    spendKillSwitch,
  };
}

/** Upsert one key; an empty string clears (deletes) it so the env fallback resumes. */
async function put(key: string, value: string, updatedBy: string) {
  const isSecret = SECRET_KEYS.has(key);
  if (value.length === 0) {
    await prisma.appSetting.deleteMany({ where: { key } });
    return;
  }
  const stored = isSecret ? encryptSecret(value) : value;
  await prisma.appSetting.upsert({
    where: { key },
    create: { key, value: stored, isSecret, updatedBy },
    update: { value: stored, isSecret, updatedBy },
  });
}

/**
 * Cache the HeyGen catalog: /v2/avatars is ~500KB and takes ~65s, but the list barely changes.
 * Keyed by the resolved API key so a key change re-fetches; invalidated when an avatar is created.
 */
interface HeygenAssets { avatars: HeygenAvatarOption[]; voices: HeygenVoiceOption[] }
let assetsCache: { key: string; at: number; data: HeygenAssets } | null = null;
const ASSETS_TTL_MS = 60 * 60_000; // 1 hour

/** Live HeyGen avatars + voices for the Settings picker (uses the resolved key). Cached (slow API). */
export async function getHeygenAssets(): Promise<HeygenAssets> {
  const cfg = await resolveContentConfig();
  if (!cfg.heygenApiKey) throw badRequest('Add a HeyGen API key and save first, then load avatars & voices.');
  // Serve from cache when fresh and the key is unchanged — avoids the ~65s HeyGen round-trip.
  if (assetsCache && assetsCache.key === cfg.heygenApiKey && Date.now() - assetsCache.at < ASSETS_TTL_MS) {
    return assetsCache.data;
  }
  // Settle independently so a voices-only failure doesn't blank the avatar picker.
  const [avatarsRes, voicesRes] = await Promise.allSettled([
    listAvatars(cfg.heygenApiKey),
    listVoices(cfg.heygenApiKey),
  ]);
  // Avatars are essential — surface the REAL reason (auth / timeout / HeyGen status) so the UI
  // can tell "key rejected" from "HeyGen unreachable" instead of a generic "check the key".
  if (avatarsRes.status === 'rejected') {
    const reason = avatarsRes.reason instanceof Error ? avatarsRes.reason.message : 'HeyGen unreachable or invalid key';
    throw badRequest(`Couldn't load avatars from HeyGen — ${reason}`);
  }
  const data: HeygenAssets = {
    avatars: avatarsRes.value,
    voices: voicesRes.status === 'fulfilled' ? voicesRes.value : [],
  };
  assetsCache = { key: cfg.heygenApiKey, at: Date.now(), data };
  return data;
}

/** Drop the cached catalog so the next load reflects a just-created avatar. */
function invalidateAssetsCache() { assetsCache = null; }

/** Presigned PUT so the browser uploads the avatar source (image or short video) straight to the bucket. */
export async function createAvatarUploadUrl(contentType: string) {
  const ext = contentType.split('/')[1] ?? 'bin';
  const storageKey = buildStorageKey('avatars', `source.${ext}`);
  const uploadUrl = await presignUpload(storageKey, contentType);
  return { uploadUrl, storageKey };
}

/**
 * Create a HeyGen avatar from the uploaded media, by method (Photo Avatar / Avatar IV / Avatar V).
 * Returns the new id and how it renders — `kind: 'talking_photo'` (Avatar IV) is used per-render
 * and needs the talking-photo render branch; `kind: 'avatar'` slots straight into the picker.
 */
export async function createAvatarFromUpload(method: AvatarCreateMethod, storageKey: string, name: string) {
  const cfg = await resolveContentConfig();
  if (!cfg.heygenApiKey) throw badRequest('Add a HeyGen API key and save first, then create an avatar.');
  // Only ever presign an avatar-upload key. Without this, a caller could pass ANY object key
  // (client documents, rendered videos) and have us hand a third party a download URL for it.
  if (!/^avatars\//.test(storageKey)) throw badRequest('Invalid avatar upload reference');
  // HeyGen fetches the media over HTTPS; give it a longer-lived presigned GET.
  const mediaUrl = await presignDownload(storageKey, 1800);
  const { id, kind } = await createAvatar(cfg.heygenApiKey, method, mediaUrl, name);
  invalidateAssetsCache(); // new avatar → next picker load must re-fetch
  // Video-trained twins (Avatar V) and photo avatars train asynchronously; the caller polls
  // getDigitalTwinStatus until 'ready'. Avatar IV talking-photos are usable immediately.
  const training = method === 'avatar_iv' ? false : true;
  return { avatarId: id, kind, training };
}

/** Presigned PUT so the browser uploads a voice-clone audio sample straight to the bucket. */
export async function createVoiceUploadUrl(contentType: string) {
  const ext = (contentType.split('/')[1] ?? 'bin').replace('x-', '');
  const storageKey = buildStorageKey('voices', `sample.${ext}`);
  const uploadUrl = await presignUpload(storageKey, contentType);
  return { uploadUrl, storageKey };
}

/** Clone a HeyGen voice from an uploaded audio sample; returns the new voice_id. */
export async function createVoiceFromUpload(storageKey: string, name: string) {
  const cfg = await resolveContentConfig();
  if (!cfg.heygenApiKey) throw badRequest('Add a HeyGen API key and save first, then clone a voice.');
  // Only ever presign a voice-upload key — never an arbitrary object (see createAvatarFromUpload).
  if (!/^voices\//.test(storageKey)) throw badRequest('Invalid voice upload reference');
  const mediaUrl = await presignDownload(storageKey, 1800);
  const voiceId = await createVoiceClone(cfg.heygenApiKey, mediaUrl, name);
  invalidateAssetsCache(); // new voice → next picker load must re-fetch
  return { voiceId };
}

/**
 * Poll a just-created avatar's training status (Avatar V digital twin / Photo Avatar). The picker
 * only shows it once ready; 'unknown' is treated as ready so an unsupported status endpoint on the
 * user's plan never leaves the twin stuck "training" forever.
 */
export async function getDigitalTwinStatus(avatarId: string): Promise<{ status: AvatarTrainingStatus; ready: boolean }> {
  const cfg = await resolveContentConfig();
  if (!cfg.heygenApiKey) throw badRequest('Add a HeyGen API key and save first.');
  const status = await getAvatarStatus(cfg.heygenApiKey, avatarId);
  const ready = status === 'ready' || status === 'unknown';
  if (ready) invalidateAssetsCache(); // trained → make sure the next picker load includes it
  return { status, ready };
}

export async function updateContentSettings(
  principal: AuthPrincipal,
  input: ContentSettingsInput,
  ip: string | null,
): Promise<ContentSettingsView> {
  const changed: string[] = [];
  const map: Record<string, string | undefined> = {
    [SETTING_KEYS.LLM_PROVIDER]: input.llmProvider,
    [SETTING_KEYS.GEMINI_API_KEY]: input.geminiApiKey,
    [SETTING_KEYS.GEMINI_MODEL]: input.geminiModel,
    [SETTING_KEYS.HEYGEN_API_KEY]: input.heygenApiKey,
    [SETTING_KEYS.HEYGEN_AVATAR_ID]: input.heygenAvatarId,
    [SETTING_KEYS.HEYGEN_AVATAR_KIND]: input.heygenAvatarKind,
    [SETTING_KEYS.HEYGEN_VOICE_ID]: input.heygenVoiceId,
    [SETTING_KEYS.PUBLISH_PROVIDER]: input.publishProvider,
    [SETTING_KEYS.AYRSHARE_API_KEY]: input.ayrshareApiKey,
    [SETTING_KEYS.META_ACCESS_TOKEN]: input.metaAccessToken,
    [SETTING_KEYS.META_IG_USER_ID]: input.metaIgUserId,
    [SETTING_KEYS.YOUTUBE_ACCESS_TOKEN]: input.youtubeAccessToken,
    [SETTING_KEYS.EDIT_PROVIDER]: input.editProvider,
    [SETTING_KEYS.SHOTSTACK_API_KEY]: input.shotstackApiKey,
    [SETTING_KEYS.REMOTION_RENDER_URL]: input.remotionRenderUrl,
    [SETTING_KEYS.EDIT_MUSIC_URL]: input.editMusicUrl,
    [SETTING_KEYS.PEXELS_API_KEY]: input.pexelsApiKey,
    [SETTING_KEYS.CAPTIONS_API_KEY]: input.captionsApiKey,
    [SETTING_KEYS.CAPTIONS_TEMPLATE_ID]: input.captionsTemplateId,
    // Edit-Analysis engine
    [SETTING_KEYS.EDIT_ANALYSIS_PROVIDER]: input.analysisProvider,
    [SETTING_KEYS.ANALYSIS_SERVICE_URL]: input.analysisServiceUrl,
    [SETTING_KEYS.ANALYSIS_MODEL]: input.analysisModel,
    [SETTING_KEYS.ANTHROPIC_API_KEY]: input.anthropicApiKey,
    // Features: a comma list. An empty array clears to "none" (all edits off).
    [SETTING_KEYS.EDIT_FEATURES]: input.editFeatures ? input.editFeatures.join(',') : undefined,
    // Spend controls
    [SETTING_KEYS.DAILY_SPEND_CAP]: input.dailySpendCap !== undefined ? String(input.dailySpendCap) : undefined,
    [SETTING_KEYS.GLOBAL_SPEND_CAP]: input.globalSpendCap !== undefined ? String(input.globalSpendCap) : undefined,
    [SETTING_KEYS.SPEND_KILL_SWITCH]: input.spendKillSwitch !== undefined ? String(input.spendKillSwitch) : undefined,
  };
  // Per-agent prompt overrides (empty string resets to default).
  if (input.agentPrompts) {
    for (const agent of CONTENT_AGENT) {
      const val = input.agentPrompts[agent];
      if (val !== undefined) map[agentPromptKey(agent)] = val;
    }
  }

  for (const [key, value] of Object.entries(map)) {
    if (value === undefined) continue; // omitted → leave untouched
    await put(key, value, principal.userId);
    changed.push(key);
  }

  // Audit which keys changed — but never log the secret values themselves.
  await writeAudit({
    actorId: principal.userId, action: 'settings.update', entityType: 'app_setting',
    entityId: 'content', after: { changed }, ip,
  });

  return getContentSettings();
}
