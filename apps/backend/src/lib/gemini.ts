import type { ContentAgent } from '@pixel/shared';
import { logger } from './logger.js';

/** Resolved script-writer config (from app settings, DB-over-env). */
export interface ScriptConfig {
  provider: 'gemini' | 'stub';
  apiKey: string | null;
  model: string;
}

/**
 * Script writer for the content agent (§ Content). Provider-agnostic seam, same philosophy
 * as lib/whatsapp.ts: with no GEMINI_API_KEY the `stub` writer returns a deterministic
 * short-form script so the whole pipeline (queue → render → review) is testable dry.
 * The real writer calls Gemini's generateContent REST endpoint (uses GEMINI_API_KEY).
 *
 * Output is tuned for a 9:16 short (Reel / YouTube Short): a hook, a short body, and a CTA
 * — Pixel Academy's webinar-funnel voice. Kept ~110 words so a HeyGen render lands near
 * 45–60s.
 */

export interface ScriptRequest {
  topic: string;
  /** Which content agent (mode) is writing — shapes structure, tone, and length. */
  agent: ContentAgent;
  /** Effective system prompt for the agent (a Settings override, or the built-in default). */
  system?: string;
  /** The desired call-to-action (e.g. "join the free webinar", "book a call"). */
  cta?: string;
  /** Free-form guidance: tone, target audience, brand notes. */
  brief?: string;
}

export interface ScriptResult {
  /** The spoken script fed to HeyGen. */
  script: string;
  /** A social caption (with hashtags) for the post. */
  caption: string;
  model: string;
}

/**
 * Default per-agent system prompts. Each agent is a "mode" of the studio. These are DEFAULTS —
 * they can be overridden per-agent from Settings (stored in app_settings, resolved into the
 * ScriptConfig). Audience/tone are intentionally NOT hardcoded here; they come from the brief.
 */
export const DEFAULT_AGENT_SYSTEM: Record<ContentAgent, string> = {
  social_reel: [
    'You write short-form social video scripts (Reels / Shorts).',
    'HOOK: open with a 3-8 word pattern-interrupt that stops the scroll — a bold claim, a sharp question, or a surprising fact. No throat-clearing, no "In this video".',
    'BODY: 3-4 short, concrete value lines. Specific and skimmable — no filler or vague motivation.',
    'CTA: end with ONE clear call-to-action.',
    'LENGTH: hard limit 80 spoken words. Do not exceed.',
    'Write ONLY words to be spoken aloud — no scene directions, emojis, hashtags, or markdown.',
    'Use the audience and tone from the brief; if none is given, keep it warm, direct, and high-energy.',
  ].join(' '),
  ad_video: [
    'You write direct-response video AD scripts that convert cold viewers into signups/buyers.',
    'HOOK: 3-8 word pattern-interrupt that names the viewer\'s pain or desire. No throat-clearing.',
    'BODY: agitate the problem in one line, then present the offer as the solution with 1-2 concrete, specific benefits.',
    'CTA: one strong, specific call-to-action with a reason to act now.',
    'LENGTH: hard limit 70 spoken words. Do not exceed.',
    'Write ONLY words to be spoken aloud — no scene directions, emojis, hashtags, or markdown.',
    'Use the audience and tone from the brief; if none is given, be confident, persuasive, and benefit-led (never sleazy).',
  ].join(' '),
};

/** Hook styles cycled across a batch so every script opens differently. */
const HOOK_STYLES = [
  'a provocative question', 'a bold contrarian claim', 'a surprising stat or fact',
  'a "you\'re doing it wrong" callout', 'a short 1-line story or scenario', 'a myth to bust',
  'a direct challenge to the viewer', 'a before-vs-after contrast', 'an urgent warning',
  'a relatable pain point',
];

/** The effective system prompt for a request — a per-agent override if present, else the default. */
function systemFor(req: ScriptRequest): string {
  return req.system?.trim() || DEFAULT_AGENT_SYSTEM[req.agent] || DEFAULT_AGENT_SYSTEM.social_reel;
}

function briefLines(req: ScriptRequest): string[] {
  return [
    `TOPIC: ${req.topic}`,
    req.cta ? `CALL-TO-ACTION: ${req.cta}` : '',
    req.brief ? `EXTRA GUIDANCE: ${req.brief}` : '',
  ].filter(Boolean);
}

function buildPrompt(req: ScriptRequest): string {
  return [
    systemFor(req),
    '',
    ...briefLines(req),
    '',
    'Return a strict JSON object with exactly these keys and nothing else:',
    '{"script": "<the spoken script>", "caption": "<a punchy social caption with 3-5 relevant hashtags>"}',
  ].join('\n');
}

