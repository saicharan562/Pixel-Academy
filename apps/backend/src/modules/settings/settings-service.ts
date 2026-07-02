import type { AuthPrincipal, ContentSettingsInput, ContentSettingsView, SecretSettingView } from '@pixel/shared';
import { CONTENT_AGENT } from '@pixel/shared';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';
import { encryptSecret, decryptSecret, last4 } from '../../lib/secret-crypto.js';
import { SETTING_KEYS, SECRET_KEYS, agentPromptKey } from '../../lib/app-settings.js';
import { DEFAULT_AGENT_SYSTEM } from '../../lib/gemini.js';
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

  return {
    llmProvider,
    geminiModel,
    heygenAvatarId,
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
    [SETTING_KEYS.HEYGEN_VOICE_ID]: input.heygenVoiceId,
    [SETTING_KEYS.PUBLISH_PROVIDER]: input.publishProvider,
    [SETTING_KEYS.AYRSHARE_API_KEY]: input.ayrshareApiKey,
    [SETTING_KEYS.META_ACCESS_TOKEN]: input.metaAccessToken,
    [SETTING_KEYS.META_IG_USER_ID]: input.metaIgUserId,
    [SETTING_KEYS.YOUTUBE_ACCESS_TOKEN]: input.youtubeAccessToken,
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
