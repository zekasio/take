import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { isXmlMap, parseBinary } from '../src/parser';
import { parseXmlDocument } from '../src/parser/xml';
import { documentToMap } from '../src/parser/map';
import { applyEasing, canonicalJoint, extractAnimationSequences, type AnimationData } from '../src/parser/animation';
import { cframeToQuaternion, cframeToPosition, samplePose, segmentAt, stateFromName } from '../src/avatar/keyframe-player';

/** Reads a real Roblox animation file, XML or binary. */
function readAnimation(name: string): AnimationData {
  const bytes = readFileSync(resolve(process.cwd(), `public/animations/${name}.rbxm`));
  const doc = isXmlMap(new Uint8Array(bytes))
    ? parseXmlDocument(bytes.toString('utf8'), `${name}.rbxm`)
    : parseBinary(new Uint8Array(bytes), `${name}.rbxm`);
  const sequences = extractAnimationSequences(doc);
  expect(sequences.length).toBe(1);
  return sequences[0]!;
}

/** Roblox CFrame rotation about X by angle (row major). */
function rotX(angle: number): number[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [1, 0, 0, 0, c, -s, 0, s, c, 0, 0, 0];
}

describe('animation joint names', () => {
  it('maps R6 body part names', () => {
    expect(canonicalJoint('Right Arm')).toBe('Right Arm');
    expect(canonicalJoint('Left Leg')).toBe('Left Leg');
    expect(canonicalJoint('Torso')).toBe('Torso');
    expect(canonicalJoint('Head')).toBe('Head');
  });

  it('maps R15 Motor6D names', () => {
    expect(canonicalJoint('RightShoulder')).toBe('Right Arm');
    expect(canonicalJoint('LeftHip')).toBe('Left Leg');
    expect(canonicalJoint('Waist')).toBe('Torso');
    expect(canonicalJoint('Neck')).toBe('Head');
    expect(canonicalJoint('Root')).toBe('HumanoidRootPart');
  });

  it('drops joints this rig cannot bend', () => {
    expect(canonicalJoint('RightElbow')).toBeNull();
    expect(canonicalJoint('LeftKnee')).toBeNull();
  });

  it('maps map animation names to movement states', () => {
    expect(stateFromName('Walk')).toBe('walk');
    expect(stateFromName('Idle')).toBe('idle');
    expect(stateFromName('Dance')).toBeNull();
    expect(stateFromName('Bang')).toBeNull();
  });
});

describe('KeyframeSequence extraction', () => {
  it('reads every nested pose of the binary walk animation', () => {
    const anim = readAnimation('walk');
    expect(anim.keyframes.length).toBe(22);
    expect(anim.loop).toBe(true);
    // Roblox nests the poses by joint hierarchy; all seven must be found.
    const joints = anim.keyframes[0]!.poses.map((p) => p.target);
    expect(joints).toContain('Torso');
    expect(joints).toContain('Left Arm');
    expect(joints).toContain('Right Leg');
    expect(anim.keyframes[0]!.poses.length).toBe(7);
    expect(anim.keyframes[0]!.poses[0]!.cframe.length).toBe(12);
  });

  it('reads the XML jump animation with its nested CFrame tags', () => {
    const anim = readAnimation('jump');
    expect(anim.loop).toBe(false);
    expect(anim.keyframes.length).toBeGreaterThan(10);
    const times = anim.keyframes.map((k) => k.time);
    expect(times[0]).toBe(0);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // A zeroed CFrame would make the arm rotation identity at every keyframe.
    const arm = anim.keyframes[0]!.poses.find((p) => p.target === 'Right Arm')!;
    expect(arm.cframe.slice(0, 9).some((v) => Math.abs(v) > 0.001)).toBe(true);
  });

  it('collects KeyframeSequences from a map document', () => {
    const bytes = readFileSync(resolve(process.cwd(), 'public/animations/idle.rbxm'));
    const map = documentToMap(parseBinary(new Uint8Array(bytes), 'idle.rbxm'));
    expect(map.animations.length).toBe(1);
    expect(map.animations[0]!.name.length).toBeGreaterThan(0);
    expect(map.parts.length).toBe(0);
  });
});

describe('XML property values', () => {
  it('reads CFrame and Vector3 written as child tags', () => {
    const xml = `<?xml version="1.0"?>
<roblox version="4">
  <Item class="Part" referent="RBX0">
    <Properties>
      <string name="Name">Nested</string>
      <CoordinateFrame name="CFrame">
        <X>10</X><Y>5</Y><Z>-3</Z>
        <R00>0</R00><R01>-1</R01><R02>0</R02>
        <R10>1</R10><R11>0</R11><R12>0</R12>
        <R20>0</R20><R21>0</R21><R22>1</R22>
      </CoordinateFrame>
      <Vector3 name="size"><X>4</X><Y>2</Y><Z>6</Z></Vector3>
    </Properties>
  </Item>
</roblox>`;
    const map = documentToMap(parseXmlDocument(xml, 'nested.rbxlx'));
    const part = map.parts[0]!;
    expect(part.position).toEqual([10, 5, -3]);
    expect(part.rotation).toEqual([0, -1, 0, 1, 0, 0, 0, 0, 1]);
    expect(part.size).toEqual([4, 2, 6]);
  });
});

describe('CFrame conversion', () => {
  it('keeps an identity CFrame as an identity rotation', () => {
    const q = cframeToQuaternion([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
    expect(q.x).toBeCloseTo(0);
    expect(q.y).toBeCloseTo(0);
    expect(q.z).toBeCloseTo(0);
    expect(Math.abs(q.w)).toBeCloseTo(1);
  });

  it('swings a limb forward, not backward', () => {
    // +X rotation in Roblox moves a downward pointing limb toward -Z (front).
    const q = cframeToQuaternion(rotX(0.4));
    const down = new Vector3(0, -1, 0).applyQuaternion(q);
    expect(down.z).toBeCloseTo(-Math.sin(0.4), 3);
    // The old code mirrored Z here, which put the limb behind the body.
  });

  it('reads the pose position values', () => {
    const p = cframeToPosition([1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 2, 3]);
    expect([p.x, p.y, p.z]).toEqual([1, 2, 3]);
  });
});

describe('easing and sampling', () => {
  it('eases like Roblox', () => {
    expect(applyEasing(0, 1, 0.25)).toBeCloseTo(0.25);
    expect(applyEasing(3, 0, 0.5)).toBeCloseTo(0.25); // Quad In
    expect(applyEasing(3, 1, 0.5)).toBeCloseTo(0.75); // Quad Out
  });

  it('selects the keyframe segment', () => {
    const anim = readAnimation('walk');
    const { a, b } = segmentAt(anim.keyframes, 0.2);
    expect(anim.keyframes[a]!.time).toBeLessThanOrEqual(0.2);
    expect(anim.keyframes[b]!.time).toBeGreaterThanOrEqual(0.2);
  });

  it('interpolates the real walk poses between keyframes', () => {
    const anim = readAnimation('walk');
    const start = samplePose(anim, 0);
    const mid = samplePose(anim, 0.2);
    const armStart = start.get('Right Arm')!;
    const armMid = mid.get('Right Arm')!;
    expect(armStart && armMid).toBeTruthy();
    // The arm must actually move, and stay a unit quaternion.
    const delta = Math.abs(armStart.rotation.dot(armMid.rotation));
    expect(delta).toBeLessThan(0.9999);
    expect(Math.hypot(armMid.rotation.x, armMid.rotation.y, armMid.rotation.z, armMid.rotation.w)).toBeCloseTo(1, 5);
  });
});
