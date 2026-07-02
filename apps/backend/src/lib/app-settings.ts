import { CONTENT_AGENT, EDIT_FEATURE, type ContentAgent, type EditFeature } from '@pixel/shared';
import { prisma } from './prisma.js';
import { env } from '../config/env.js';
import { decryptSecret } from './secret-crypto.js';
import { DEFAULT_AGENT_SYSTEM } from './gemini.js';

/** app_settings key holding a per-agent system-prompt override, e.g. AGENT_PROMPT_social_reel. */
export const agentPromptKey = (agent: ContentAgent) => `AGENT_PROMPT_${agent}`;

/**
 * Runtime app settings — the content-agent config, resolved DB-over-env. Values set from
 * the Settings UI live in app_settings (secrets encrypted); anything unset falls back to
 * the process env. This is the single place the pipeline reads its effective config, so
 * changing a key in the UI takes effect on the next render with no redeploy.
 */

export const SETTING_KEYS = {
  LLM_PROVIDER: 'LLM_PROVIDER',
  GEMINI_API_KEY: 'GEMINI_API_KEY',
  GEMINI_MODEL: 'GEMINI_MODEL',
  HEYGEN_API_KEY: 'HEYGEN_API_KEY',
  HEYGEN_AVATAR_ID: 'HEYGEN_AVATAR_ID',
  HEYGEN_VOICE_ID: 'HEYGEN_VOICE_ID',
  // Publishing
  PUBLISH_PROVIDER: 'PUBLISH_PROVIDER',
  AYRSHARE_API_KEY: 'AYRSHARE_API_KEY',
  META_ACCESS_TOKEN: 'META_ACCESS_TOKEN',
  META_IG_USER_ID: 'META_IG_USER_ID',
  YOUTUBE_ACCESS_TOKEN: 'YOUTUBE_ACCESS_TOKEN',
  // Video editing
  EDIT_PROVIDER: 'EDIT_PROVIDER',
  EDIT_FEATURES: 'EDIT_FEATURES',
  SHOTSTACK_API_KEY: 'SHOTSTACK_API_KEY',
  REMOTION_RENDER_URL: 'REMOTION_RENDER_URL',
  EDIT_MUSIC_URL: 'EDIT_MUSIC_URL',
  PEXELS_API_KEY: 'PEXELS_API_KEY',
} as const;

/** Which keys hold secrets (encrypted at rest, never returned to the client). */
export const SECRET_KEYS = new Set<string>([
  SETTING_KEYS.GEMINI_API_KEY,
  SETTING_KEYS.HEYGEN_API_KEY,
  SETTING_KEYS.AYRSHARE_API_KEY,
  SETTING_KEYS.META_ACCESS_TOKEN,
  SETTING_KEYS.YOUTUBE_ACCESS_TOKEN,
  SETTING_KEYS.SHOTSTACK_API_KEY,
  SETTING_KEYS.PEXELS_API_KEY,
]);

export interface ContentConfig {
  llmProvider: 'gemini' | 'stub';
  geminiApiKey: string | null;
  geminiModel: string;
  /** Effective system prompt per agent — a Settings override, or the built-in default. */
  agentPrompts: Record<ContentAgent, string>;
  heygenApiKey: string | null;
  heygenAvatarId: string | null;
  heygenVoiceId: string | null;
  dimensionW: number;
  dimensionH: number;
}

/** Read all DB settings into a decrypted key→value map. */
export async function loadDbSettings(): Promise<Map<string, string>> {
  const rows = await prisma.appSetting.findMany();
  const map = new Map<string, string>();
  for (const row of rows) {
    if (row.isSecret) {
      const plain = decryptSecret(row.value, row.key);
      if (plain) map.set(row.key, plain);
    } else {
      map.set(row.key, row.value);
    }
  }
  return map;
}

/** DB value if present + non-empty, else env fallback, else null. */
function pick(db: Map<string, string>, key: string, envVal: string | undefined): string | null {
  const v = db.get(key);
  if (v && v.length > 0) return v;
  return envVal && envVal.length > 0 ? envVal : null;
}

