import { z } from 'zod';

/**
 * Environment configuration — validated once at startup.
 * Fail fast: a missing critical secret should crash the process, not surface
 * as a runtime 500 later.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  // Auth
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  PASSWORD_RESET_TTL_MIN: z.coerce.number().default(30),

  // Org config — supplier state drives GST intra/inter determination (§3.4).
  // Pixel Academy's own registered GST state code. REQUIRED for invoicing.
  SUPPLIER_STATE_CODE: z.string().regex(/^[0-9]{2}$/).default('37'), // 37 = Andhra Pradesh

  // CORS
  WEB_ORIGIN: z.string().default('http://localhost:5173'),

  // Object storage (S3-compatible). India region in prod.
  S3_ENDPOINT: z.string().default('http://localhost:9000'),
  S3_REGION: z.string().default('ap-south-1'),
  S3_BUCKET: z.string().default('pixel-academy'),
  S3_ACCESS_KEY: z.string().default('pixel_minio'),
  S3_SECRET_KEY: z.string().default('pixel_minio_dev_pw'),
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),

  // SMTP (chosen email transport — plain SMTP per build decision)
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().default(1025),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default('Pixel Academy <no-reply@pixelacademy.local>'),
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  // AI / embeddings — provider abstraction (OpenAI or Gemini), chosen per-deploy.
  // NOTE: pgvector column is fixed at 1536 dims. OpenAI text-embedding-3-small fits.
  // Gemini text-embedding-004 is 768; if selected, embeddings are zero-padded to 1536
  // by the adapter (lossless for cosine within a single provider). Do NOT mix providers
  // in one deployment without a re-embed.
  EMBEDDING_PROVIDER: z.enum(['openai', 'gemini', 'stub']).default('stub'),
  EMBEDDING_DIM: z.coerce.number().default(1536),
  OPENAI_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  LLM_PROVIDER: z.enum(['anthropic', 'openai', 'gemini', 'stub']).default('stub'),
  ANTHROPIC_API_KEY: z.string().optional(),

  // ── Content agent (AI avatar videos) ──
  // Script writer. Reuses GEMINI_API_KEY above; with GEMINI_API_KEY unset the writer
  // falls back to a deterministic stub script so the whole pipeline is testable dry.
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  // HeyGen avatar-video provider. With HEYGEN_API_KEY unset, the renderer runs in stub
  // mode (no real render) so the queue + review flow can be exercised end-to-end.
  HEYGEN_API_KEY: z.string().optional(),
  HEYGEN_AVATAR_ID: z.string().optional(), // your ready avatar's id (per-job override allowed)
  // How the configured avatar renders: a standard reusable avatar, or an Avatar IV
  // "talking photo" that HeyGen renders via the talking_photo character branch.
  HEYGEN_AVATAR_KIND: z.enum(['avatar', 'talking_photo']).default('avatar'),
  HEYGEN_VOICE_ID: z.string().optional(), // HeyGen voice id (built-in or your cloned voice)
  HEYGEN_DIMENSION_W: z.coerce.number().default(720), // 9:16 short-form default
  HEYGEN_DIMENSION_H: z.coerce.number().default(1280),
  // Per-video speech ceiling for the plan (Team/Business ≈ 30 min). The course curriculum
  // generator targets 90–180s lessons regardless (§ Course Creation, decision 2); this is the
  // hard cap a multi-scene lesson may not exceed.
  HEYGEN_MAX_LESSON_SECONDS: z.coerce.number().default(1800),

  // Publishing (§ Content Phase C). Provider chosen in Settings (DB overrides env). With
  // `stub` (default) posting is logged only, so the schedule flow is testable with no keys.
  PUBLISH_PROVIDER: z.enum(['stub', 'ayrshare', 'meta_youtube']).default('stub'),
  AYRSHARE_API_KEY: z.string().optional(),
  META_ACCESS_TOKEN: z.string().optional(), // long-lived IG/FB Graph token
  META_IG_USER_ID: z.string().optional(), // Instagram Business account id
  YOUTUBE_ACCESS_TOKEN: z.string().optional(), // OAuth access token for YouTube Data API

  // AI video editing (post-render). `stub` = passthrough (no edit), safe default.
  EDIT_PROVIDER: z.enum(['stub', 'cloud', 'remotion', 'captions_ai']).default('stub'),
  EDIT_FEATURES: z.string().default('captions,hook'), // comma list: captions,hook,music,broll
  SHOTSTACK_API_KEY: z.string().optional(),
  REMOTION_RENDER_URL: z.string().optional(),
  EDIT_MUSIC_URL: z.string().optional(),
  PEXELS_API_KEY: z.string().optional(), // stock footage for B-roll
  CAPTIONS_API_KEY: z.string().optional(), // Captions.ai (Mirage) — captions engine + talking-photo
  CAPTIONS_TEMPLATE_ID: z.string().optional(), // Mirage caption template id

  // Edit-Analysis engine (analysis-bundle.v1). `stub` = canned deterministic bundle, no
  // external calls. `local`/`cloud` POST the video to the FastAPI analysis-service.
  EDIT_ANALYSIS_PROVIDER: z.enum(['stub', 'local', 'cloud']).default('stub'),
  ANALYSIS_SERVICE_URL: z.string().optional(), // FastAPI analysis-service base URL
  ANALYSIS_MODEL: z.string().default('claude-sonnet-4-5'), // narrative-synthesis model

  // Spend governor (cost controls). 0 = unlimited (opt-in caps). All also settable in Settings.
  DAILY_SPEND_CAP: z.string().optional(),
  GLOBAL_SPEND_CAP: z.string().optional(),
  SPEND_KILL_SWITCH: z.string().optional(),

  // Encryption key for secret app_settings values (API keys entered via the UI). Any
  // string; a 32-byte AES key is derived from it. If unset, we derive from
  // JWT_REFRESH_SECRET so encryption works out of the box (set this explicitly in prod
  // to decouple key rotation from auth secrets).
  SETTINGS_ENCRYPTION_KEY: z.string().optional(),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('❌ Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';