/** Deterministic fallback so the pipeline runs with no API key — varies by agent. */
function stubScript(req: ScriptRequest): ScriptResult {
  const cta = req.cta || (req.agent === 'ad_video' ? 'Book your free strategy call now' : 'Join our free webinar — link\'s here');
  if (req.agent === 'ad_video') {
    return {
      script:
        `Struggling with ${req.topic}? You're not alone — and it's costing you. ` +
        `Most people waste months guessing. There's a faster way. ` +
        `Our program gives you the exact system, step by step, so you see results without the guesswork. ` +
        `${cta} — spots are limited.`,
      caption: `Stop struggling with ${req.topic}. The proven system is here 👉 ${cta}. #ad #coaching #results`,
      model: 'stub',
    };
  }
  return {
    script:
      `Here's what nobody tells you about ${req.topic}. ` +
      `Most people overthink it and never start. But the ones who win keep it simple and stay consistent. ` +
      `That's exactly what we break down, step by step. ${cta}. See you inside.`,
    caption: `${req.topic} — the simple way nobody talks about. 👇 #reels #contentcreator #digitalmarketing #india`,
    model: 'stub',
  };
}

/** Pull the first JSON object out of a model response that may be fenced or chatty. */
function parseScriptJson(text: string, fallback: ScriptRequest, model: string): ScriptResult {
  const match = text.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const obj = JSON.parse(match[0]) as { script?: string; caption?: string };
      if (obj.script && obj.script.trim()) {
        return {
          script: obj.script.trim(),
          caption: (obj.caption ?? '').trim() || stubScript(fallback).caption,
          model,
        };
      }
    } catch {
      /* fall through to treating the whole text as the script */
    }
  }
  // Model returned prose, not JSON — use it as the script, synth a caption.
  const script = text.trim();
  return script
    ? { script, caption: stubScript(fallback).caption, model }
    : stubScript(fallback);
}

/** Low-level Gemini call. Key goes in the x-goog-api-key HEADER, never the URL/query. */
async function geminiGenerate(prompt: string, cfg: ScriptConfig, maxOutputTokens: number): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey as string },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.9, maxOutputTokens, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(30_000), // don't let a hung LLM call block the worker
  });
  if (!res.ok) {
    // Surface Gemini's own message (e.g. "API key not valid") cleanly for the UI.
    const body = await res.json().catch(() => null) as { error?: { message?: string } } | null;
    const msg = body?.error?.message ?? `HTTP ${res.status}`;
    throw new Error(`Gemini: ${msg}`);
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
}

/**
 * Generate a short-form script + caption. When the provider is Gemini, a failure PROPAGATES
 * (the job fails with a clear error) instead of silently degrading to a template — templates
 * only appear when Stub is explicitly selected (or no key is set).
 */
export async function generateScript(req: ScriptRequest, cfg: ScriptConfig): Promise<ScriptResult> {
  if (cfg.provider === 'gemini' && cfg.apiKey) {
    const text = await geminiGenerate(buildPrompt(req), cfg, 800);
    return parseScriptJson(text, req, cfg.model);
  }
  logger.info('[content] script writer running in stub mode (set LLM_PROVIDER=gemini + GEMINI_API_KEY in Settings)');
  return stubScript(req);
}

/**
 * Generate ONLY a caption — used when a human supplied the script (so we must not rewrite it)
 * but the job still needs a social caption. Falls back to the topic-based stub caption.
 */
export async function generateCaption(req: ScriptRequest, script: string, cfg: ScriptConfig): Promise<string> {
  if (cfg.provider === 'gemini' && cfg.apiKey) {
    try {
      const prompt = [
        'Write a punchy Instagram/YouTube caption for this short-form video script.',
        'Include 3-5 relevant hashtags. Return strict JSON: {"caption": "<text>"}. No other keys.',
        '',
        `TOPIC: ${req.topic}`,
        `SCRIPT: ${script}`,
      ].join('\n');
      const text = await geminiGenerate(prompt, cfg, 300);
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        const obj = JSON.parse(match[0]) as { caption?: string };
        if (obj.caption?.trim()) return obj.caption.trim();
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, '[content] Gemini caption failed; using stub');
    }
  }
  return stubScript(req).caption;
}

