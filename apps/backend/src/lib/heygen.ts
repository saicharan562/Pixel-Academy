import { logger } from './logger.js';

/**
 * HeyGen avatar-video provider (§ Content). Turns a script + a ready avatar/voice into an
 * MP4 of the presenter speaking. HeyGen renders asynchronously, so this is a two-step API:
 * submit → poll until `completed`, then download the returned URL.
 *
 * Config (apiKey, avatar/voice ids, dimensions) is passed in explicitly — it's resolved by
 * lib/app-settings from DB-over-env, so keys set in the Settings UI take effect with no
 * redeploy. With no apiKey the worker skips the real render (stub), so the queue + review
 * flow still runs.
 *
 * API refs: POST /v2/video/generate, GET /v1/video_status.get.
 */

const API_BASE = 'https://api.heygen.com';

// Per-request network timeouts. Without these, a hung connection to HeyGen would block a
// BullMQ worker slot forever (Node fetch has no default timeout).
const SUBMIT_TIMEOUT_MS = 30_000;
const STATUS_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
// Catalog list endpoints (/v2/avatars, /v2/voices) return large payloads and are genuinely slow
// (HeyGen returns the full public catalog — ~500KB, observed ~65s), so they need a generous
// ceiling or the avatar picker times out. Results are cached server-side (see getHeygenAssets).
const LIST_TIMEOUT_MS = 90_000;

/** Resolved HeyGen config for one render. */
export interface HeygenConfig {
  apiKey: string;
  dimensionW: number;
  dimensionH: number;
}

export interface SubmitVideoInput {
  /** The spoken text for a single-scene render (back-compat). Ignored when `scenes` is given. */
  script: string;
  avatarId: string;
  voiceId?: string;
  /** Standard reusable avatar, or an Avatar IV "talking photo" (rendered per-render). */
  avatarKind?: 'avatar' | 'talking_photo';
  /**
   * Push HeyGen toward more lifelike motion: expressive talking style + super-resolution on
   * photo/Avatar-IV renders (the ones that otherwise look stiff), and a slightly slower,
   * more natural voice pace. Defaults on; set false for a flat/neutral read. See realism notes.
   */
  expressive?: boolean;
  /**
   * Multi-scene render (§ Course Creation): one spoken segment per scene. HeyGen accepts an
   * array of video_inputs and stitches them server-side into one MP4, which is how a long lesson
   * gets past the ~1,500-char single-scene speech cap up to the plan's per-video ceiling. When
   * omitted, the render is single-scene from `script` — byte-for-byte the previous behaviour.
   */
  scenes?: string[];
}

/** One video_inputs entry: the shared avatar character + a per-scene voice track. */
type HeygenSceneInput = { character: Record<string, unknown>; voice: Record<string, unknown> };

/** HeyGen /v2/video/generate request body. Exported shape so the builder can be unit-tested. */
export interface HeygenGenerateBody {
  video_inputs: HeygenSceneInput[];
  dimension: { width: number; height: number };
}

/**
 * Build the /v2/video/generate request body. Pure (no network) so the scene fan-out + character
 * branch are unit-testable. One video_inputs entry per scene; a single scene === one entry ===
 * the historical single-scene body. The avatar character is identical across scenes (same
 * presenter); only the spoken text varies per scene.
 */
export function buildGenerateBody(input: SubmitVideoInput, cfg: HeygenConfig): HeygenGenerateBody {
  const expressive = input.expressive ?? true;
  const scenes = input.scenes && input.scenes.length > 0 ? input.scenes : [input.script];

  // Avatar IV / photo avatars render through the talking_photo character branch; standard
  // reusable avatars use the avatar branch. Picking the wrong one makes HeyGen reject the id.
  // Photo/Avatar-IV renders are the stiff ones — give them expressive motion + super-resolution
  // so gestures and detail read as human. HeyGen ignores unknown fields, so this is safe.
  const character: Record<string, unknown> =
    input.avatarKind === 'talking_photo'
      ? {
          type: 'talking_photo',
          talking_photo_id: input.avatarId,
          ...(expressive ? { talking_style: 'expressive', super_resolution: true } : {}),
        }
      : { type: 'avatar', avatar_id: input.avatarId, avatar_style: 'normal' };

  // Voice pacing: a hair below 1.0 reads more naturally than HeyGen's slightly rushed default.
  // (`speed` is honoured by HeyGen's text-driven voices; ignored where unsupported.)
  const voiceForScene = (text: string): Record<string, unknown> => {
    const base = { type: 'text' as const, input_text: text, ...(expressive ? { speed: 0.95 } : {}) };
    return input.voiceId ? { ...base, voice_id: input.voiceId } : base;
  };

  return {
    video_inputs: scenes.map((text) => ({ character, voice: voiceForScene(text) })),
    dimension: { width: cfg.dimensionW, height: cfg.dimensionH },
  };
}

