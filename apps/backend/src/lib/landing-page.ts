import { logger } from './logger.js';
import { assertPublicHttpUrl, SsrfError } from './ssrf.js';

/**
 * Landing-page reader (§ Content campaigns). Fetches a URL and reduces it to plain text so
 * the script writer can derive a topic + CTA from it. Deliberately dumb + dependency-free:
 * strip scripts/styles/tags, collapse whitespace, cap length. Timed out so a slow page can't
 * block the worker.
 *
 * The URL is user-supplied, so every hop is SSRF-checked (see lib/ssrf): we follow redirects
 * manually and re-validate each target rather than letting fetch chase a 302 into an internal host.
 */
const FETCH_TIMEOUT_MS = 15_000;
const MAX_CHARS = 8_000;
const MAX_REDIRECTS = 5;

/** Fetch a public URL, validating the initial URL and each redirect target against the SSRF guard. */
async function ssrfSafeFetch(url: string): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHttpUrl(current);
    const res = await fetch(current, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'user-agent': 'PixelAcademyContentBot/1.0 (+https://pixelacademy)' },
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res; // redirect with no target — let the status check below handle it
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new Error('Landing-page fetch failed: too many redirects');
}

export async function fetchPageText(url: string): Promise<string> {
  let res: Response;
  try {
    res = await ssrfSafeFetch(url);
  } catch (err) {
    if (err instanceof SsrfError) throw new Error(`Landing-page URL is not allowed: ${err.message}`);
    throw err;
  }
  if (!res.ok) throw new Error(`Landing-page fetch failed: ${res.status}`);
  const ctype = res.headers.get('content-type') ?? '';
  if (!ctype.includes('text/html') && !ctype.includes('text/plain')) {
    throw new Error(`Landing page is not HTML (content-type: ${ctype || 'unknown'})`);
  }
  const html = await res.text();
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  logger.info({ url, chars: text.length }, '[content] fetched landing page');
  return text.slice(0, MAX_CHARS);
}