export interface PublishConfig {
  provider: 'stub' | 'ayrshare' | 'meta_youtube';
  ayrshareApiKey: string | null;
  metaAccessToken: string | null;
  metaIgUserId: string | null;
  youtubeAccessToken: string | null;
}

/** The effective publishing config the scheduled-post worker runs with (DB over env). */
export async function resolvePublishConfig(): Promise<PublishConfig> {
  const db = await loadDbSettings();
  const p = pick(db, SETTING_KEYS.PUBLISH_PROVIDER, env.PUBLISH_PROVIDER);
  const provider = p === 'ayrshare' || p === 'meta_youtube' ? p : 'stub';
  return {
    provider,
    ayrshareApiKey: pick(db, SETTING_KEYS.AYRSHARE_API_KEY, env.AYRSHARE_API_KEY),
    metaAccessToken: pick(db, SETTING_KEYS.META_ACCESS_TOKEN, env.META_ACCESS_TOKEN),
    metaIgUserId: pick(db, SETTING_KEYS.META_IG_USER_ID, env.META_IG_USER_ID),
    youtubeAccessToken: pick(db, SETTING_KEYS.YOUTUBE_ACCESS_TOKEN, env.YOUTUBE_ACCESS_TOKEN),
  };
}

export interface EditConfig {
  provider: 'stub' | 'cloud' | 'remotion';
  features: EditFeature[];
  shotstackApiKey: string | null;
  remotionRenderUrl: string | null;
  musicUrl: string | null;
  pexelsApiKey: string | null;
}

/** The effective video-editing config the render worker runs with (DB over env). */
export async function resolveEditConfig(): Promise<EditConfig> {
  const db = await loadDbSettings();
  const p = pick(db, SETTING_KEYS.EDIT_PROVIDER, env.EDIT_PROVIDER);
  const provider = p === 'cloud' || p === 'remotion' ? p : 'stub';
  const featuresRaw = pick(db, SETTING_KEYS.EDIT_FEATURES, env.EDIT_FEATURES) ?? '';
  const features = featuresRaw.split(',').map((f) => f.trim()).filter((f): f is EditFeature =>
    (EDIT_FEATURE as readonly string[]).includes(f));
  return {
    provider,
    features,
    shotstackApiKey: pick(db, SETTING_KEYS.SHOTSTACK_API_KEY, env.SHOTSTACK_API_KEY),
    remotionRenderUrl: pick(db, SETTING_KEYS.REMOTION_RENDER_URL, env.REMOTION_RENDER_URL),
    musicUrl: pick(db, SETTING_KEYS.EDIT_MUSIC_URL, env.EDIT_MUSIC_URL),
    pexelsApiKey: pick(db, SETTING_KEYS.PEXELS_API_KEY, env.PEXELS_API_KEY),
  };
}

/** The effective content-agent config the render worker runs with. */
export async function resolveContentConfig(): Promise<ContentConfig> {
  const db = await loadDbSettings();
  const provider = (pick(db, SETTING_KEYS.LLM_PROVIDER, env.LLM_PROVIDER) ?? 'stub') === 'gemini'
    ? 'gemini' : 'stub';
  const agentPrompts = Object.fromEntries(
    CONTENT_AGENT.map((a) => [a, db.get(agentPromptKey(a))?.trim() || DEFAULT_AGENT_SYSTEM[a]]),
  ) as Record<ContentAgent, string>;
  return {
    llmProvider: provider,
    agentPrompts,
    geminiApiKey: pick(db, SETTING_KEYS.GEMINI_API_KEY, env.GEMINI_API_KEY),
    geminiModel: pick(db, SETTING_KEYS.GEMINI_MODEL, env.GEMINI_MODEL) ?? 'gemini-2.5-flash',
    heygenApiKey: pick(db, SETTING_KEYS.HEYGEN_API_KEY, env.HEYGEN_API_KEY),
    heygenAvatarId: pick(db, SETTING_KEYS.HEYGEN_AVATAR_ID, env.HEYGEN_AVATAR_ID),
    heygenVoiceId: pick(db, SETTING_KEYS.HEYGEN_VOICE_ID, env.HEYGEN_VOICE_ID),
    dimensionW: env.HEYGEN_DIMENSION_W,
    dimensionH: env.HEYGEN_DIMENSION_H,
  };
}
