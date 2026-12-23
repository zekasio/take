import { readProp, type CFrameValue, type RbxDocument, type RbxNode } from './model';

/**
 * Roblox KeyframeSequence reader.
 *
 * The joint names inside a Pose are the Motor6D names (R15) or the body part
 * names (R6). The engine works with the seven canonical R6 joints, so every
 * pose is mapped to one of them here. Elbow/wrist/knee/ankle joints are
 * dropped: the browser rig has one pivot per limb and applying a second
 * rotation to the same pivot would double the bend.
 */
export type JointTarget =
  | 'HumanoidRootPart'
  | 'Torso'
  | 'Head'
  | 'Left Arm'
  | 'Right Arm'
  | 'Left Leg'
  | 'Right Leg';

export interface AnimationPose {
  /** Original Pose name, kept for debugging. */
  joint: string;
  /** Canonical joint the rig applies the pose to. */
  target: JointTarget;
  /** Row-major 3x3 rotation followed by the 3 position values. */
  cframe: number[];
  /** Roblox EasingStyle enum (0 Linear … 10 Cubic). */
  easing: number;
  /** Roblox EasingDirection enum (0 In, 1 Out, 2 InOut). */
  easingDirection: number;
  weight: number;
}

export interface AnimationKeyframe {
  time: number;
  poses: AnimationPose[];
}

export interface AnimationData {
  name: string;
  loop: boolean;
  priority: string;
  keyframes: AnimationKeyframe[];
}

const R6_TARGETS: Record<string, JointTarget> = {
  humanoidrootpart: 'HumanoidRootPart',
  torso: 'Torso',
  head: 'Head',
  'left arm': 'Left Arm',
  leftarm: 'Left Arm',
  'right arm': 'Right Arm',
  rightarm: 'Right Arm',
  'left leg': 'Left Leg',
  leftleg: 'Left Leg',
  'right leg': 'Right Leg',
  rightleg: 'Right Leg',
};

/** R15 joints. Waist/Root move the torso, shoulders and hips move the limbs. */
const R15_TARGETS: Record<string, JointTarget> = {
  root: 'HumanoidRootPart',
  rootjoint: 'HumanoidRootPart',
  waist: 'Torso',
  upperwaist: 'Torso',
  neck: 'Head',
  leftshoulder: 'Left Arm',
  rightshoulder: 'Right Arm',
  lefthip: 'Left Leg',
  righthip: 'Right Leg',
};

/** Elbow, wrist, knee and ankle joints cannot be driven by this rig. */
const R15_IGNORED = new Set([
  'leftelbow',
  'rightelbow',
  'leftwrist',
  'rightwrist',
  'leftknee',
  'rightknee',
  'leftankle',
  'rightankle',
]);

export function canonicalJoint(name: string): JointTarget | null {
  const key = name.trim().toLowerCase().replace(/[\s_]+/g, ' ');
  if (R6_TARGETS[key]) return R6_TARGETS[key]!;
  const compact = key.replace(/\s+/g, '');
  if (R6_TARGETS[compact]) return R6_TARGETS[compact]!;
  if (R15_TARGETS[compact]) return R15_TARGETS[compact]!;
  if (R15_IGNORED.has(compact)) return null;
  return null;
}

export const PRIORITY_NAMES: Record<number, string> = {
  0: 'Idle',
  1: 'Movement',
  2: 'Action',
  3: 'Action2',
  4: 'Action3',
  5: 'Action4',
  6: 'Core',
};

export function priorityName(value: unknown): string {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number') return PRIORITY_NAMES[value] ?? 'Core';
  return 'Core';
}

function cframeValues(value: CFrameValue | undefined): number[] {
  if (!value || !Array.isArray(value.position) || !Array.isArray(value.rotation)) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  }
  const r = value.rotation.length === 9 ? value.rotation : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return [...r, ...value.position];
}

