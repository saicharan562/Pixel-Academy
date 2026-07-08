import type { EditFeature } from '@pixel/shared';
import { logger } from './logger.js';
import { captionVideo } from './captions.js';

/**
 * AI video-editor seam (§ Content editing). Runs AFTER HeyGen render, BEFORE review: turns the
 * raw talking-head into a polished short — auto-captions, a hook title card, background music,
 * and (experimentally) B-roll. Provider-agnostic + stub-first, like the publisher.
 *
 * Providers:
 *  - stub     → passthrough (no edit). Default; safe with no keys.
 *  - cloud    → Shotstack Edit API (JSON → rendered MP4).
 *  - remotion → a self-hosted Remotion render service (you host the compositions).
 *
 * The worker passes the raw MP4 as a presigned URL; the editor returns the edited MP4 bytes.
 */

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

export interface EditInput {
  videoUrl: string; // presigned URL to the raw HeyGen MP4
  hookText: string; // first line of the script → title card
  script: string;
  brollClips?: { src: string }[]; // stock cutaways matched to the script (Pexels), overlaid in windows
  logoUrl?: string | null; // brand logo (from the campaign's Brand Kit) → corner watermark
}

export interface EditResult {
  provider: string;
  videoBuffer: Buffer;
}

/** Editing runs only when a real provider is chosen AND at least one feature is on. */
export function editingEnabled(cfg: EditConfig): boolean {
  return cfg.provider !== 'stub' && cfg.features.length > 0;
}

export async function editVideo(input: EditInput, cfg: EditConfig): Promise<EditResult> {
  if (cfg.provider === 'cloud') return editCloud(input, cfg);
  if (cfg.provider === 'remotion') return editRemotion(input, cfg);
  if (cfg.provider === 'captions_ai') return editCaptionsAi(input, cfg);
  throw new Error('editVideo called with stub provider'); // guarded by editingEnabled
}

// ───────────────────────── Captions.ai (Mirage) ─────────────────────────
// Best fit for captions specifically: Mirage transcribes + burns animated, template-styled
// subtitles. It doesn't do hooks/B-roll/music, so those features are ignored on this engine.
async function editCaptionsAi(input: EditInput, cfg: EditConfig): Promise<EditResult> {
  if (!cfg.captionsApiKey) throw new Error('Captions.ai selected but the API key is missing (add it in Settings)');
  if (!cfg.captionsTemplateId) throw new Error('Captions.ai needs a caption template id (set it in Settings)');
  const raw = await download(input.videoUrl);
  const captioned = await captionVideo(cfg.captionsApiKey, raw, cfg.captionsTemplateId);
  logger.info('[edit] Captions.ai caption render complete');
  return { provider: 'captions_ai', videoBuffer: captioned };
}

