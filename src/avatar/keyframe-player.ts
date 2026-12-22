import { Matrix4, Quaternion } from 'three';
import type { AvatarRig } from './rig';

interface Pose {
  joint: string;
  cframe: number[];
}

interface Keyframe {
  time: number;
  poses: Pose[];
}

interface AnimationData {
  name: string;
  loop: boolean;
  priority: string;
  keyframes: Keyframe[];
}

const ANIM_FILES: Record<string, string> = {
  idle: '/animations/idle.json',
  walk: '/animations/walk.json',
  run: '/animations/walk.json',
  jump: '/animations/jump.json',
  fall: '/animations/fall.json',
  sit: '/animations/sit.json',
};

const cache = new Map<string, AnimationData | null>();
const loading = new Map<string, Promise<AnimationData | null>>();

async function loadAnim(name: string): Promise<AnimationData | null> {
  const file = ANIM_FILES[name];
  if (!file) return null;
  if (cache.has(name)) return cache.get(name)!;
  if (loading.has(name)) return loading.get(name)!;
  const p = fetch(file)
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      cache.set(name, d as AnimationData | null);
      loading.delete(name);
      return d as AnimationData | null;
    })
    .catch(() => {
      cache.set(name, null);
      loading.delete(name);
      return null;
    });
  loading.set(name, p);
  return p;
}

function qFromCFrame(cf: number[]): Quaternion {
  const mat = new Matrix4().set(
    cf[0], cf[1], cf[2], 0,
    cf[3], cf[4], cf[5], 0,
    cf[6], cf[7], cf[8], 0,
    0, 0, 0, 1,
  );
  const q = new Quaternion();
  q.setFromRotationMatrix(mat);
  return q;
}

function findPose(kf: Keyframe, joint: string): Pose | null {
  return kf.poses.find((p) => p.joint === joint) ?? null;
}

const IDENTITY_Q = new Quaternion();

export class KeyframePlayer {
  isReady(): boolean { return this.anim !== null; }
  private currentName = 'idle';
  private currentTime = 0;
  private anim: AnimationData | null = null;

  private stateFromInputs(speed: number, grounded: boolean, vv: number, sitting: boolean): string {
    if (sitting) return 'sit';
    if (!grounded) {
      if (vv < -0.5) return 'fall';
      return 'jump';
    }
    const s = Math.abs(speed);
    if (s < 0.1) return 'idle';
    if (s < 6) return 'walk';
    return 'run';
  }

  async update(rig: AvatarRig, dt: number, speed: number, grounded: boolean, vv: number, sitting: boolean): Promise<void> {
    const desired = this.stateFromInputs(speed, grounded, vv, sitting);
    if (desired !== this.currentName) {
      this.currentName = desired;
      this.currentTime = 0;
      this.anim = cache.get(desired) ?? null;
      if (!this.anim) {
        const d = await loadAnim(desired);
        if (this.currentName === desired) this.anim = d;
      }
    }
    if (!this.anim) {
      this.anim = cache.get(this.currentName) ?? null;
      if (!this.anim) {
        const d = await loadAnim(this.currentName);
        if (this.currentName === this.currentName) this.anim = d;
        if (!this.anim) return;
      }
    }

    const kfs = this.anim.keyframes;
    if (!kfs || kfs.length === 0) return;

    const duration = Math.max(0.001, kfs[kfs.length - 1].time - kfs[0].time);
    const speedMul = this.currentName === 'walk' ? Math.max(0.5, Math.min(2, Math.abs(speed) / 4)) : 1;
    this.currentTime += dt * speedMul;

    let t = this.currentTime;
    if (this.anim.loop) {
      t = t % duration;
      if (t < 0) t += duration;
    } else {
      t = Math.min(t, duration);
    }
    t = t + kfs[0].time;

    let i = 0;
    for (let k = 0; k < kfs.length - 1; k++) {
      if (t >= kfs[k].time && t < kfs[k + 1].time) { i = k; break; }
      if (t >= kfs[kfs.length - 1].time) { i = kfs.length - 2; }
    }
    const kfA = kfs[i];
    const kfB = kfs[Math.min(i + 1, kfs.length - 1)];
    const span = kfB.time - kfA.time;
    const f = span > 0 ? Math.max(0, Math.min(1, (t - kfA.time) / span)) : 0;

    const joints = ['HumanoidRootPart', 'Torso', 'Head', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg'];
    for (const joint of joints) {
      const poseA = findPose(kfA, joint);
      const poseB = findPose(kfB, joint);
      let q: Quaternion;
      if (poseA && poseB) {
        const qa = qFromCFrame(poseA.cframe);
        const qb = qFromCFrame(poseB.cframe);
        q = new Quaternion().slerpQuaternions(qa, qb, f);
      } else if (poseA) {
        q = qFromCFrame(poseA.cframe);
      } else if (poseB) {
        q = qFromCFrame(poseB.cframe);
      } else {
        q = IDENTITY_Q.clone();
      }
      rig.setJointRotation(joint, q);
    }
  }
}