export type HeygenStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface HeygenStatusResult {
  status: HeygenStatus;
  videoUrl: string | null;
  error: string | null;
}

function headers(cfg: HeygenConfig) {
  return { 'X-Api-Key': cfg.apiKey, 'Content-Type': 'application/json' };
}

/** Kick off a render. Returns HeyGen's video_id used to poll status. */
export async function submitAvatarVideo(input: SubmitVideoInput, cfg: HeygenConfig): Promise<string> {
  const body = buildGenerateBody(input, cfg);
  const res = await fetch(`${API_BASE}/v2/video/generate`, {
    method: 'POST',
    headers: headers(cfg),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    data?: { video_id?: string };
  };
  if (!res.ok || data.error || !data.data?.video_id) {
    throw new Error(`HeyGen generate failed: ${res.status} ${JSON.stringify(data.error ?? data).slice(0, 300)}`);
  }
  return data.data.video_id;
}

/** Poll one render's status. */
export async function getVideoStatus(videoId: string, cfg: HeygenConfig): Promise<HeygenStatusResult> {
  const res = await fetch(`${API_BASE}/v1/video_status.get?video_id=${encodeURIComponent(videoId)}`, {
    headers: headers(cfg),
    signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as {
    data?: { status?: string; video_url?: string | null; error?: unknown };
  };
  if (!res.ok) {
    throw new Error(`HeyGen status failed: ${res.status}`);
  }
  const status = (data.data?.status ?? 'processing') as HeygenStatus;
  return {
    status,
    videoUrl: data.data?.video_url ?? null,
    error: data.data?.error ? JSON.stringify(data.data.error).slice(0, 500) : null,
  };
}

/**
 * Poll an already-submitted render until it finishes (or times out). Split from submit so a
 * job retry can RESUME polling an existing videoId instead of paying for a fresh render.
 * HeyGen shorts typically finish in 1-3 min; we poll every `intervalMs` up to `maxWaitMs`.
 */
export async function pollAvatarVideo(
  videoId: string,
  cfg: HeygenConfig,
  opts: { intervalMs?: number; maxWaitMs?: number } = {},
): Promise<{ videoUrl: string }> {
  const intervalMs = opts.intervalMs ?? 10_000;
  const maxWaitMs = opts.maxWaitMs ?? 10 * 60_000; // 10 min ceiling

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const s = await getVideoStatus(videoId, cfg);
    if (s.status === 'completed' && s.videoUrl) return { videoUrl: s.videoUrl };
    if (s.status === 'failed') throw new Error(`HeyGen render failed: ${s.error ?? 'unknown'}`);
  }
  throw new Error(`HeyGen render timed out after ${maxWaitMs}ms (videoId=${videoId})`);
}

// ───────────────────────── Asset listing (for the Settings picker) ─────────────────────────
export interface HeygenAvatarOption {
  id: string;
  name: string;
  preview: string | null;
  kind: 'avatar' | 'talking_photo';
}
export interface HeygenVoiceOption {
  id: string;
  name: string;
  language: string | null;
  gender: string | null;
}

async function heygenGet(path: string, apiKey: string, attempt = 1): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
  } catch (err) {
    // Retry once on a genuine network blip, but NOT on a timeout — the call already waited the
    // full ceiling, so retrying would just double the wait.
    if ((err as Error).name !== 'TimeoutError' && attempt < 2) return heygenGet(path, apiKey, attempt + 1);
    logger.warn({ path, err: (err as Error).name + ': ' + (err as Error).message }, '[heygen] list fetch errored');
    throw new Error(`HeyGen ${path} request failed: ${(err as Error).name}`);
  }
  const raw = await res.text();
  let data: { error?: unknown } = {};
  try { data = JSON.parse(raw); } catch { /* non-json */ }
  if (!res.ok || data.error) {
    logger.warn({ path, status: res.status, body: raw.slice(0, 200) }, '[heygen] list returned error');
    throw new Error(`HeyGen ${path} failed: ${res.status}`);
  }
  return data;
}