async function download(url: string, timeoutMs = 120_000): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`edited video download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// ───────────────────────── Cloud: Shotstack ─────────────────────────
const SHOTSTACK = 'https://api.shotstack.io/edit/v1';

async function editCloud(input: EditInput, cfg: EditConfig): Promise<EditResult> {
  if (!cfg.shotstackApiKey) throw new Error('Cloud editor selected but Shotstack API key is missing (add it in Settings)');
  const has = (f: EditFeature) => cfg.features.includes(f);

  // Tracks render bottom-first: the base avatar video sits at the BOTTOM of the array, and each
  // track we unshift stacks visually on top of it (B-roll cutaways → logo → hook → captions).
  const tracks: unknown[] = [
    { clips: [{ asset: { type: 'video', src: input.videoUrl }, start: 0, length: 'auto' }] },
  ];

  // B-roll cutaways: overlay each stock clip full-frame for a short window, spaced through the
  // video, so it cuts away from the talking head to relevant footage (Pictory-style). Kept above
  // the avatar but below captions/logo so text stays legible.
  const broll = input.brollClips ?? [];
  if (has('broll') && broll.length > 0) {
    const WINDOW = 2.5; // seconds each cutaway is shown
    const GAP = 3.5; // avatar-only gap between cutaways
    const clips = broll.map((c, i) => ({
      asset: { type: 'video', src: c.src, volume: 0 },
      start: 2 + i * (WINDOW + GAP), // leave the first 2s on the presenter (the hook)
      length: WINDOW,
      fit: 'cover',
      transition: { in: 'fade', out: 'fade' },
    }));
    tracks.unshift({ clips });
  }

  // Brand logo watermark, top-right, for the whole video.
  if (input.logoUrl) {
    tracks.unshift({
      clips: [{
        asset: { type: 'image', src: input.logoUrl },
        start: 0, length: 'auto', position: 'topRight', offset: { x: -0.04, y: -0.04 }, scale: 0.12, opacity: 0.9,
      }],
    });
  }

  // Hook title card over the first 3s.
  if (has('hook') && input.hookText) {
    tracks.unshift({
      clips: [{
        asset: { type: 'title', text: input.hookText.slice(0, 90), style: 'blockbuster', size: 'medium' },
        start: 0, length: 3, transition: { in: 'fade', out: 'fade' },
      }],
    });
  }
  // Auto-captions (Shotstack transcribes the source audio). On top so text is never occluded.
  if (has('captions')) {
    tracks.unshift({ clips: [{ asset: { type: 'caption', src: input.videoUrl }, start: 0, length: 'auto' }] });
  }

  const timeline: Record<string, unknown> = { tracks };
  if (has('music') && cfg.musicUrl) {
    timeline.soundtrack = { src: cfg.musicUrl, effect: 'fadeOut', volume: 0.15 };
  }

  const submit = await fetch(`${SHOTSTACK}/render`, {
    method: 'POST',
    headers: { 'x-api-key': cfg.shotstackApiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ timeline, output: { format: 'mp4', size: { width: 720, height: 1280 } } }),
    signal: AbortSignal.timeout(30_000),
  });
  const submitData = (await submit.json().catch(() => ({}))) as { success?: boolean; response?: { id?: string }; message?: string };
  const renderId = submitData.response?.id;
  if (!submit.ok || !renderId) {
    throw new Error(`Shotstack submit failed: ${submit.status} ${submitData.message ?? ''}`.slice(0, 300));
  }

  // Poll until the render is done.
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 6000));
    const st = await fetch(`${SHOTSTACK}/render/${renderId}`, {
      headers: { 'x-api-key': cfg.shotstackApiKey },
      signal: AbortSignal.timeout(20_000),
    });
    const stData = (await st.json().catch(() => ({}))) as { response?: { status?: string; url?: string; error?: string } };
    const status = stData.response?.status;
    if (status === 'done' && stData.response?.url) {
      logger.info({ renderId }, '[edit] Shotstack render complete');
      return { provider: 'cloud', videoBuffer: await download(stData.response.url) };
    }
    if (status === 'failed') throw new Error(`Shotstack render failed: ${stData.response?.error ?? 'unknown'}`);
  }
  throw new Error('Shotstack render timed out');
}

// ───────────────────────── Remotion (self-hosted render service) ─────────────────────────
async function editRemotion(input: EditInput, cfg: EditConfig): Promise<EditResult> {
  if (!cfg.remotionRenderUrl) throw new Error('Remotion editor selected but no render-service URL is set (add it in Settings)');
  // Delegate to a Remotion render service that hosts the caption/hook/music compositions.
  // It receives the inputs + feature flags and returns the rendered MP4 (or a URL to it).
  const res = await fetch(cfg.remotionRenderUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      videoUrl: input.videoUrl,
      hookText: input.hookText,
      script: input.script,
      features: cfg.features,
      musicUrl: cfg.musicUrl,
      brollClips: input.brollClips ?? [],
      logoUrl: input.logoUrl ?? null,
    }),
    signal: AbortSignal.timeout(8 * 60_000),
  });
  if (!res.ok) throw new Error(`Remotion render failed: ${res.status}`);
  const ctype = res.headers.get('content-type') ?? '';
  if (ctype.includes('application/json')) {
    const data = (await res.json()) as { url?: string };
    if (!data.url) throw new Error('Remotion render returned no video URL');
    return { provider: 'remotion', videoBuffer: await download(data.url) };
  }
  // Service streamed the MP4 back directly.
  return { provider: 'remotion', videoBuffer: Buffer.from(await res.arrayBuffer()) };
}