function numberProp(node: RbxNode, name: string, fallback: number): number {
  const raw = readProp<number | string>(node, name);
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function readPose(node: RbxNode): AnimationPose | null {
  const name = typeof node.props.Name === 'string' ? (node.props.Name as string) : node.name;
  const target = canonicalJoint(name);
  if (!target) return null;
  const weight = numberProp(node, 'Weight', 1);
  if (weight <= 0) return null;
  return {
    joint: name,
    target,
    cframe: cframeValues(readProp<CFrameValue>(node, 'CFrame')),
    easing: numberProp(node, 'EasingStyle', 0),
    easingDirection: numberProp(node, 'EasingDirection', 0),
    weight,
  };
}

/** All Keyframe children, even if a writer nests them one level deeper. */
function collectKeyframes(node: RbxNode, out: RbxNode[]): void {
  for (const child of node.children) {
    if (child.className === 'Keyframe') out.push(child);
    else if (child.className !== 'KeyframeSequence') collectKeyframes(child, out);
  }
}

/**
 * Roblox nests the poses by joint hierarchy: the Torso pose holds the arm and
 * head poses as children. Reading only the direct children found one pose per
 * keyframe (the root), so every animation looked frozen.
 */
function collectPoses(node: RbxNode, out: AnimationPose[]): void {
  for (const child of node.children) {
    if (child.className === 'Pose') {
      const pose = readPose(child);
      if (pose) out.push(pose);
      collectPoses(child, out);
    } else if (child.className !== 'Keyframe') {
      collectPoses(child, out);
    }
  }
}

function sequenceToAnimation(node: RbxNode): AnimationData {
  const keyframeNodes: RbxNode[] = [];
  collectKeyframes(node, keyframeNodes);

  const keyframes: AnimationKeyframe[] = keyframeNodes.map((kf) => {
    const poses: AnimationPose[] = [];
    collectPoses(kf, poses);
    return { time: numberProp(kf, 'Time', 0), poses };
  });
  keyframes.sort((a, b) => a.time - b.time);

  const name = typeof node.props.Name === 'string' ? (node.props.Name as string) : 'Animation';
  return {
    name,
    loop: readProp<boolean>(node, 'Loop') === true,
    priority: priorityName(readProp(node, 'Priority')),
    keyframes,
  };
}

const MAX_SEQUENCES = 64;
const MAX_KEYFRAMES = 4000;

/** Every KeyframeSequence in the document, in tree order. */
export function extractAnimationSequences(doc: RbxDocument): AnimationData[] {
  const out: AnimationData[] = [];
  const walk = (node: RbxNode, parent: RbxNode | null): void => {
    if (out.length >= MAX_SEQUENCES) return;
    if (node.className === 'KeyframeSequence') {
      const animation = sequenceToAnimation(node);
      // When a KeyframeSequence sits directly in a Folder, keep the folder
      // name as a prefix so names like "Animations/Bang" do not collide with
      // "FemaleAnimations/1" or "MaleAnimations/1".
      if (parent && parent.className === 'Folder' && parent.name) {
        animation.name = `${parent.name}/${animation.name}`;
      }
      if (animation.keyframes.length > 0) out.push(animation);
      return;
    }
    if (node.children.length > 0) {
      for (const child of node.children) walk(child, node);
    }
  };
  walk(doc.root, null);
  for (const animation of out) {
    if (animation.keyframes.length > MAX_KEYFRAMES) animation.keyframes.length = MAX_KEYFRAMES;
  }
  return out;
}

/** Roblox EasingStyle + EasingDirection, applied to the 0..1 segment weight. */
export function applyEasing(style: number, direction: number, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  if (style === 0) return x;
  const easeIn = (v: number): number => {
    switch (style) {
      case 1: return 1 - Math.cos((v * Math.PI) / 2);
      case 2: return v * v * v - v * Math.sin(v * Math.PI);
      case 3: return v * v;
      case 4: return v * v * v * v;
      case 5: return v * v * v * v * v;
      case 6: return bounceIn(v);
      case 7: return elasticIn(v);
      case 8: return v <= 0 ? 0 : 2 ** (10 * (v - 1));
      case 9: return 1 - Math.sqrt(1 - v * v);
      case 10: return v * v * v;
      default: return v;
    }
  };
  if (direction === 0) return easeIn(x);
  if (direction === 1) return 1 - easeIn(1 - x);
  if (x < 0.5) return easeIn(x * 2) / 2;
  return 1 - easeIn((1 - x) * 2) / 2;
}

function bounceIn(v: number): number {
  if (v < 1 / 2.75) return 7.5625 * v * v;
  if (v < 2 / 2.75) {
    const u = v - 1.5 / 2.75;
    return 7.5625 * u * u + 0.75;
  }
  if (v < 2.5 / 2.75) {
    const u = v - 2.25 / 2.75;
    return 7.5625 * u * u + 0.9375;
  }
  const u = v - 2.625 / 2.75;
  return 7.5625 * u * u + 0.984375;
}

function elasticIn(v: number): number {
  if (v === 0 || v === 1) return v;
  const c4 = (2 * Math.PI) / 3;
  return -(2 ** (10 * v - 10)) * Math.sin((v * 10 - 10.75) * c4);
}
