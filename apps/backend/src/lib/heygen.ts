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

/** Resolved HeyGen config for one render. */
export interface HeygenConfig {
  apiKey: string;
  dimensionW: number;
  dimensionH: number;
}

export interface SubmitVideoInput {
  script: string;
  avatarId: string;
  voiceId?: string;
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
  const voice = input.voiceId
    ? { type: 'text' as const, input_text: input.script, voice_id: input.voiceId }
    : { type: 'text' as const, input_text: input.script };
  const body = {
    video_inputs: [
      {
        character: { type: 'avatar', avatar_id: input.avatarId, avatar_style: 'normal' },
        voice,
      },
    ],
    dimension: { width: cfg.dimensionW, height: cfg.dimensionH },
  };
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

/** Download the finished MP4 into a Buffer for upload to object storage. */
export async function downloadVideo(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HeyGen video download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