/** List the account's avatars + talking photos, normalised for the picker. */
export async function listAvatars(apiKey: string): Promise<HeygenAvatarOption[]> {
  const data = (await heygenGet('/v2/avatars', apiKey)) as {
    data?: {
      avatars?: { avatar_id: string; avatar_name?: string; preview_image_url?: string }[];
      talking_photos?: { talking_photo_id: string; talking_photo_name?: string; preview_image_url?: string }[];
    };
  };
  const avatars = (data.data?.avatars ?? []).map((a) => ({
    id: a.avatar_id, name: a.avatar_name || a.avatar_id, preview: a.preview_image_url ?? null, kind: 'avatar' as const,
  }));
  const photos = (data.data?.talking_photos ?? []).map((p) => ({
    id: p.talking_photo_id, name: p.talking_photo_name || 'Talking photo', preview: p.preview_image_url ?? null, kind: 'talking_photo' as const,
  }));
  return [...avatars, ...photos];
}

/** List the account's voices, normalised for the picker. */
export async function listVoices(apiKey: string): Promise<HeygenVoiceOption[]> {
  const data = (await heygenGet('/v2/voices', apiKey)) as {
    data?: { voices?: { voice_id: string; name?: string; language?: string; gender?: string }[] };
  };
  return (data.data?.voices ?? []).map((v) => ({
    id: v.voice_id, name: v.name || v.voice_id, language: v.language ?? null, gender: v.gender ?? null,
  }));
}

/** How a new HeyGen avatar is created — three real HeyGen product paths, different media + endpoints. */
export type AvatarCreateMethod = 'photo_avatar' | 'avatar_iv' | 'avatar_v';

/** Result of a create call: an id plus whether it renders as a standard avatar or a talking photo. */
export interface CreatedAvatar {
  id: string;
  kind: 'avatar' | 'talking_photo';
}

/**
 * Per-method create endpoint. BEST-EFFORT: HeyGen migrated to a v3 API in 2026 and the exact
 * request/response schemas vary by plan and version — confirm against current docs when wiring a
 * live key. The three methods (verified at the product level, see the create-avatar research):
 *
 *  • photo_avatar (Photo Avatar) — image → a reusable avatar_id. NOTE: the real flow is multi-step
 *    (create group → add looks → train → poll until ready). This single call is step 1; a live
 *    integration must add the train/poll loop. Renders through the normal avatar path.
 *  • avatar_iv (Avatar IV) — one photo → a talking_photo_id used PER-RENDER (no persistent avatar).
 *    Photorealistic tier. Needs a talking_photo character branch in submitAvatarVideo to render.
 *  • avatar_v (Avatar V) — a ~15s VIDEO recording → a reusable digital-twin avatar_id (v3/avatars).
 *    Highest realism; renders through the normal avatar path (optionally with engine.type avatar_v).
 */
const CREATE_ENDPOINT: Record<AvatarCreateMethod, { path: string; kind: CreatedAvatar['kind'] }> = {
  photo_avatar: { path: '/v2/photo_avatar/avatar_group/create', kind: 'avatar' },
  avatar_iv: { path: '/v1/talking_photo', kind: 'talking_photo' },
  avatar_v: { path: '/v3/avatars', kind: 'avatar' },
};

/**
 * Create a HeyGen avatar from an uploaded media URL (image for photo_avatar/avatar_iv, a short
 * video for avatar_v). Returns the new id + how it renders. Best-effort per CREATE_ENDPOINT above.
 */
export async function createAvatar(
  apiKey: string,
  method: AvatarCreateMethod,
  mediaUrl: string,
  name: string,
): Promise<CreatedAvatar> {
  const { path, kind } = CREATE_ENDPOINT[method];
  // avatar_v sends a video; the photo methods send an image. HeyGen keys the field accordingly.
  const body = method === 'avatar_v' ? { name, video_url: mediaUrl } : { name, image_url: mediaUrl };
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    data?: { id?: string; avatar_id?: string; group_id?: string; talking_photo_id?: string };
  };
  const id =
    data.data?.talking_photo_id ?? data.data?.avatar_id ?? data.data?.id ?? data.data?.group_id;
  if (!res.ok || data.error || !id) {
    throw new Error(`HeyGen create avatar (${method}) failed: ${res.status} ${JSON.stringify(data.error ?? data).slice(0, 200)}`);
  }
  return { id, kind };
}

