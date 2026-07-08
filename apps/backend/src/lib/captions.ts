/**
 * Captions.ai (Mirage) provider (§ Content). Two capabilities we use:
 *  - captionVideo:        add stylized auto-captions to a rendered MP4 (edit-stage engine).
 *  - generateTalkingPhoto: a portrait image + an audio clip → an expressive talking-head MP4.
 *
 * Mirage is submit-then-poll: POST returns a job id, GET /videos/{id} until status COMPLETE,
 * then GET /videos/{id}/content follows a redirect to the final MP4. BEST-EFFORT — the exact
 * shapes are from Mirage's public docs; confirm on a live key. All calls need an x-api-key.
 */

const API_BASE = 'https://api.mirage.app/v1';
const SUBMIT_TIMEOUT_MS = 60_000;
const POLL_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;

type MirageStatus = 'QUEUED' | 'PROCESSING' | 'COMPLETE' | 'FAILED' | 'CANCELLED';

function headers(apiKey: string) {
  return { 'x-api-key': apiKey };
}

/** Poll a Mirage job to completion, then download the final MP4 bytes. */
async function pollAndDownload(videoId: string, apiKey: string): Promise<Buffer> {
  const deadline = Date.now() + 8 * 60_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 6000));
    const res = await fetch(`${API_BASE}/videos/${encodeURIComponent(videoId)}`, {
      headers: headers(apiKey), signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Mirage status failed: ${res.status}`);
    const data = (await res.json().catch(() => ({}))) as { status?: MirageStatus; error?: string | null };
    if (data.status === 'COMPLETE') {
      // The content endpoint 302-redirects to the final asset; fetch follows it by default.
      const dl = await fetch(`${API_BASE}/videos/${encodeURIComponent(videoId)}/content`, {
        headers: headers(apiKey), signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!dl.ok) throw new Error(`Mirage content download failed: ${dl.status}`);
      return Buffer.from(await dl.arrayBuffer());
    }
    if (data.status === 'FAILED' || data.status === 'CANCELLED') {
      throw new Error(`Mirage job ${data.status}: ${data.error ?? 'unknown'}`);
    }
  }
  throw new Error(`Mirage job timed out (videoId=${videoId})`);
}

async function submitJob(path: string, apiKey: string, form: FormData): Promise<string> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST', headers: headers(apiKey), body: form, signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
  });
  const data = (await res.json().catch(() => ({}))) as { id?: string; error?: unknown };
  if (!res.ok || !data.id) {
    throw new Error(`Mirage submit failed (${path}): ${res.status} ${JSON.stringify(data.error ?? data).slice(0, 200)}`);
  }
  return data.id;
}

/**
 * Add captions to a video. Uploads the MP4 bytes with a caption template id, then returns the
 * captioned MP4. Mirage requires 9:16, ≤50 MB, ≤5 min, MP4/MOV.
 */
export async function captionVideo(apiKey: string, videoBuffer: Buffer, templateId: string): Promise<Buffer> {
  const form = new FormData();
  form.append('video', new Blob([new Uint8Array(videoBuffer)], { type: 'video/mp4' }), 'input.mp4');
  form.append('caption_template_id', templateId);
  const id = await submitJob('/videos/captions', apiKey, form);
  return pollAndDownload(id, apiKey);
}

/**
 * Generate a talking-photo video from a portrait image + a speech audio clip. Mirage has no TTS,
 * so the caller supplies both. Returns the generated MP4 bytes.
 */
export async function generateTalkingPhoto(
  apiKey: string,
  image: { buffer: Buffer; mimeType: string },
  audio: { buffer: Buffer; mimeType: string },
): Promise<Buffer> {
  const form = new FormData();
  form.append('image_reference', new Blob([new Uint8Array(image.buffer)], { type: image.mimeType }), 'portrait');
  form.append('audio_reference', new Blob([new Uint8Array(audio.buffer)], { type: audio.mimeType }), 'voice');
  form.append('model', 'mirage-video-1-latest');
  const id = await submitJob('/videos', apiKey, form);
  return pollAndDownload(id, apiKey);
}
