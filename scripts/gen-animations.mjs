import { writeFileSync } from 'node:fs';

const D2R = Math.PI / 180;

function rotX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}
function rotZ(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
function matMul(A, B) {
  const o = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += A[i * 3 + k] * B[k * 3 + j];
      o[i * 3 + j] = s;
    }
  return o;
}
function cf(rot9, x = 0, y = 0, z = 0) {
  return [...rot9, x, y, z];
}
function identity() {
  return cf(rotX(0));
}
function pose(joint, rx, x = 0, y = 0, z = 0, rot9 = null) {
  return {
    joint,
    target: joint,
    cframe: cf(rot9 ?? rotX(rx), x, y, z),
    easing: 0,
    easingDirection: 1,
    weight: 1,
  };
}

const joints = ['HumanoidRootPart', 'Torso', 'Head', 'Left Arm', 'Right Arm', 'Left Leg', 'Right Leg'];

function makeAnim(name, loop, duration, keyframes) {
  return { name, loop, priority: 'Core', keyframes };
}

function basePoses(torsoRx = 0) {
  return [
    { joint: 'HumanoidRootPart', target: 'HumanoidRootPart', cframe: identity(), easing: 0, easingDirection: 1, weight: 1 },
    { joint: 'Torso', target: 'Torso', cframe: cf(rotX(torsoRx)), easing: 0, easingDirection: 1, weight: 1 },
    { joint: 'Head', target: 'Head', cframe: identity(), easing: 0, easingDirection: 1, weight: 1 },
  ];
}

const A35 = 35 * D2R;
const A60 = 60 * D2R;
const A40 = 40 * D2R;
const A55 = 55 * D2R;

// walk: 1.0s, arms ±35 zıt faz, legs ±40 kontralateral
const walk = makeAnim('Animation', true, 1.0, [
  {
    time: 0,
    poses: [
      ...basePoses(0),
      pose('Left Arm', +A35),
      pose('Right Arm', -A35),
      pose('Left Leg', -A40),
      pose('Right Leg', +A40),
    ],
  },
  {
    time: 0.5,
    poses: [
      ...basePoses(0),
      pose('Left Arm', -A35),
      pose('Right Arm', +A35),
      pose('Left Leg', +A40),
      pose('Right Leg', -A40),
    ],
  },
]);

// run: 0.6s, arms ±60, legs ±55, torso Rx -0.14
const run = makeAnim('Animation', true, 0.6, [
  {
    time: 0,
    poses: [
      ...basePoses(-0.14),
      pose('Left Arm', +A60),
      pose('Right Arm', -A60),
      pose('Left Leg', -A55),
      pose('Right Leg', +A55),
    ],
  },
  {
    time: 0.3,
    poses: [
      ...basePoses(-0.14),
      pose('Left Arm', -A60),
      pose('Right Arm', +A60),
      pose('Left Leg', +A55),
      pose('Right Leg', -A55),
    ],
  },
]);

// idle: 4s, arms ±0.05
const idle = makeAnim('Animation', true, 4.0, [
  {
    time: 0,
    poses: [
      ...basePoses(0),
      pose('Left Arm', +0.05),
      pose('Right Arm', -0.05),
      pose('Left Leg', 0),
      pose('Right Leg', 0),
    ],
  },
  {
    time: 2.0,
    poses: [
      ...basePoses(0),
      pose('Left Arm', -0.05),
      pose('Right Arm', +0.05),
      pose('Left Leg', 0),
      pose('Right Leg', 0),
    ],
  },
]);

// jump: non-loop, arms Rx +2.9 up, legs Rx -0.25
const jump = makeAnim('Animation', false, 0.5, [
  {
    time: 0,
    poses: [
      ...basePoses(0),
      pose('Left Arm', +2.9),
      pose('Right Arm', +2.9),
      pose('Left Leg', -0.25),
      pose('Right Leg', -0.25),
    ],
  },
]);

// fall: arms Rx 2.6 + Rz ±0.35 spread
const fallLeftRot = matMul(rotZ(+0.35), rotX(2.6));
const fallRightRot = matMul(rotZ(-0.35), rotX(2.6));
const fall = makeAnim('Animation', true, 1.0, [
  {
    time: 0,
    poses: [
      ...basePoses(0),
      { joint: 'Left Arm', target: 'Left Arm', cframe: cf(fallLeftRot), easing: 0, easingDirection: 1, weight: 1 },
      { joint: 'Right Arm', target: 'Right Arm', cframe: cf(fallRightRot), easing: 0, easingDirection: 1, weight: 1 },
      pose('Left Leg', 0),
      pose('Right Leg', 0),
    ],
  },
]);

// sit: legs Rx +1.5708
const sit = makeAnim('Animation', true, 1.0, [
  {
    time: 0,
    poses: [
      ...basePoses(0),
      pose('Left Arm', 0),
      pose('Right Arm', 0),
      pose('Left Leg', +1.5708),
      pose('Right Leg', +1.5708),
    ],
  },
]);

const files = { walk, run, idle, jump, fall, sit };
for (const [name, anim] of Object.entries(files)) {
  writeFileSync(`public/animations/${name}.json`, JSON.stringify(anim));
  console.log('wrote', name);
}