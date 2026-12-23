import { Matrix4, Quaternion, Vector3 } from 'three';
import type { AvatarRig, JointTransform } from './rig';
import {
  applyEasing,
  type AnimationData,
  type AnimationKeyframe,
  type AnimationPose,
  type JointTarget,
} from '../parser/animation';

export type { AnimationData } from '../parser/animation';

const ANIM_FILES: Record<string, string> = {
  idle: '/animations/idle.json',
  walk: '/animations/walk.json',
  run: '/animations/run.json',
  jump: '/animations/jump.json',
  fall: '/animations/fall.json',
  sit: '/animations/sit.json',
};

const JOINTS: JointTarget[] = [
  'HumanoidRootPart',
  'Torso',
  'Head',
  'Left Arm',
  'Right Arm',
  'Left Leg',
  'Right Leg',
];

const cache = new Map<string, AnimationData | null>();
const loading = new Map<string, Promise<AnimationData | null>>();

function normalizeKeyframe(raw: AnimationKeyframe): AnimationKeyframe {
  // Older /animations/*.json only had joint + cframe.
  return {
    time: raw.time,
    poses: (raw.poses ?? []).map((pose) => ({
      joint: pose.joint,
      target: (pose.target ?? pose.joint) as JointTarget,
      cframe: pose.cframe,
      easing: pose.easing ?? 0,
      easingDirection: pose.easingDirection ?? 1,
      weight: pose.weight ?? 1,
    })),
  };
}

function normalizeAnimation(raw: AnimationData): AnimationData {
  const keyframes = (raw.keyframes ?? [])
    .map(normalizeKeyframe)
    .sort((a, b) => a.time - b.time);
  return { ...raw, loop: !!raw.loop, keyframes };
}

function loadAnim(name: string): Promise<AnimationData | null> {
  const file = ANIM_FILES[name];
  if (!file) return Promise.resolve(null);
  if (cache.has(name)) return Promise.resolve(cache.get(name)!);
  const existing = loading.get(name);
  if (existing) return existing;
  const p = fetch(file)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      const anim = d ? normalizeAnimation(d as AnimationData) : null;
      cache.set(name, anim);
      loading.delete(name);
      return anim;
    })
    .catch(() => {
      cache.set(name, null);
      loading.delete(name);
      return null;
    });
  loading.set(name, p);
  return p;
}

/**
 * Roblox CFrame rotation -> three.js quaternion.
 *
 * Roblox is right-handed with X right, Y up and Z back. The avatar faces -Z in
 * three.js, so the axes already agree: a direct copy is correct. The old code
 * also flipped Z, which is a mirror. It left every pose rotating the wrong
 * way — arms and legs swung forward when they should swing back.
 */
export function cframeToQuaternion(cf: number[]): Quaternion {
  const get = (i: number): number => Number(cf[i] ?? 0);
  const m = new Matrix4().set(
    get(0), get(1), get(2), 0,
    get(3), get(4), get(5), 0,
    get(6), get(7), get(8), 0,
    0, 0, 0, 1,
  );
  const q = new Quaternion().setFromRotationMatrix(m);
  return q.normalize();
}

export function cframeToPosition(cf: number[]): Vector3 {
  return new Vector3(Number(cf[9] ?? 0), Number(cf[10] ?? 0), Number(cf[11] ?? 0));
}

const IDENTITY = new Quaternion();

function poseFor(keyframe: AnimationKeyframe, joint: JointTarget): AnimationPose | null {
  for (const pose of keyframe.poses) {
    if (pose.target === joint) return pose;
  }
  return null;
}

/** Index of the keyframe at or before `time`, plus the local 0..1 weight. */
export function segmentAt(keyframes: AnimationKeyframe[], time: number): { a: number; b: number; f: number } {
  if (keyframes.length <= 1) return { a: 0, b: 0, f: 0 };
  const first = keyframes[0]!.time;
  const t = time + first;
  let a = 0;
  for (let i = 0; i < keyframes.length - 1; i++) {
    if (t >= keyframes[i]!.time && t < keyframes[i + 1]!.time) {
      a = i;
      break;
    }
    a = i;
  }
  const b = Math.min(a + 1, keyframes.length - 1);
  const span = keyframes[b]!.time - keyframes[a]!.time;
  const f = span > 0 ? Math.min(1, Math.max(0, (t - keyframes[a]!.time) / span)) : 0;
  return { a, b, f };
}

/**
 * One animation pose at `time` (seconds from the first keyframe).
 * Exported so a test can check the real Roblox data without a renderer.
 */