/**
 * Training state of a just-created avatar (Avatar V digital twin / Photo Avatar). A video-trained
 * twin isn't usable the instant createAvatar returns — HeyGen trains it asynchronously (minutes).
 * Normalised so the UI can poll: 'training' → keep waiting, 'ready' → usable, 'failed' → surface.
 */
export type AvatarTrainingStatus = 'pending' | 'training' | 'ready' | 'failed' | 'unknown';

/**
 * Poll one avatar's training status. BEST-EFFORT: HeyGen's per-avatar status shape varies by plan
 * and API version — we read the common `status`/`train_status` fields and normalise. 'unknown' (e.g.
 * the endpoint 404s on this plan) is treated by callers as "assume usable" so the flow never wedges.
 */
export async function getAvatarStatus(apiKey: string, avatarId: string): Promise<AvatarTrainingStatus> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/v3/avatars/${encodeURIComponent(avatarId)}`, {
      headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
    });
  } catch {
    return 'unknown';
  }
  if (!res.ok) return 'unknown';
  const data = (await res.json().catch(() => ({}))) as { data?: { status?: string; train_status?: string } };
  const raw = (data.data?.status ?? data.data?.train_status ?? '').toLowerCase();
  if (!raw) return 'unknown';
  if (['ready', 'completed', 'success', 'active', 'trained'].includes(raw)) return 'ready';
  if (['failed', 'error'].includes(raw)) return 'failed';
  if (['pending', 'queued', 'created'].includes(raw)) return 'pending';
  if (raw.includes('train') || raw === 'processing' || raw === 'in_progress') return 'training';
  return 'unknown';
}

/**
 * Clone a voice from a short audio sample → a reusable HeyGen voice_id, so delivery matches the
 * speaker (pair with an Avatar V twin for a full "sounds + looks like me" render). BEST-EFFORT:
 * HeyGen's instant-voice-clone endpoint/response shape varies by plan and API version — confirm
 * against current docs when wiring a live key. Renders through the normal text voice branch.
 */
export async function createVoiceClone(apiKey: string, audioUrl: string, name: string): Promise<string> {
  const res = await fetch(`${API_BASE}/v2/voices/clone`, {
    method: 'POST',
    headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, audio_url: audioUrl }),
    signal: AbortSignal.timeout(60_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    data?: { voice_id?: string; id?: string };
  };
  const id = data.data?.voice_id ?? data.data?.id;
  if (!res.ok || data.error || !id) {
    throw new Error(`HeyGen voice clone failed: ${res.status} ${JSON.stringify(data.error ?? data).slice(0, 200)}`);
  }
  return id;
}

/**
 * Video translation (dubbing) — submit a finished video URL + target language, get a translation
 * job id to poll. BEST-EFFORT: HeyGen's video-translate endpoint/shape varies by plan and API
 * version; confirm against current docs on a live key. Renders a new dubbed MP4.
 */
export async function submitVideoTranslation(apiKey: string, videoUrl: string, language: string, title: string): Promise<string> {
  const res = await fetch(`${API_BASE}/v2/video_translate`, {
    method: 'POST',
    headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ video_url: videoUrl, output_language: language, title }),
    signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    data?: { video_translate_id?: string; id?: string };
  };
  const id = data.data?.video_translate_id ?? data.data?.id;
  if (!res.ok || data.error || !id) {
    throw new Error(`HeyGen video translate failed: ${res.status} ${JSON.stringify(data.error ?? data).slice(0, 200)}`);
  }
  return id;
}

/** Poll a translation job. Returns the dubbed video URL once ready. */
export async function getTranslationStatus(apiKey: string, translateId: string): Promise<HeygenStatusResult> {
  const res = await fetch(`${API_BASE}/v2/video_translate/${encodeURIComponent(translateId)}`, {
    headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as {
    data?: { status?: string; url?: string | null; video_url?: string | null; message?: string };
  };
  if (!res.ok) throw new Error(`HeyGen translate status failed: ${res.status}`);
  const raw = (data.data?.status ?? 'processing').toLowerCase();
  const status: HeygenStatus =
    raw === 'success' || raw === 'completed' ? 'completed' : raw === 'failed' ? 'failed' : raw === 'pending' ? 'pending' : 'processing';
  return {
    status,
    videoUrl: data.data?.url ?? data.data?.video_url ?? null,
    error: status === 'failed' ? data.data?.message ?? 'translation failed' : null,
  };
}

/** Download the finished MP4 into a Buffer for upload to object storage. */
export async function downloadVideo(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HeyGen video download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
