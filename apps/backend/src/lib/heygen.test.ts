import { describe, it, expect } from 'vitest';
import { buildGenerateBody, type HeygenConfig, type SubmitVideoInput } from './heygen.js';

const cfg: HeygenConfig = { apiKey: 'k', dimensionW: 720, dimensionH: 1280 };
const base: SubmitVideoInput = { script: 'Hello world', avatarId: 'av_1' };

describe('buildGenerateBody — single scene (back-compat)', () => {
  it('produces exactly one video_inputs entry from `script`', () => {
    const body = buildGenerateBody(base, cfg);
    expect(body.video_inputs).toHaveLength(1);
    expect(body.video_inputs[0].voice).toMatchObject({ type: 'text', input_text: 'Hello world' });
    expect(body.dimension).toEqual({ width: 720, height: 1280 });
  });

  it('uses the avatar character branch with a normal style by default', () => {
    const body = buildGenerateBody(base, cfg);
    expect(body.video_inputs[0].character).toEqual({ type: 'avatar', avatar_id: 'av_1', avatar_style: 'normal' });
  });

  it('defaults to expressive pacing (speed 0.95) and carries voice_id when set', () => {
    const body = buildGenerateBody({ ...base, voiceId: 'vo_1' }, cfg);
    expect(body.video_inputs[0].voice).toMatchObject({ input_text: 'Hello world', speed: 0.95, voice_id: 'vo_1' });
  });

  it('an empty scenes array falls back to script (identical to single-scene)', () => {
    expect(buildGenerateBody({ ...base, scenes: [] }, cfg)).toEqual(buildGenerateBody(base, cfg));
  });
});

describe('buildGenerateBody — multi-scene (long lessons)', () => {
  it('emits one video_inputs entry per scene, in order, with per-scene text', () => {
    const scenes = ['Scene one.', 'Scene two.', 'Scene three.'];
    const body = buildGenerateBody({ ...base, scenes }, cfg);
    expect(body.video_inputs).toHaveLength(3);
    expect(body.video_inputs.map((v) => v.voice.input_text)).toEqual(scenes);
  });

  it('reuses the SAME avatar character across every scene', () => {
    const body = buildGenerateBody({ ...base, scenes: ['a', 'b'] }, cfg);
    expect(body.video_inputs[0].character).toEqual(body.video_inputs[1].character);
  });

  it('scenes take precedence over `script`', () => {
    const body = buildGenerateBody({ ...base, script: 'ignored', scenes: ['used'] }, cfg);
    expect(body.video_inputs[0].voice.input_text).toBe('used');
  });
});

describe('buildGenerateBody — talking_photo (Avatar IV) branch', () => {
  it('routes to the talking_photo character with expressive motion + super-resolution', () => {
    const body = buildGenerateBody({ ...base, avatarKind: 'talking_photo' }, cfg);
    expect(body.video_inputs[0].character).toEqual({
      type: 'talking_photo',
      talking_photo_id: 'av_1',
      talking_style: 'expressive',
      super_resolution: true,
    });
  });

  it('expressive:false drops speed and the talking-photo motion hints', () => {
    const body = buildGenerateBody({ ...base, avatarKind: 'talking_photo', expressive: false }, cfg);
    expect(body.video_inputs[0].character).toEqual({ type: 'talking_photo', talking_photo_id: 'av_1' });
    expect(body.video_inputs[0].voice).not.toHaveProperty('speed');
  });
});
