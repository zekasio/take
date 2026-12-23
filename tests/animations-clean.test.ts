import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function load(name: string): any {
  return JSON.parse(readFileSync(resolve(process.cwd(), `public/animations/${name}.json`), 'utf8'));
}

function rxOf(cframe: number[]): number {
  return Math.atan2(cframe[7], cframe[4]);
}

function poseOf(anim: any, target: string): any {
  return anim.keyframes[0].poses.find((p: any) => p.target === target);
}

describe('clean locomotion animations', () => {
  it('walk: arms swing in opposite phase, no lateral twist, upright torso', () => {
    const anim = load('walk');
    const la = poseOf(anim, 'Left Arm').cframe;
    const ra = poseOf(anim, 'Right Arm').cframe;
    expect(rxOf(la)).toBeCloseTo(35 * Math.PI / 180, 2);
    expect(rxOf(ra)).toBeCloseTo(-35 * Math.PI / 180, 2);
    // lateral (Rz) should be ~0
    expect(la[2]).toBeCloseTo(0, 3);
    expect(la[6]).toBeCloseTo(0, 3);
    const torso = poseOf(anim, 'Torso').cframe;
    expect(rxOf(torso)).toBeCloseTo(0, 3);
  });

  it('run: torso leans forward', () => {
    const anim = load('run');
    const torso = poseOf(anim, 'Torso').cframe;
    expect(rxOf(torso)).toBeCloseTo(-0.14, 2);
  });

  it('jump: arms swing up', () => {
    const anim = load('jump');
    const la = poseOf(anim, 'Left Arm').cframe;
    expect(rxOf(la)).toBeCloseTo(2.9, 2);
  });

  it('sit: legs bend forward', () => {
    const anim = load('sit');
    const ll = poseOf(anim, 'Left Leg').cframe;
    expect(rxOf(ll)).toBeCloseTo(1.5708, 2);
  });

  it('loops are set correctly', () => {
    expect(load('walk').loop).toBe(true);
    expect(load('jump').loop).toBe(false);
  });
});