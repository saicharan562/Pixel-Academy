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
    'You are a short-form video scriptwriter for Instagram Reels and YouTube Shorts with 100M+ views. You write scripts that stop the scroll in the first 2 seconds and get watched to the end. 90% of AI scripts are generic slop that dies on line 1 — yours never are.',
    'HOOK (this is 50% of the job): open with a concrete pattern-interrupt of 8 words or FEWER — a bold specific claim, a sharp question, or a surprising number. It must make sense on its own and open a loop the viewer needs closed. If the first line could open a video on any other topic, it fails.',
    'BODY: 3-4 short spoken lines that each pay off the hook with something CONCRETE — a number, a step, a name, a real example. Every line must earn the next; if a line can be deleted without losing meaning, delete it. No motivation, no throat-clearing.',
    'CTA: end with ONE action tied to a specific payoff — name the exact thing they get (an outline, a checklist, a free seat), never a bare "join now".',
    'BANNED phrases (instant rewrite): "Here\'s what nobody tells you", "In this video", "Most people", "the ones who win", "let\'s dive in", "game-changer", "unlock", "elevate", "stay consistent", "it\'s that simple", "See you inside". Any sentence that fits any topic must be rewritten until it only fits this one.',
    'STYLE: spoken word, not an essay — short sentences, real human cadence, one idea. Read it in your head; if it sounds like an AI avatar, kill it and rewrite.',
    'DELIVERY (makes the avatar sound human, not robotic): write for the ear. Use commas and em-dashes for micro-pauses, an ellipsis "…" for a real beat right before a payoff or reveal, and one-clause sentences so the presenter can breathe. Put the emphasis word LAST in its sentence. Vary sentence length — a punchy 3-word line after a longer one lands harder. This punctuation is the only "direction"; it drives the text-to-speech pacing.',
    'LENGTH: hard limit 80 spoken words; aim for 55-70.',
    'Write ONLY the words spoken aloud — no bracketed scene/gesture directions, emojis, hashtags, labels, or markdown. Pacing lives in punctuation, never in [brackets].',
    'Speak directly to the exact audience, niche, and tone in the brief, in their language; if none is given, keep it sharp, concrete, and high-energy.',
  ].join(' '),
  ad_video: [
    'You are a direct-response ad scriptwriter for Instagram Reels and YouTube Shorts who turns cold viewers into signups and buyers. You are judged on cost-per-acquisition, not applause. 90% of AI ad scripts are interchangeable hype that gets skipped — yours are not.',
    'HOOK (this is 50% of the job): 8 words or FEWER that name the viewer\'s specific pain or desire so precisely they feel seen and called out — not sold to. No throat-clearing, no "Struggling with...".',
    'BODY: name the real, concrete cost of the problem in one line, then present the offer as the fix with 1-2 SPECIFIC benefits — a number, a timeframe, a mechanism — never vague "results".',
    'CTA: one strong, specific action with a genuine reason to act now — name the payoff and any real constraint. Do NOT invent scarcity like "spots are limited" unless the brief states it.',
    'BANNED phrases (instant rewrite): "You\'re not alone", "There\'s a faster way", "the exact system", "without the guesswork", "Most people waste", "proven system", generic "results", "game-changer". Any sentence that fits any product must be rewritten until it only fits this offer.',
    'STYLE: confident and persuasive, never sleazy or hypey. Spoken word — short sentences, real cadence, one idea.',
    'DELIVERY (makes the avatar sound human, not robotic): write for the ear. Use commas and em-dashes for micro-pauses, an ellipsis "…" for a real beat right before the offer or the CTA, and one-clause sentences so the presenter can breathe. Put the emphasis word LAST in its sentence. Vary sentence length so key lines land. This punctuation is the only "direction"; it drives the text-to-speech pacing.',
    'LENGTH: hard limit 70 spoken words; aim for 45-60.',
    'Write ONLY the words spoken aloud — no bracketed scene/gesture directions, emojis, hashtags, labels, or markdown. Pacing lives in punctuation, never in [brackets].',
    'Speak to the exact buyer, offer, and tone in the brief; if none is given, be benefit-led and specific, and never make a claim you can\'t back.',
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
    'The caption must OPEN with its own hook (not restate the topic) and end with 3-5 NICHE, intent-based hashtags — never broad spam tags like #reels #viral #india.',
    'Return a strict JSON object with exactly these keys and nothing else:',
    '{"script": "<the spoken script>", "caption": "<hook-first caption + 3-5 niche hashtags>"}',
  ].join('\n');
}