export function samplePose(anim: AnimationData, time: number): Map<JointTarget, JointTransform> {
  const out = new Map<JointTarget, JointTransform>();
  const keyframes = anim.keyframes;
  if (keyframes.length === 0) return out;
  const { a, b, f } = segmentAt(keyframes, time);
  const kfA = keyframes[a]!;
  const kfB = keyframes[b]!;
  for (const joint of JOINTS) {
    const poseA = poseFor(kfA, joint);
    const poseB = poseFor(kfB, joint);
    if (!poseA && !poseB) continue;
    let rotation: Quaternion;
    let position: Vector3;
    if (poseA && poseB) {
      // Roblox eases the segment with the style of the pose being reached.
      const w = applyEasing(poseB.easing, poseB.easingDirection, f);
      const qa = cframeToQuaternion(poseA.cframe);
      const qb = cframeToQuaternion(poseB.cframe);
      rotation = new Quaternion().slerpQuaternions(qa, qb, w);
      const pa = cframeToPosition(poseA.cframe);
      const pb = cframeToPosition(poseB.cframe);
      position = pa.lerp(pb, w);
    } else {
      const single = (poseA ?? poseB)!;
      rotation = cframeToQuaternion(single.cframe);
      position = cframeToPosition(single.cframe);
    }
    out.set(joint, { rotation, position });
  }
  return out;
}

export function duration(anim: AnimationData): number {
  const kfs = anim.keyframes;
  if (kfs.length < 2) return 0;
  return Math.max(0.001, kfs[kfs.length - 1]!.time - kfs[0]!.time);
}

export function stateFromName(name: string): string | null {
  const lower = name.toLowerCase();
  if (/\bsit\b|sitting/.test(lower)) return 'sit';
  if (/idle|stand/.test(lower)) return 'idle';
  if (/run|sprint/.test(lower)) return 'run';
  if (/walk/.test(lower)) return 'walk';
  if (/jump/.test(lower)) return 'jump';
  if (/fall|freefall/.test(lower)) return 'fall';
  return null;
}

export class KeyframePlayer {
  private currentName = 'idle';
  private currentTime = 0;
  /** Animations that came from the loaded map, by state name. */
  private readonly sources = new Map<string, AnimationData>();
  /** Every KeyframeSequence from the loaded map, by its (possibly prefixed) name. */
  private readonly all = new Map<string, AnimationData>();

  isReady(): boolean {
    return cache.get(this.currentName) !== null && cache.has(this.currentName);
  }

  /** Map KeyframeSequences override the bundled files by their name. */
  setSources(list: AnimationData[]): void {
    this.sources.clear();
    this.all.clear();
    for (const animation of list) {
      this.all.set(animation.name, animation);
      const state = stateFromName(animation.name);
      if (!state) continue;
      // Skip short emotes (crawl/save and any sequence with fewer than 4 poses)
      // so locomotion is not replaced by a tiny pose.
      if (/crawl|save/i.test(animation.name)) continue;
      const poses = animation.keyframes[0]?.poses.length ?? 0;
      if (poses < 4) continue;
      if (!this.sources.has(state)) this.sources.set(state, animation);
    }
    this.currentName = '';
    this.currentTime = 0;
  }

  /** Looks up any map animation by name (exact, then case-insensitive). */
  sourceByName(name: string): AnimationData | null {
    const direct = this.all.get(name);
    if (direct) return direct;
    const lower = name.toLowerCase();
    for (const [key, value] of this.all) {
      if (key.toLowerCase() === lower) return value;
    }
    return null;
  }

  /** Loads every state once so update() never has to wait. */
  async preload(): Promise<void> {
    await Promise.all(Object.keys(ANIM_FILES).map((name) => loadAnim(name)));
  }

  private animFor(state: string): AnimationData | null {
    const fromMap = this.sources.get(state);
    if (fromMap && fromMap.keyframes.length > 0) return fromMap;
    if (!cache.has(state)) {
      void loadAnim(state);
      return null;
    }
    return cache.get(state) ?? null;
  }

  private stateFromInputs(speed: number, grounded: boolean, vv: number, sitting: boolean): string {
    if (sitting) return 'sit';
    if (!grounded) return vv < -0.5 ? 'fall' : 'jump';
    const s = Math.abs(speed);
    if (s < 0.1) return 'idle';
    if (s < 6) return 'walk';
    return 'run';
  }

  reset(): void {
    this.currentName = '';
    this.currentTime = 0;
  }

  update(rig: AvatarRig, dt: number, speed: number, grounded: boolean, vv: number, sitting: boolean): void {
    dt = Math.min(0.05, Math.max(0, dt));
    const desired = this.stateFromInputs(speed, grounded, vv, sitting);
    if (desired !== this.currentName) {
      this.currentName = desired;
      this.currentTime = 0;
    }
    const anim = this.animFor(desired);
    if (!anim || anim.keyframes.length === 0) {
      // Do not freeze on the last frame of a missing animation.
      rig.clearPose();
      return;
    }

    // Only walking is retimed to match the ground speed; the rest plays at 1x.
    const speedMul =
      desired === 'walk' || desired === 'run' ? Math.max(0.6, Math.min(1.8, Math.abs(speed) / 8)) : 1;
    this.currentTime += dt * speedMul;

    const total = duration(anim);
    let u = this.currentTime;
    if (anim.loop && total > 0) {
      u = u % total;
      if (u < 0) u += total;
    } else {
      u = Math.min(u, total);
    }

    rig.applyPose(samplePose(anim, u));
  }
}

export { IDENTITY as IDENTITY_Q };
