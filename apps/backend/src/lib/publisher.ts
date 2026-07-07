import type { ContentPlatform } from '@pixel/shared';
import type { PublishConfig } from './app-settings.js';
import { logger } from './logger.js';

/**
 * Social publisher (§ Content Phase C). Provider-agnostic seam, same philosophy as the rest
 * of the content stack: the scheduled-post worker calls `publish()`, and the active provider
 * (chosen in Settings) does the work. `stub` logs only so scheduling is testable with no keys.
 *
 * Providers:
 *  - stub          → logs, returns a fake id (default; no credentials)
 *  - ayrshare      → one API for IG + YouTube (POST /api/post)
 *  - meta_youtube  → direct Meta Graph (Instagram) + YouTube Data API
 *
 * `videoUrl` must be a publicly reachable MP4 (we pass a presigned object-storage URL).
 */

export interface PublishInput {
  platform: ContentPlatform;
  caption: string;
  videoUrl: string;
}

export interface PublishResult {
  provider: string;
  externalId: string | null;
  externalUrl: string | null;
}

const TIMEOUT = 60_000;

export async function publish(input: PublishInput, cfg: PublishConfig): Promise<PublishResult> {
  switch (cfg.provider) {
    case 'ayrshare':
      return publishAyrshare(input, cfg);
    case 'meta_youtube':
      return input.platform === 'instagram' ? publishInstagram(input, cfg) : publishYouTube(input, cfg);
    default:
      return publishStub(input);
  }
}

/** Assert a credential is present, with a clear error naming what to add in Settings. */
function need(value: string | null, what: string): string {
  if (!value) throw new Error(`Publishing is not configured: ${what} is missing (add it in Settings)`);
  return value;
}

async function publishStub(input: PublishInput): Promise<PublishResult> {
  logger.info({ platform: input.platform, caption: input.caption.slice(0, 60) }, '[publish:stub] would post');
  return { provider: 'stub', externalId: `stub-${Date.now()}`, externalUrl: null };
}

// ───────────────────────── Ayrshare ─────────────────────────
async function publishAyrshare(input: PublishInput, cfg: PublishConfig): Promise<PublishResult> {
  const key = need(cfg.ayrshareApiKey, 'Ayrshare API key');
  const res = await fetch('https://api.ayrshare.com/api/post', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      post: input.caption,
      platforms: [input.platform], // ayrshare uses 'instagram' | 'youtube'
      mediaUrls: [input.videoUrl],
      isVideo: true,
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = (await res.json().catch(() => ({}))) as {
    status?: string; id?: string; postIds?: { platform: string; postUrl?: string; id?: string }[]; errors?: unknown;
  };
  if (!res.ok || data.status === 'error') {
    throw new Error(`Ayrshare post failed: ${res.status} ${JSON.stringify(data.errors ?? data).slice(0, 300)}`);
  }
  const first = data.postIds?.[0];
  return { provider: 'ayrshare', externalId: first?.id ?? data.id ?? null, externalUrl: first?.postUrl ?? null };
}

// ───────────────────────── Instagram (Meta Graph) ─────────────────────────
const GRAPH = 'https://graph.facebook.com/v20.0';

async function publishInstagram(input: PublishInput, cfg: PublishConfig): Promise<PublishResult> {
  const token = need(cfg.metaAccessToken, 'Meta access token');
  const igUser = need(cfg.metaIgUserId, 'Instagram Business account id');
  // Send the token in the Authorization header, never the query string — query strings leak
  // into proxy/access logs. The Graph API accepts a bearer token for all of these calls.
  const auth = { Authorization: `Bearer ${token}` };

  // 1) Create a REELS media container from the video URL.
  const createUrl =
    `${GRAPH}/${igUser}/media?media_type=REELS` +
    `&video_url=${encodeURIComponent(input.videoUrl)}` +
    `&caption=${encodeURIComponent(input.caption)}`;
  const createRes = await fetch(createUrl, { method: 'POST', headers: auth, signal: AbortSignal.timeout(TIMEOUT) });
  const created = (await createRes.json().catch(() => ({}))) as { id?: string; error?: unknown };
  if (!createRes.ok || !created.id) {
    throw new Error(`Instagram container failed: ${createRes.status} ${JSON.stringify(created.error ?? created).slice(0, 300)}`);
  }
  const containerId = created.id;

  // 2) Poll until the container finishes processing (IG transcodes async).
  const deadline = Date.now() + 5 * 60_000;
  let finished = false;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const st = await fetch(`${GRAPH}/${containerId}?fields=status_code`, {
      headers: auth,
      signal: AbortSignal.timeout(20_000),
    });
    const stData = (await st.json().catch(() => ({}))) as { status_code?: string };
    if (stData.status_code === 'FINISHED') { finished = true; break; }
    if (stData.status_code === 'ERROR') throw new Error('Instagram media processing failed');
  }
  // Don't publish an unfinished container — a timeout must fail loudly, not silently post.
  if (!finished) throw new Error('Instagram media processing timed out');

  // 3) Publish the container.
  const pubUrl = `${GRAPH}/${igUser}/media_publish?creation_id=${containerId}`;
  const pubRes = await fetch(pubUrl, { method: 'POST', headers: auth, signal: AbortSignal.timeout(TIMEOUT) });
  const pub = (await pubRes.json().catch(() => ({}))) as { id?: string; error?: unknown };
  if (!pubRes.ok || !pub.id) {
    throw new Error(`Instagram publish failed: ${pubRes.status} ${JSON.stringify(pub.error ?? pub).slice(0, 300)}`);
  }

  // Fetch the real permalink (the media id is not a usable reel URL on its own).
  let permalink: string | null = null;
  try {
    const linkRes = await fetch(`${GRAPH}/${pub.id}?fields=permalink`, {
      headers: auth,
      signal: AbortSignal.timeout(20_000),
    });
    const linkData = (await linkRes.json().catch(() => ({}))) as { permalink?: string };
    permalink = linkData.permalink ?? null;
  } catch {
    /* non-fatal — the post is live even if we couldn't resolve its URL */
  }
  return { provider: 'meta_youtube', externalId: pub.id, externalUrl: permalink };
}

// ───────────────────────── YouTube (Data API) ─────────────────────────
async function publishYouTube(input: PublishInput, cfg: PublishConfig): Promise<PublishResult> {
  const token = need(cfg.youtubeAccessToken, 'YouTube access token');

  // Fetch the video bytes to upload (multipart).
  const videoRes = await fetch(input.videoUrl, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!videoRes.ok) throw new Error(`Could not fetch video for YouTube upload: ${videoRes.status}`);
  const videoBytes = Buffer.from(await videoRes.arrayBuffer());

  const title = input.caption.split('\n')[0].slice(0, 95) || 'New video';
  const metadata = { snippet: { title, description: input.caption }, status: { privacyStatus: 'public' } };

  const boundary = `pixelacademy${Date.now()}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`),
    videoBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const res = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=multipart&part=snippet,status',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
      signal: AbortSignal.timeout(5 * 60_000),
    },
  );
  const data = (await res.json().catch(() => ({}))) as { id?: string; error?: unknown };
  if (!res.ok || !data.id) {
    throw new Error(`YouTube upload failed: ${res.status} ${JSON.stringify(data.error ?? data).slice(0, 300)}`);
  }
  return { provider: 'meta_youtube', externalId: data.id, externalUrl: `https://youtube.com/watch?v=${data.id}` };
}