/** N distinct stub variations, so a no-key campaign still yields a pickable batch (agent-aware). */
function stubBatch(req: ScriptRequest, n: number): ScriptResult[] {
  const isAd = req.agent === 'ad_video';
  const reelAngles = [
    'the mistake everyone makes with', 'the fastest way to win at', 'what nobody tells you about',
    'the simple system for', 'why most people fail at', 'the 3-step playbook for',
    'the truth about', 'how the pros approach', 'the shortcut to', 'stop overthinking',
  ];
  const adAngles = [
    'Still struggling with', 'Tired of guessing at', 'What if you could finally fix',
    'Stop wasting money on', 'The proven system for', 'Ready to get real results with',
    'Most people fail at', 'Here\'s how winners handle', 'The fast track to', 'Done trying to figure out',
  ];
  const angles = isAd ? adAngles : reelAngles;
  const cta = req.cta || (isAd ? 'Book your free strategy call now' : 'Join our free webinar — link\'s right here');
  return Array.from({ length: n }, (_, i) => {
    const angle = angles[i % angles.length];
    if (isAd) {
      return {
        script:
          `${angle} ${req.topic}? It's costing you more than you think. ` +
          `Most people waste months guessing — there's a faster way. ` +
          `Our program hands you the exact system so you see results without the guesswork. ${cta} — limited spots.`,
        caption: `${angle} ${req.topic}? 👉 ${cta}. #ad #coaching #results`,
        model: 'stub',
      };
    }
    return {
      script:
        `Here's ${angle} ${req.topic}. Most people overthink it and stall. ` +
        `The winners keep it simple and stay consistent. That's exactly what we break down, step by step. ` +
        `${cta}. See you inside.`,
      caption: `${req.topic} — ${angle}. 👇 #reels #contentcreator #digitalmarketing #india`,
      model: 'stub',
    };
  });
}

/**
 * Generate N script variations for a campaign. With Gemini selected, an API failure or an
 * unusable response PROPAGATES so the campaign fails with a clear reason (e.g. "Gemini: API
 * key not valid") instead of silently returning look-alike templates. Templates are used only
 * when Stub is explicitly selected (or no key is set).
 */
export async function generateScriptBatch(req: ScriptRequest, n: number, cfg: ScriptConfig): Promise<ScriptResult[]> {
  if (cfg.provider !== 'gemini' || !cfg.apiKey) return stubBatch(req, n);

  // Assign each script a different hook style so the batch genuinely diverges.
  const assignments = Array.from({ length: n }, (_, i) => `#${i + 1}: open with ${HOOK_STYLES[i % HOOK_STYLES.length]}`).join('; ');
  const prompt = [
    systemFor(req),
    '',
    ...briefLines(req),
    '',
    `Write ${n} DISTINCT scripts on this topic. Each MUST use a genuinely different hook AND a different body — never reuse phrasing across them.`,
    `Assign hook styles exactly as: ${assignments}.`,
    'Every script must obey the LENGTH limit above.',
    'Return a strict JSON array of exactly ' + n + ' objects and nothing else:',
    '[{"script": "<spoken script>", "caption": "<caption with 3-5 hashtags>"}, ...]',
  ].join('\n');
  const text = await geminiGenerate(prompt, cfg, 4000);
  const match = text.match(/\[[\s\S]*\]/);
  if (match) {
    const arr = JSON.parse(match[0]) as { script?: string; caption?: string }[];
    const results = arr
      .filter((o) => o.script?.trim())
      .map((o) => ({ script: o.script!.trim(), caption: (o.caption ?? '').trim(), model: cfg.model }));
    if (results.length) return results.slice(0, n);
  }
  throw new Error('Gemini returned no usable scripts');
}

/**
 * Derive a {topic, cta} brief from landing-page text so a campaign can be created from a URL.
 * Stub fallback: use the first sentence as the topic.
 */
export async function deriveBriefFromPage(
  pageText: string,
  cfg: ScriptConfig,
): Promise<{ topic: string; cta: string }> {
  if (cfg.provider === 'gemini' && cfg.apiKey) {
    try {
      const prompt = [
        'From this landing-page text, extract the core offer and its call-to-action for a short-form video campaign.',
        'Return strict JSON: {"topic": "<one-line topic/offer>", "cta": "<the primary call-to-action>"}. No other keys.',
        '',
        `PAGE TEXT: ${pageText.slice(0, 6000)}`,
      ].join('\n');
      const text = await geminiGenerate(prompt, cfg, 300);
      const match = text.match(/\{[\s\S]*\}/);
      if (match) {
        const obj = JSON.parse(match[0]) as { topic?: string; cta?: string };
        if (obj.topic?.trim()) return { topic: obj.topic.trim(), cta: (obj.cta ?? '').trim() };
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, '[content] Gemini brief extraction failed; using stub');
    }
  }
  const firstSentence = pageText.split(/[.!?]/)[0]?.trim().slice(0, 200) || 'Our offer';
  return { topic: firstSentence, cta: 'Learn more' };
}
