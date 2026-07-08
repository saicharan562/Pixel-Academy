import { describe, it, expect } from 'vitest';
import { generateCurriculum, type CurriculumRequest } from './gemini.js';

/** Stub provider — deterministic outline, no network/key. */
const stubCfg = { provider: 'stub' as const, apiKey: null, model: 'stub' };
const req: CurriculumRequest = { topic: 'Webinar funnels', agent: 'social_reel' };

describe('generateCurriculum (stub)', () => {
  it('yields the default 3 modules × 3 lessons', async () => {
    const modules = await generateCurriculum(req, stubCfg);
    expect(modules).toHaveLength(3);
    for (const m of modules) expect(m.lessons).toHaveLength(3);
  });

  it('every module has a title + summary and every lesson a title + concrete objective', async () => {
    const modules = await generateCurriculum(req, stubCfg);
    for (const m of modules) {
      expect(m.title.trim().length).toBeGreaterThan(0);
      expect(m.summary.trim().length).toBeGreaterThan(0);
      for (const l of m.lessons) {
        expect(l.title.trim().length).toBeGreaterThan(0);
        expect(l.objective.trim().length).toBeGreaterThan(0);
        expect(l.objective.toLowerCase()).toContain('by the end');
      }
    }
  });

  it('reflects the topic in the generated titles', async () => {
    const modules = await generateCurriculum(req, stubCfg);
    const blob = modules.map((m) => m.title + m.lessons.map((l) => l.title).join(' ')).join(' ');
    expect(blob.toLowerCase()).toContain('webinar funnels');
  });

  it('honours module/lesson count hints', async () => {
    const modules = await generateCurriculum({ ...req, moduleCount: 5, lessonsPerModule: 4 }, stubCfg);
    expect(modules).toHaveLength(5);
    for (const m of modules) expect(m.lessons).toHaveLength(4);
  });

  it('clamps nonsensical counts (0 → default, huge → capped) instead of failing', async () => {
    expect(await generateCurriculum({ ...req, moduleCount: 0 }, stubCfg)).toHaveLength(3);
    const big = await generateCurriculum({ ...req, moduleCount: 99 }, stubCfg);
    expect(big.length).toBeGreaterThan(0);
    expect(big.length).toBeLessThanOrEqual(8);
  });

  it('produces distinct module titles even when count exceeds the base arc set', async () => {
    const modules = await generateCurriculum({ ...req, moduleCount: 6 }, stubCfg);
    const titles = modules.map((m) => m.title);
    expect(new Set(titles).size).toBe(titles.length);
  });
});
