import { describe, it, expect } from 'vitest';
import {
  COURSE_STATUS, COURSE_TRANSITIONS, LESSON_STATUS,
  CreateCourseSchema, EditOutlineSchema, CourseListQuerySchema,
} from '@pixel/shared';

/** Pure guard logic mirrored by the service (PR #3): is `to` reachable from `from`? */
const canTransition = (from: string, to: string) => (COURSE_TRANSITIONS[from as keyof typeof COURSE_TRANSITIONS] ?? []).includes(to as never);

describe('course status transitions', () => {
  it('every status has a transition entry', () => {
    for (const s of COURSE_STATUS) expect(COURSE_TRANSITIONS[s]).toBeDefined();
  });
  it('walks draft → outlining → outline_ready → producing → assembled → published', () => {
    expect(canTransition('draft', 'outlining')).toBe(true);
    expect(canTransition('outlining', 'outline_ready')).toBe(true);
    expect(canTransition('outline_ready', 'producing')).toBe(true);
    expect(canTransition('producing', 'assembled')).toBe(true);
    expect(canTransition('assembled', 'published')).toBe(true);
  });
  it('allows regenerating an outline (outline_ready → outlining)', () =>
    expect(canTransition('outline_ready', 'outlining')).toBe(true));
  it('forbids skipping straight from draft to producing', () =>
    expect(canTransition('draft', 'producing')).toBe(false));
  it('forbids producing → outline_ready (no going back once rendering)', () =>
    expect(canTransition('producing', 'outline_ready')).toBe(false));
  it('every transition target is itself a valid status', () => {
    for (const targets of Object.values(COURSE_TRANSITIONS)) {
      for (const t of targets) expect(COURSE_STATUS).toContain(t);
    }
  });
  it('exposes the lesson lifecycle states', () =>
    expect(LESSON_STATUS).toEqual(['outlined', 'scripted', 'rendering', 'ready', 'failed']));
});

describe('CreateCourseSchema', () => {
  it('defaults agent=social_reel', () => {
    expect(CreateCourseSchema.parse({ topic: 'Webinar funnels 101' }).agent).toBe('social_reel');
  });
  it('accepts a topic, an outline, or a landing URL', () => {
    expect(CreateCourseSchema.safeParse({ topic: 'A' }).success).toBe(true);
    expect(CreateCourseSchema.safeParse({ outline: 'Module 1: intro' }).success).toBe(true);
    expect(CreateCourseSchema.safeParse({ landingUrl: 'https://example.com' }).success).toBe(true);
  });
  it('requires at least one of topic/outline/landingUrl', () => {
    expect(CreateCourseSchema.safeParse({}).success).toBe(false);
    expect(CreateCourseSchema.safeParse({ audience: 'creators' }).success).toBe(false);
  });
  it('rejects a malformed landing URL and unknown keys (strict)', () => {
    expect(CreateCourseSchema.safeParse({ landingUrl: 'not-a-url' }).success).toBe(false);
    expect(CreateCourseSchema.safeParse({ topic: 'A', platforms: ['instagram'] }).success).toBe(false);
  });
});

describe('EditOutlineSchema', () => {
  const ok = {
    modules: [
      { title: 'Module 1', lessons: [{ title: 'Lesson 1', objective: 'Explain X' }, { title: 'Lesson 2' }] },
    ],
  };
  it('accepts a well-formed ordered outline', () => {
    expect(EditOutlineSchema.safeParse(ok).success).toBe(true);
  });
  it('requires at least one module and one lesson per module', () => {
    expect(EditOutlineSchema.safeParse({ modules: [] }).success).toBe(false);
    expect(EditOutlineSchema.safeParse({ modules: [{ title: 'M', lessons: [] }] }).success).toBe(false);
  });
  it('carries optional ids for existing rows and rejects unknown keys (strict)', () => {
    const withIds = { modules: [{ id: '019efb53-611b-7c84-90ad-ec9684f598d5', title: 'M', lessons: [{ title: 'L' }] }] };
    expect(EditOutlineSchema.safeParse(withIds).success).toBe(true);
    expect(EditOutlineSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe('CourseListQuerySchema', () => {
  it('defaults limit=25 and leaves status optional', () => {
    const q = CourseListQuerySchema.parse({});
    expect(q.limit).toBe(25);
    expect(q.status).toBeUndefined();
  });
  it('rejects a status outside COURSE_STATUS', () => {
    expect(CourseListQuerySchema.safeParse({ status: 'done' }).success).toBe(false);
    expect(CourseListQuerySchema.safeParse({ status: 'assembled' }).success).toBe(true);
  });
});
