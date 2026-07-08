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
  HEYGEN_AVATAR_KIND: 'HEYGEN_AVATAR_KIND',
  HEYGEN_VOICE_ID: 'HEYGEN_VOICE_ID',
  HEYGEN_MAX_LESSON_SECONDS: 'HEYGEN_MAX_LESSON_SECONDS',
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
  CAPTIONS_API_KEY: 'CAPTIONS_API_KEY',
  CAPTIONS_TEMPLATE_ID: 'CAPTIONS_TEMPLATE_ID',
  // Edit-Analysis engine
  EDIT_ANALYSIS_PROVIDER: 'EDIT_ANALYSIS_PROVIDER',
  ANALYSIS_SERVICE_URL: 'ANALYSIS_SERVICE_URL',
  ANALYSIS_MODEL: 'ANALYSIS_MODEL',
  ANTHROPIC_API_KEY: 'ANTHROPIC_API_KEY',
  // Spend controls (cost governor)
  DAILY_SPEND_CAP: 'DAILY_SPEND_CAP',
  GLOBAL_SPEND_CAP: 'GLOBAL_SPEND_CAP',
  SPEND_KILL_SWITCH: 'SPEND_KILL_SWITCH',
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
  SETTING_KEYS.CAPTIONS_API_KEY,
  SETTING_KEYS.ANTHROPIC_API_KEY,
]);

export interface ContentConfig {
  llmProvider: 'gemini' | 'stub';
  geminiApiKey: string | null;
  geminiModel: string;
  /** Effective system prompt per agent — a Settings override, or the built-in default. */
  agentPrompts: Record<ContentAgent, string>;
  heygenApiKey: string | null;
  heygenAvatarId: string | null;
  /** How the configured avatar renders — drives the HeyGen character branch. */
  heygenAvatarKind: 'avatar' | 'talking_photo';
  heygenVoiceId: string | null;
  dimensionW: number;
  dimensionH: number;
  /** Hard per-lesson speech ceiling (seconds) for the plan — see § Course Creation. */
  maxLessonSeconds: number;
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
  provider: 'stub' | 'cloud' | 'remotion' | 'captions_ai';
  features: EditFeature[];
  shotstackApiKey: string | null;
  remotionRenderUrl: string | null;
  musicUrl: string | null;
  pexelsApiKey: string | null;
  captionsApiKey: string | null;
  captionsTemplateId: string | null;
}

/** The effective video-editing config the render worker runs with (DB over env). */
export async function resolveEditConfig(): Promise<EditConfig> {
  const db = await loadDbSettings();
  const p = pick(db, SETTING_KEYS.EDIT_PROVIDER, env.EDIT_PROVIDER);
  const provider = p === 'cloud' || p === 'remotion' || p === 'captions_ai' ? p : 'stub';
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
    captionsApiKey: pick(db, SETTING_KEYS.CAPTIONS_API_KEY, env.CAPTIONS_API_KEY),
    captionsTemplateId: pick(db, SETTING_KEYS.CAPTIONS_TEMPLATE_ID, env.CAPTIONS_TEMPLATE_ID),
  };
}

export interface SpendConfig {
  /** Per-user credit cap per day (0 = unlimited). */
  dailyCap: number;
  /** Global credit cap per day across all users (0 = unlimited). */
  globalCap: number;
  /** When true, all paid content actions are blocked. */
  killSwitch: boolean;
}

/** The effective spend-governor config (DB over env). Defaults are permissive (opt-in caps). */
export async function resolveSpendConfig(): Promise<SpendConfig> {
  const db = await loadDbSettings();
  const num = (k: string, envVal: string | undefined) => {
    const v = pick(db, k, envVal);
    const n = v ? Number(v) : 0;
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return {
    dailyCap: num(SETTING_KEYS.DAILY_SPEND_CAP, env.DAILY_SPEND_CAP),
    globalCap: num(SETTING_KEYS.GLOBAL_SPEND_CAP, env.GLOBAL_SPEND_CAP),
    killSwitch: (pick(db, SETTING_KEYS.SPEND_KILL_SWITCH, env.SPEND_KILL_SWITCH) ?? 'false') === 'true',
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
    heygenAvatarKind:
      pick(db, SETTING_KEYS.HEYGEN_AVATAR_KIND, env.HEYGEN_AVATAR_KIND) === 'talking_photo'
        ? 'talking_photo'
        : 'avatar',
    heygenVoiceId: pick(db, SETTING_KEYS.HEYGEN_VOICE_ID, env.HEYGEN_VOICE_ID),
    dimensionW: env.HEYGEN_DIMENSION_W,
    dimensionH: env.HEYGEN_DIMENSION_H,
    maxLessonSeconds: (() => {
      const v = pick(db, SETTING_KEYS.HEYGEN_MAX_LESSON_SECONDS, String(env.HEYGEN_MAX_LESSON_SECONDS));
      const n = v ? Number(v) : env.HEYGEN_MAX_LESSON_SECONDS;
      return Number.isFinite(n) && n > 0 ? n : env.HEYGEN_MAX_LESSON_SECONDS;
    })(),
  };
}

export interface AnalysisConfig {
  provider: 'stub' | 'local' | 'cloud';
  serviceUrl: string | null;
  model: string;
  anthropicApiKey: string | null;
}

/** The effective edit-analysis config (DB over env). `stub` needs no credentials. */
export async function resolveAnalysisConfig(): Promise<AnalysisConfig> {
  const db = await loadDbSettings();
  const p = pick(db, SETTING_KEYS.EDIT_ANALYSIS_PROVIDER, env.EDIT_ANALYSIS_PROVIDER);
  const provider = p === 'local' || p === 'cloud' ? p : 'stub';
  return {
    provider,
    serviceUrl: pick(db, SETTING_KEYS.ANALYSIS_SERVICE_URL, env.ANALYSIS_SERVICE_URL),
    model: pick(db, SETTING_KEYS.ANALYSIS_MODEL, env.ANALYSIS_MODEL) ?? 'claude-sonnet-4-5',
    anthropicApiKey: pick(db, SETTING_KEYS.ANTHROPIC_API_KEY, env.ANTHROPIC_API_KEY),
  };
}