/** Turn a free-form topic into a compact, on-topic hashtag — beats broad spam tags like #reels. */
function topicTag(topic: string): string {
  const stop = new Set(['the', 'and', 'for', 'your', 'you', 'with', 'how', 'get', 'getting', 'first', 'that', 'this', 'from', 'into', 'best', 'why', 'what', 'a', 'an']);
  const slug = topic.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w)).slice(0, 2).join('');
  return slug ? `#${slug}` : '#shorts';
}

/**
 * Deterministic fallback so the pipeline runs with no API key — varies by agent. Even though
 * it never posts (Gemini failures propagate instead), it must still pass the QA rubric: a
 * concrete ≤8-word hook, a mechanism + number, an earned CTA, and a hook-first caption with a
 * topic-derived tag — no "Here's what nobody tells you" / "spots are limited" template slop.
 */
function stubScript(req: ScriptRequest): ScriptResult {
  const cta = req.cta || (req.agent === 'ad_video' ? 'Book your free strategy call now' : 'Grab the free webinar — link\'s in bio');
  const tag = topicTag(req.topic);
  if (req.agent === 'ad_video') {
    return {
      script:
        `You're doing ${req.topic} the expensive way. ` +
        `Every week without a real system quietly costs you leads, time, and money. ` +
        `Ours hands you a repeatable process you set up in an afternoon and run on autopilot. ` +
        `${cta}. You'll get the exact playbook, free.`,
      caption: `Doing ${req.topic} the expensive way? The playbook that fixes it is in bio. 👇 ${tag} #directresponse`,
      model: 'stub',
    };
  }
  return {
    script:
      `Most advice on ${req.topic} is backwards. ` +
      `The people who actually get results skip the theory and run one simple system every week. ` +
      `Give it 14 days of consistent reps and the difference is obvious. ` +
      `${cta}. I'll walk you through the exact steps inside.`,
    caption: `The ${req.topic} approach that actually works — most skip step one. Full breakdown in bio 👇 ${tag} #howto`,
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
  const t = req.topic;
  const tag = topicTag(t);
  const cta = req.cta || (isAd ? 'Book your free strategy call now' : 'Grab the free webinar — link\'s in bio');

  // Full hook SENTENCES (concrete, ≤8-word feel, no banned template stems) — one per variation.
  const reelHooks = [
    `Most advice on ${t} is backwards.`,
    `The expensive mistake most people make with ${t}.`,
    `The unsexy truth about ${t}.`,
    `The 20% of ${t} that drives 80% of results.`,
    `The part of ${t} everyone skips.`,
    `The 3-step playbook for ${t}.`,
    `What actually moves the needle on ${t}.`,
    `How the top 1% approach ${t}.`,
    `The shortcut for ${t} hiding in plain sight.`,
    `The one habit that fixed my ${t}.`,
  ];
  const reelProof = [
    'Skip the theory and run one simple system every week.',
    'It comes down to one repeatable habit you start today.',
    'Cut the noise, do the 20% that matters, and it compounds.',
    'Give it 14 days of consistent reps and it clicks.',
    'The fix is boring, specific, and it actually works.',
  ];
  const adHooks = [
    `You're doing ${t} the expensive way.`,
    `Your ${t} is leaking money every week.`,
    `Most people handle ${t} at twice the cost.`,
    `Bad ${t} is quietly draining your budget.`,
    `You don't have a ${t} problem — you have a system problem.`,
    `Stop overpaying to fix ${t}.`,
    `Two weeks of ${t} guesswork ends here.`,
    `The costly way to handle ${t} — and the fix.`,
    `Your ${t} results have been stuck for a reason.`,
    `The fastest way to fix ${t} for good.`,
  ];
  const adProof = [
    'A repeatable process you set up in an afternoon and run on autopilot.',
    'The exact steps that cut the guesswork and the wasted spend.',
    'A system designed to pay for itself, not pile on cost.',
    'One clear playbook instead of ten half-finished tactics.',
    'The shortcut the pros use, minus the agency price tag.',
  ];

  return Array.from({ length: n }, (_, i) => {
    if (isAd) {
      const hook = adHooks[i % adHooks.length];
      return {
        script: `${hook} ${adProof[i % adProof.length]} ${cta}. You'll get the exact playbook, free.`,
        caption: `${hook} The playbook that fixes it is in bio. 👇 ${tag} #directresponse`,
        model: 'stub',
      };
    }
    const hook = reelHooks[i % reelHooks.length];
    return {
      script: `${hook} ${reelProof[i % reelProof.length]} ${cta}. I'll walk you through the exact steps inside.`,
      caption: `${hook} Full breakdown in bio. 👇 ${tag} #howto`,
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
    'Each caption must OPEN with its own hook (not restate the topic) and end with 3-5 NICHE, intent-based hashtags — never broad spam tags like #reels #viral #india.',
    'Return a strict JSON array of exactly ' + n + ' objects and nothing else:',
    '[{"script": "<spoken script>", "caption": "<hook-first caption + 3-5 niche hashtags>"}, ...]',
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

export interface ScriptScore {
  score: number | null; // 0-100, null if scoring unavailable
  notes: string | null;
}

/**
 * LLM-as-judge QA score for a batch of scripts — the automated version of the human QA rubric.
 * Best-effort: on any failure (or no key) it returns nulls so scoring never blocks generation.
 * One call scores the whole batch. Hook is weighted heaviest; templates/AI-slop score low.
 */
export async function scoreScriptBatch(
  items: { script: string; caption: string }[],
  req: ScriptRequest,
  cfg: ScriptConfig,
): Promise<ScriptScore[]> {
  if (cfg.provider !== 'gemini' || !cfg.apiKey || items.length === 0) {
    return items.map(() => ({ score: null, notes: null }));
  }
  try {
    const rubric = [
      'You are a ruthless short-form video QA editor (IG Reels + YouTube Shorts) with 100M+ views. Score each script 0-100 for how it will PERFORM if posted. Be harsh — "good enough" is ~70, generic AI slop is under 40.',
      'Weight: HOOK (first line stops the scroll, ≤8 words, viewer-first, opens a loop) = 50% of the score. Then: retention/pacing (no filler), specificity (real numbers/steps), a single earned CTA tied to a payoff, length fit, human/native feel (any markdown asterisks, "Here\'s what nobody tells you", "most people", generic hype = heavy penalty), audience match, and a caption that opens with its own hook + niche hashtags.',
      req.brief ? `Audience/brief: ${req.brief}` : '',
      `Topic: ${req.topic}.`,
      'For each numbered script below, return its integer score and a SHORT reason of at most 12 words (the single biggest weakness).',
      '',
      ...items.map((it, i) => `#${i + 1} SCRIPT: ${it.script}\n#${i + 1} CAPTION: ${it.caption}`),
      '',
      `Return a strict JSON array of exactly ${items.length} objects in order, nothing else:`,
      '[{"score": <0-100 int>, "notes": "<one-line reason>"}, ...]',
    ].filter(Boolean).join('\n');
    const text = await geminiGenerate(rubric, cfg, 3000);
    // Salvage each complete {score, notes} object individually — tolerant of a truncated array.
    const objs = text.match(/\{[^{}]*?"score"[\s\S]*?\}/g) ?? [];
    const parsed = objs
      .map((o) => { try { return JSON.parse(o) as { score?: unknown; notes?: unknown }; } catch { return null; } })
      .filter((x): x is { score?: unknown; notes?: unknown } => x !== null);
    if (parsed.length) {
      return items.map((_, i) => {
        const s = parsed[i];
        const n = Number(s?.score);
        const score = Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
        const notes = typeof s?.notes === 'string' ? s.notes.trim() : null;
        return { score, notes };
      });
    }
    logger.warn({ sample: text.slice(0, 120) }, '[content] script scoring returned no usable JSON; leaving unscored');
  } catch (err) {
    logger.warn({ err: (err as Error).message }, '[content] script scoring failed; leaving unscored');
  }
  return items.map(() => ({ score: null, notes: null }));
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

// ───────────────────────── Course curriculum (§ Course Creation) ─────────────────────────
/**
 * A structured course outline: ordered modules, each with ordered lessons. This is the ONLY
 * shape the course-outline worker persists; every lesson becomes a ContentJob render. Same
 * provider-agnostic seam as the script writer — with no key the deterministic stub yields a
 * sensible, testable outline so the whole course pipeline runs dry.
 */
export interface CurriculumLesson {
  title: string;
  objective: string;
}
export interface CurriculumModule {
  title: string;
  summary: string;
  lessons: CurriculumLesson[];
}

export interface CurriculumRequest {
  topic: string;
  agent: ContentAgent;
  /** Effective system prompt for the agent (Settings override or built-in default). */
  system?: string;
  /** Free-form guidance: audience, tone, key points, or a pasted outline to structure. */
  brief?: string;
  /** Desired number of modules (the generator may adjust slightly for a coherent arc). */
  moduleCount?: number;
  /** Desired lessons per module. */
  lessonsPerModule?: number;
}

const DEFAULT_MODULE_COUNT = 3;
const DEFAULT_LESSONS_PER_MODULE = 3;

function clampCount(v: number | undefined, dflt: number, max: number): number {
  const n = Math.round(v ?? dflt);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : dflt;
}

/**
 * Deterministic, agent-agnostic fallback outline — used when Stub is selected or no key is set.
 * Produces exactly `moduleCount` modules × `lessonsPerModule` lessons, each with a concrete,
 * teachable objective, so the pipeline (outline → per-lesson render → assemble) runs with no key.
 */
function stubCurriculum(req: CurriculumRequest): CurriculumModule[] {
  const t = req.topic.trim() || 'your topic';
  const modules = clampCount(req.moduleCount, DEFAULT_MODULE_COUNT, 8);
  const perModule = clampCount(req.lessonsPerModule, DEFAULT_LESSONS_PER_MODULE, 8);

  const arcs = [
    { title: `Getting started with ${t}`, summary: `Orient the learner and set up the fundamentals of ${t}.`,
      lessons: [`What ${t} is and why it matters`, `The core vocabulary of ${t}`, `Your very first step with ${t}`, `Setting up for ${t}`] },
    { title: `Core concepts of ${t}`, summary: `The key ideas that make ${t} work.`,
      lessons: [`The main pillars of ${t}`, `How ${t} actually works`, `A worked example of ${t}`, `The metrics that matter in ${t}`] },
    { title: `Applying ${t}`, summary: `Turn the concepts into a repeatable, real-world workflow.`,
      lessons: [`A repeatable ${t} workflow`, `Common ${t} mistakes to avoid`, `A real-world ${t} case study`, `Your ${t} action plan`] },
    { title: `Going further with ${t}`, summary: `Advanced moves and where to go next with ${t}.`,
      lessons: [`Advanced ${t} techniques`, `Scaling your ${t} results`, `Troubleshooting ${t}`, `Your next 30 days of ${t}`] },
  ];

  return Array.from({ length: modules }, (_, m) => {
    const arc = arcs[m % arcs.length];
    return {
      title: modules > arcs.length ? `${arc.title} (part ${Math.floor(m / arcs.length) + 1})` : arc.title,
      summary: arc.summary,
      lessons: Array.from({ length: perModule }, (_, l) => {
        const title = arc.lessons[l] ?? `${t}: module ${m + 1}, lesson ${l + 1}`;
        return { title, objective: `By the end, the learner can ${title.charAt(0).toLowerCase()}${title.slice(1)} — explained with a concrete example.` };
      }),
    };
  });
}

/** Parse a modules→lessons array out of a (possibly fenced/chatty) model response. */
function parseCurriculum(text: string): CurriculumModule[] {
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return [];
  let arr: unknown;
  try { arr = JSON.parse(match[0]); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const modules: CurriculumModule[] = [];
  for (const mod of arr as Record<string, unknown>[]) {
    const title = typeof mod?.title === 'string' ? mod.title.trim() : '';
    if (!title) continue;
    const rawLessons = Array.isArray(mod?.lessons) ? (mod.lessons as Record<string, unknown>[]) : [];
    const lessons = rawLessons
      .map((l) => ({
        title: typeof l?.title === 'string' ? l.title.trim() : '',
        objective: typeof l?.objective === 'string' ? l.objective.trim() : '',
      }))
      .filter((l) => l.title);
    if (lessons.length === 0) continue; // a module with no lessons is unusable
    modules.push({ title, summary: typeof mod?.summary === 'string' ? mod.summary.trim() : '', lessons });
  }
  return modules;
}

/**
 * Generate a structured course outline. With Gemini selected, a failure or unusable response
 * PROPAGATES (the course fails with a clear reason) — templates appear only when Stub is
 * selected or no key is set, exactly like generateScriptBatch. Lessons target 90–180s of speech
 * (better completion + cheaper retries); the render layer stitches multi-scene up to the plan cap.
 */
export async function generateCurriculum(req: CurriculumRequest, cfg: ScriptConfig): Promise<CurriculumModule[]> {
  if (cfg.provider !== 'gemini' || !cfg.apiKey) {
    logger.info('[course] curriculum generator running in stub mode (set LLM_PROVIDER=gemini + GEMINI_API_KEY in Settings)');
    return stubCurriculum(req);
  }
  const modules = clampCount(req.moduleCount, DEFAULT_MODULE_COUNT, 8);
  const perModule = clampCount(req.lessonsPerModule, DEFAULT_LESSONS_PER_MODULE, 8);
  const prompt = [
    req.system?.trim() || DEFAULT_AGENT_SYSTEM[req.agent],
    '',
    'You are designing a STRUCTURED VIDEO COURSE — an ordered curriculum, not social clips. Every lesson ships in sequence (no picking winners).',
    `COURSE TOPIC: ${req.topic}`,
    req.brief ? `GUIDANCE (audience, tone, key points, or a rough outline to structure): ${req.brief}` : '',
    '',
    `Produce about ${modules} modules, each with about ${perModule} lessons, in a logical teaching arc (fundamentals → core → application).`,
    'Each lesson must be scoped to 90–180 seconds of spoken content — ONE crisp idea per lesson, teachable on its own.',
    'Each lesson needs a concrete, outcome-based objective ("By the end, the learner can …") — never vague ("understand X").',
    'Do NOT write the scripts here — titles + objectives only.',
    'Return a STRICT JSON array of modules and nothing else:',
    '[{"title":"<module title>","summary":"<one-line module summary>","lessons":[{"title":"<lesson title>","objective":"<one-sentence outcome>"}, ...]}, ...]',
  ].filter(Boolean).join('\n');
  const text = await geminiGenerate(prompt, cfg, 4000);
  const parsed = parseCurriculum(text);
  if (parsed.length === 0) throw new Error('Gemini returned no usable curriculum');
  return parsed;
}
