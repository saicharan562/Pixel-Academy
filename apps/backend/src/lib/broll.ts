/**
 * B-roll auto-match (§ Content editing) — the Pictory move. Given a script, pick a few salient
 * keywords and fetch one matching vertical stock clip each from Pexels, so the edit stage can cut
 * away from the talking head to relevant footage while the avatar narrates.
 *
 * Best-effort: no key or no match → returns []. The editor then simply skips the B-roll track.
 */

export interface BrollClip {
  keyword: string;
  src: string; // direct MP4 URL to a portrait stock clip
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'you', 'your', 'with', 'that', 'this', 'have', 'from', 'they', 'will', 'what',
  'when', 'where', 'which', 'their', 'about', 'into', 'more', 'than', 'then', 'them', 'these', 'those',
  'here', 'there', 'just', 'like', 'only', 'over', 'also', 'been', 'because', 'while', 'every', 'each',
  'get', 'got', 'can', 'are', 'was', 'were', 'not', 'but', 'all', 'one', 'out', 'how', 'why', 'who',
  'its', 'our', 'has', 'had', 'his', 'her', 'she', 'him', 'don', 'let', 'now', 'new', 'way', 'want',
]);

/** Pull up to `n` distinct, meaningful keywords from a script (longest, non-stopword, deduped). */
export function keywordsFromScript(script: string, n = 4): string[] {
  const counts = new Map<string, number>();
  for (const raw of script.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    if (STOPWORDS.has(raw)) continue;
    counts.set(raw, (counts.get(raw) ?? 0) + 1);
  }
  // Prefer words that recur, then longer words — they tend to be the concrete nouns worth showing.
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, n)
    .map(([w]) => w);
}

/** Search Pexels for one portrait MP4 matching `keyword`. Returns null on miss/error. */
async function findClip(keyword: string, apiKey: string): Promise<BrollClip | null> {
  let res: Response;
  try {
    res = await fetch(
      `https://api.pexels.com/videos/search?query=${encodeURIComponent(keyword)}&orientation=portrait&per_page=3&size=medium`,
      { headers: { Authorization: apiKey }, signal: AbortSignal.timeout(15_000) },
    );
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as {
    videos?: { video_files?: { link?: string; file_type?: string; width?: number; height?: number; quality?: string }[] }[];
  };
  for (const video of data.videos ?? []) {
    // Prefer a portrait mp4 at a reasonable (sd/hd) quality — avoid huge 4k source files.
    const files = (video.video_files ?? []).filter((f) => f.file_type === 'video/mp4' && f.link);
    const portrait = files.find((f) => (f.height ?? 0) >= (f.width ?? 0) && (f.quality === 'sd' || f.quality === 'hd'))
      ?? files.find((f) => (f.height ?? 0) >= (f.width ?? 0))
      ?? files[0];
    if (portrait?.link) return { keyword, src: portrait.link };
  }
  return null;
}

/**
 * Fetch a handful of B-roll clips matched to the script. Runs the keyword searches in parallel and
 * keeps only the hits. Capped at `max` so we don't overload the edit timeline.
 */
export async function fetchBroll(script: string, apiKey: string | null, max = 4): Promise<BrollClip[]> {
  if (!apiKey) return [];
  const keywords = keywordsFromScript(script, max);
  if (keywords.length === 0) return [];
  const results = await Promise.all(keywords.map((k) => findClip(k, apiKey)));
  return results.filter((c): c is BrollClip => c !== null);
}
