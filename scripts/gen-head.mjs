import { writeFileSync } from 'node:fs';

// Classic Roblox head: a rounded cube (superellipsoid). The previous mesh was a
// stylised animal head, so the head looked squeezed and hats floated above it.
const N = 5; // higher = boxier
const SEG_X = 40;
const SEG_Y = 30;
const positions = [];
const normals = [];
const uvs = [];
const indices = [];

const signPow = (v, p) => Math.sign(v) * Math.pow(Math.abs(v), p);

for (let j = 0; j <= SEG_Y; j++) {
  const v = j / SEG_Y;
  const theta = v * Math.PI; // 0..PI from top
  const sy = -Math.cos(theta);
  const r = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(sy), N)), 1 / N);
  const cy = signPow(sy, 2 / N);
  for (let i = 0; i <= SEG_X; i++) {
    const u = i / SEG_X;
    const phi = u * Math.PI * 2;
    const cx = signPow(Math.cos(phi), 2 / N) * r;
    const cz = signPow(Math.sin(phi), 2 / N) * r;
    // Scale to a unit cube centred on the origin.
    const x = cx * 0.5;
    const y = cy * 0.5;
    const z = cz * 0.5;
    positions.push(x, y, z);
    // Analytic normal of |x|^N + |y|^N + |z|^N = r^N.
    let nx = Math.sign(x) * Math.pow(Math.abs(x), N - 1);
    let ny = Math.sign(y) * Math.pow(Math.abs(y), N - 1);
    let nz = Math.sign(z) * Math.pow(Math.abs(z), N - 1);
    const len = Math.hypot(nx, ny, nz) || 1;
    normals.push(nx / len, ny / len, nz / len);
    uvs.push(u, v);
  }
}

for (let j = 0; j < SEG_Y; j++) {
  for (let i = 0; i < SEG_X; i++) {
    const a = j * (SEG_X + 1) + i;
    const b = a + SEG_X + 1;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
}

writeFileSync('public/models/head.json', JSON.stringify({
  positions,
  normals,
  uvs,
  indices,
}));
console.log('wrote', positions.length / 3, 'verts', indices.length / 3, 'tris');
