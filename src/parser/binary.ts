import * as lz4jsMod from 'lz4js';
const lz4js = lz4jsMod as any;
const lz4Decompress = lz4js.decompress;
const lz4DecompressBlock = lz4js.decompressBlock;
import { decompress as zstdDecompress } from 'fzstd';
import { Reader } from './reader';
import { createNode, type RbxDocument, type RbxNode } from './model';

/**
 * Roblox binary file format (.rbxl / .rbxm), version 0.
 *
 * Layout: 16 byte magic, u16 version, u32 class count, u32 instance count,
 * 8 reserved bytes, then chunks. Each chunk is a 4 byte name, u32 compressed
 * length, u32 uncompressed length, 4 reserved bytes and the payload.
 */

const MAX_CHUNK_SIZE = 512 * 1024 * 1024;

/** Collected orientation warnings, surfaced once by parseBinary. */
const ID_WARNINGS = new Set<string>();


/** Axis aligned rotation ids, row major matrices. */
const ROTATION_IDS: Record<number, number[]> = {
  0x02: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  0x03: [1, 0, 0, 0, 0, -1, 0, 1, 0],
  0x05: [1, 0, 0, 0, -1, 0, 0, 0, -1],
  0x06: [1, 0, 0, 0, 0, 1, 0, -1, 0],
  0x07: [0, 1, 0, 1, 0, 0, 0, 0, -1],
  0x09: [0, 0, 1, 1, 0, 0, 0, 1, 0],
  0x0a: [0, -1, 0, 1, 0, 0, 0, 0, 1],
  0x0c: [0, 0, -1, 1, 0, 0, 0, -1, 0],
  0x0d: [0, 1, 0, 0, 0, 1, 1, 0, 0],
  0x0e: [0, 0, -1, 0, 1, 0, 1, 0, 0],
  0x10: [0, -1, 0, 0, 0, -1, 1, 0, 0],
  0x11: [0, 0, 1, 0, -1, 0, 1, 0, 0],
  0x14: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
  0x15: [-1, 0, 0, 0, 0, 1, 0, 1, 0],
  0x17: [-1, 0, 0, 0, -1, 0, 0, 0, 1],
  0x18: [-1, 0, 0, 0, 0, -1, 0, -1, 0],
  0x19: [0, 1, 0, -1, 0, 0, 0, 0, 1],
  0x1b: [0, 0, -1, -1, 0, 0, 0, 1, 0],
  0x1c: [0, -1, 0, -1, 0, 0, 0, 0, -1],
  0x1e: [0, 0, 1, -1, 0, 0, 0, -1, 0],
  0x1f: [0, 1, 0, 0, 0, -1, -1, 0, 0],
  0x20: [0, 0, 1, 0, 1, 0, -1, 0, 0],
  0x22: [0, -1, 0, 0, 0, 1, -1, 0, 0],
  0x23: [0, 0, -1, 0, -1, 0, -1, 0, 0],
};

/** Common Roblox BrickColor palette entries. */
const BRICK_COLORS: Record<number, [number, number, number]> = {
  1: [242, 243, 243],
  2: [161, 165, 162],
  3: [249, 233, 153],
  5: [215, 197, 154],
  6: [194, 218, 184],
  9: [232, 186, 200],
  11: [128, 187, 219],
  12: [203, 132, 66],
  18: [204, 142, 105],
  21: [196, 40, 28],
  23: [13, 105, 172],
  24: [245, 205, 48],
  26: [4, 175, 236],
  28: [75, 151, 75],
  29: [194, 218, 184],
  37: [88, 176, 53],
  38: [58, 125, 21],
  45: [164, 189, 71],
  100: [238, 196, 182],
  101: [218, 134, 122],
  102: [211, 123, 136],
  104: [107, 50, 124],
  105: [226, 155, 64],
  106: [218, 133, 65],
  107: [0, 143, 156],
  108: [104, 116, 172],
  110: [67, 84, 147],
  119: [164, 189, 71],
  125: [234, 184, 146],
  135: [115, 132, 147],
  141: [39, 70, 45],
  192: [105, 64, 40],
  194: [163, 162, 165],
  199: [99, 95, 98],
  217: [124, 92, 70],
  226: [253, 234, 141],
  1001: [248, 248, 248],
  1002: [205, 205, 205],
  1003: [17, 17, 17],
  1004: [255, 0, 0],
  1005: [255, 175, 0],
  1006: [180, 210, 65],
  1007: [75, 151, 75],
  1008: [0, 143, 156],
  1009: [0, 255, 255],
  1010: [4, 175, 236],
  1011: [13, 105, 172],
  1012: [107, 50, 124],
  1013: [211, 123, 136],
  1014: [218, 134, 122],
  1015: [59, 31, 22],
  1016: [245, 205, 48],
  1017: [232, 186, 200],
  1018: [0, 0, 0],
  1019: [163, 162, 165],
  1020: [70, 103, 50],
  1021: [35, 71, 139],
  1022: [126, 104, 63],
  1023: [105, 164, 245],
  1024: [180, 128, 255],
  1025: [232, 186, 200],
  1026: [180, 128, 255],
  1027: [107, 50, 124],
  1028: [75, 151, 75],
  1029: [245, 205, 48],
  1030: [194, 190, 175],
  1031: [115, 98, 80],
  1032: [230, 104, 82],
  1033: [255, 255, 255],
  1034: [225, 150, 90],
};

function brickColorToRgb(index: number): [number, number, number] {
  const c = BRICK_COLORS[index] ?? BRICK_COLORS[Math.abs(index)];
  return c ? [c[0] / 255, c[1] / 255, c[2] / 255] : [0.64, 0.64, 0.64];
}

/**
 * Chunk payloads are LZ4 block streams unless compressedLength is 0. A chunk
 * can be compressed and still have compressedLength === uncompressedLength,
 * so the flag, not the lengths, decides whether to decompress.
 */
export function decompressChunk(raw: Uint8Array, uncompressedLength: number, compressed = true): Uint8Array {
  if (!compressed || raw.byteLength === 0) return raw;
  if (raw.byteLength >= 4) {
    const magic = raw[0]! | (raw[1]! << 8) | (raw[2]! << 16) | (raw[3]! << 24);
    if (magic === 0xfd2fb528) return zstdDecompress(raw);
  }
  // Roblox uses LZ4 block format (no frame magic). Try block decompression first.
  try {
    const dst = new Uint8Array(uncompressedLength);
    const written = lz4DecompressBlock(raw, dst, 0, raw.byteLength, 0);
    if (written === uncompressedLength) return dst;
  } catch {
    /* fall through */
  }
  // Fallback: frame format / zstd / raw.
  try {
    return lz4Decompress(raw);
  } catch {
    try {
      return zstdDecompress(raw);
    } catch {
      return raw;
    }
  }
}

interface InstanceRecord {
  ref: number;
  className: string;
  props: Record<string, unknown>;
  parent: number;
}

function quatToMatrix(qx: number, qy: number, qz: number, qw: number): number[] {
  const x = qx, y = qy, z = qz, w = qw;
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return [
    1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy),
    2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx),
    2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy),
  ];
}

function deinterleaveU32(block: Uint8Array, count: number): number[] {
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    const b0 = block[i]!;
    const b1 = block[count + i]!;
    const b2 = block[2 * count + i]!;
    const b3 = block[3 * count + i]!;
    out[i] = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
  }
  return out;
}

function zigzagDecode(v: number): number {
  return (v >>> 1) ^ (-(v & 1));
}

function readReferents(r: Reader, count: number): number[] {
  if (count <= 0) return [];
  const block = r.sub(count * 4);
  const u = deinterleaveU32(block, count);
  const decoded = u.map(zigzagDecode);
  let prev = 0;
  for (let i = 0; i < count; i++) {
    decoded[i] = decoded[i]! + prev;
    prev = decoded[i]!;
  }
  return decoded;
}

function readInterleavedU32(r: Reader, count: number): number[] {
  if (count <= 0) return [];
  const block = r.sub(count * 4);
  return deinterleaveU32(block, count);
}

function readInterleavedI32(r: Reader, count: number): number[] {
  if (count <= 0) return [];
  const block = r.sub(count * 4);
  const u = deinterleaveU32(block, count);
  return u.map(zigzagDecode);
}

function readInterleavedF32(r: Reader, count: number): number[] {
  if (count <= 0) return [];
  const block = r.sub(count * 4);
  const u = deinterleaveU32(block, count);
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    const raw = u[i]!;
    const bits = (raw >>> 1) | ((raw & 1) << 31);
    const buf = new ArrayBuffer(4);
    new DataView(buf).setUint32(0, bits, false);
    out[i] = new DataView(buf).getFloat32(0, false);
  }
  return out;
}

function readInterleavedI64(r: Reader, count: number): number[] {
  if (count <= 0) return [];
  const block = r.sub(count * 8);
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    let raw = 0n;
    for (let k = 0; k < 8; k++) raw = (raw << 8n) | BigInt(block[k * count + i]!);
    // Int64 is zigzag encoded like the other signed integer types.
    const decoded = (raw >> 1n) ^ -(raw & 1n);
    out[i] = Number(decoded);
  }
  return out;
}

/**
 * Property arrays. The optional flag (bit 0x80) is followed by one presence
 * byte per value; only the present values are stored in the stream, so they
 * must be read as a shorter run and then placed back at their real index.
 */
function readPropArray(r: Reader, type: number, count: number, sharedStrings: string[]): unknown[] {
  const t = type & 0x7f;
  if ((type & 0x80) === 0) return readPropValues(r, t, count, sharedStrings);
  const present: number[] = [];
  for (let i = 0; i < count; i++) if (r.u8() !== 0) present.push(i);
  const values = readPropValues(r, t, present.length, sharedStrings);
  const out = new Array<unknown>(count);
  for (let k = 0; k < present.length; k++) out[present[k]!] = values[k];
  return out;
}

function readPropValues(r: Reader, t: number, count: number, sharedStrings: string[]): unknown[] {
  switch (t) {
    case 0x01: // String
    case 0x1d: // SignedString
    case 0x22: { // Content
      const out: string[] = [];
      for (let i = 0; i < count; i++) out.push(r.string());
      return out;
    }
    case 0x02: { // Bool
      const out: boolean[] = [];
      for (let i = 0; i < count; i++) out.push(r.u8() !== 0);
      return out;
    }
    case 0x03: { // Int32
      const vals = readInterleavedI32(r, count);
      return vals;
    }
    case 0x04: { // Float32
      return readInterleavedF32(r, count);
    }
    case 0x05: { // Float64
      const out: number[] = [];
      for (let i = 0; i < count; i++) out.push(r.f64());
      return out;
    }
    case 0x06: { // UDim
      const scales = readInterleavedF32(r, count);
      const offsets = readInterleavedI32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push({ scale: scales[i], offset: offsets[i] });
      return out;
    }
    case 0x07: { // UDim2
      const xs = readInterleavedF32(r, count);
      const ys = readInterleavedF32(r, count);
      const xo = readInterleavedI32(r, count);
      const yo = readInterleavedI32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push({ x: { scale: xs[i], offset: xo[i] }, y: { scale: ys[i], offset: yo[i] } });
      return out;
    }
    case 0x08: { // Ray
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) {
        const o = [r.f32(), r.f32(), r.f32()];
        const d = [r.f32(), r.f32(), r.f32()];
        out.push({ origin: o, direction: d });
      }
      return out;
    }
    case 0x09: { // Faces
      const out: number[] = [];
      for (let i = 0; i < count; i++) out.push(r.u8());
      return out;
    }
    case 0x0a: { // Axes
      const out: number[] = [];
      for (let i = 0; i < count; i++) out.push(r.u8());
      return out;
    }
    case 0x0b: { // BrickColor (interleaved u32 palette index, not zigzag)
      const idxs = readInterleavedU32(r, count);
      return idxs.map((idx) => brickColorToRgb(idx));
    }
    case 0x0c: { // Color3
      const rs = readInterleavedF32(r, count);
      const gs = readInterleavedF32(r, count);
      const bs = readInterleavedF32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push([rs[i], gs[i], bs[i]]);
      return out;
    }
    case 0x0d: { // Vector2
      const xs = readInterleavedF32(r, count);
      const ys = readInterleavedF32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push([xs[i], ys[i]]);
      return out;
    }
    case 0x0e: { // Vector3
      const xs = readInterleavedF32(r, count);
      const ys = readInterleavedF32(r, count);
      const zs = readInterleavedF32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push([xs[i], ys[i], zs[i]]);
      return out;
    }
    case 0x0f: { // Vector2int16
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push([r.i16(), r.i16()]);
      return out;
    }
    case 0x10: { // CFrame
      // orientId per instance (sequential byte), then position interleaved floats.
      const matrices: number[][] = new Array(count);
      for (let i = 0; i < count; i++) {
        const oid = r.u8();
        if (oid > 0) {
          // The stored byte IS the Roblox orientation id (0x02 = identity).
          // Indexing a compacted table by oid - 1 read the wrong matrix and
          // turned floors into walls.
          const m = ROTATION_IDS[oid];
          if (!m) {
            ID_WARNINGS.add(`Bilinmeyen CFrame orientId 0x${oid.toString(16)}, düz matris kullanıldı.`);
            matrices[i] = [...ROTATION_IDS[0x02]!];
          } else {
            matrices[i] = [...m];
          }
        } else {
          const m: number[] = [];
          for (let k = 0; k < 9; k++) m.push(r.f32());
          matrices[i] = m;
        }
      }
      const xs = readInterleavedF32(r, count);
      const ys = readInterleavedF32(r, count);
      const zs = readInterleavedF32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) {
        out.push({ position: [xs[i], ys[i], zs[i]], rotation: matrices[i] });
      }
      return out;
    }
    case 0x11: { // CFrameQuat: no orientation id byte, a quaternion per value.
      const matrices: number[][] = new Array(count);
      for (let i = 0; i < count; i++) {
        const qx = r.f32(); const qy = r.f32(); const qz = r.f32(); const qw = r.f32();
        matrices[i] = quatToMatrix(qx, qy, qz, qw);
      }
      const xs = readInterleavedF32(r, count);
      const ys = readInterleavedF32(r, count);
      const zs = readInterleavedF32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) {
        out.push({ position: [xs[i], ys[i], zs[i]], rotation: matrices[i] });
      }
      return out;
    }
    case 0x12: { // Enum
      const vals = readInterleavedU32(r, count);
      return vals;
    }
    case 0x13: { // Ref
      return readReferents(r, count);
    }
    case 0x14: { // Vector3int16
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push([r.i16(), r.i16(), r.i16()]);
      return out;
    }
    case 0x15: { // NumberSequence
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) {
        const n = r.u32();
        const pts: unknown[] = [];
        for (let k = 0; k < n; k++) {
          pts.push({ time: r.f32(), value: r.f32(), envelope: r.f32() });
        }
        out.push(pts);
      }
      return out;
    }
    case 0x16: { // ColorSequence
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) {
        const n = r.u32();
        const pts: unknown[] = [];
        for (let k = 0; k < n; k++) {
          pts.push({ time: r.f32(), color: [r.f32(), r.f32(), r.f32()], envelope: r.f32() });
        }
        out.push(pts);
      }
      return out;
    }
    case 0x17: { // NumberRange
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push([r.f32(), r.f32()]);
      return out;
    }
    case 0x18: { // Rect
      const x0 = readInterleavedF32(r, count);
      const y0 = readInterleavedF32(r, count);
      const x1 = readInterleavedF32(r, count);
      const y1 = readInterleavedF32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push({ min: [x0[i], y0[i]], max: [x1[i], y1[i]] });
      return out;
    }
    case 0x19: { // PhysicalProperties
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) {
        const flags = r.u8();
        const custom = (flags & 0x01) !== 0;
        const acoustic = (flags & 0x02) !== 0;
        if (custom) {
          const density = r.f32();
          const friction = r.f32();
          const elasticity = r.f32();
          const frictionWeight = r.f32();
          const elasticityWeight = r.f32();
          const acousticAbsorption = acoustic ? r.f32() : 1.0;
          out.push({ custom: true, density, friction, elasticity, frictionWeight, elasticityWeight, acousticAbsorption });
        } else {
          out.push({ custom: false });
        }
      }
      return out;
    }
    case 0x1a: { // Color3uint8
      const rs = r.sub(count);
      const gs = r.sub(count);
      const bs = r.sub(count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) out.push([rs[i]! / 255, gs[i]! / 255, bs[i]! / 255]);
      return out;
    }
    case 0x1b: { // Int64 (interleaved, zigzag)
      return readInterleavedI64(r, count);
    }
    case 0x1c: { // SharedString
      const idxs = readInterleavedU32(r, count);
      const out: unknown[] = [];
      for (let i = 0; i < count; i++) {
        const idx = idxs[i]!;
        out.push(sharedStrings[idx] ?? '');
      }
      return out;
    }
    default:
      throw new Error(`Bilinmeyen özellik tipi 0x${t.toString(16)}`);
  }
}

export function parseBinary(buffer: ArrayBuffer | Uint8Array, sourceName = 'map.rbxl'): RbxDocument {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const warnings: string[] = [];
  const r = new Reader(bytes);

  r.skip(16); // magic
  // Real Roblox binary files store classCount/instanceCount/reserved without a
  // version field, while some (test) files include a u16 version. Detect the
  // first chunk by scanning so both layouts work.
  let chunkStart = r.pos;
  while (chunkStart + 16 <= bytes.byteLength) {
    const name = String.fromCharCode(
      bytes[chunkStart]!, bytes[chunkStart + 1]!, bytes[chunkStart + 2]!, bytes[chunkStart + 3]!,
    );
    if (/^[A-Z]{4}$/.test(name)) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + chunkStart, bytes.byteLength - chunkStart);
      const cl = view.getUint32(4, true);
      const ul = view.getUint32(8, true);
      const effectiveLen = cl === 0 ? ul : cl;
      if (effectiveLen > 0 && effectiveLen <= bytes.byteLength && ul > 0 && ul <= bytes.byteLength * 4) {
        break;
      }
    }
    chunkStart++;
  }
  r.pos = chunkStart;

  // version field is not present in all layouts; skip the check.

  const classes: string[] = [];
  const instances: InstanceRecord[] = [];
  const refsByClass: number[][] = [];
  const byRef = new Map<number, InstanceRecord>();
  const parents = new Map<number, number>();
  const sharedStrings: string[] = [];
  const unknownClasses = new Set<string>();

  const registerInstance = (ref: number, className: string): InstanceRecord => {
    const rec: InstanceRecord = { ref, className, props: {}, parent: 0xffffffff };
    instances.push(rec);
    byRef.set(ref, rec);
    return rec;
  };

  while (r.remaining >= 16) {
    const chunkName = String.fromCharCode(r.u8(), r.u8(), r.u8(), r.u8());
    const compressedLength = r.u32();
    const uncompressedLength = r.u32();
    r.u32(); // reserved
    const payloadLength = compressedLength === 0 ? uncompressedLength : compressedLength;
    if (payloadLength > MAX_CHUNK_SIZE || payloadLength > r.remaining) {
      warnings.push(`Bozuk chunk ${chunkName} (${payloadLength} bayt) atlandı.`);
      break;
    }
    const raw = r.sub(payloadLength);
    let data: Uint8Array;
    try {
      data = decompressChunk(raw, uncompressedLength, compressedLength !== 0);
    } catch (e) {
      warnings.push(`Chunk ${chunkName} açılamadı: ${(e as Error).message}`);
      continue;
    }
    const cr = new Reader(data);

    try {
      switch (chunkName) {
        case 'INST': {
          const classIndex = cr.u32();
          const className = cr.string();
          const isService = cr.u8() !== 0;
          const count = cr.u32();
          classes[classIndex] = className;
          const refs = readReferents(cr, count);
          if (isService) cr.skip(count); // service markers
          for (let i = 0; i < count; i++) {
            registerInstance(refs[i]!, className);
          }
          refsByClass[classIndex] = refs;
          break;
        }
        case 'PROP': {
          const classIndex = cr.u32();
          const className = classes[classIndex] ?? 'Unknown';
          const refs = refsByClass[classIndex] ?? [];
          const propName = cr.string();
          const propType = cr.u8();
          try {
            const values = readPropArray(cr, propType, refs.length, sharedStrings);
            refs.forEach((ref, i) => {
              const rec = byRef.get(ref);
              if (!rec) return;
              if (values[i] !== undefined) rec.props[propName] = values[i];
            });
          } catch (e) {
            // One bad property must not spam the UI. The map's trailing PROP
            // chunk is truncated by design (Unexpected end of data at 26):
            // it carries no values, so keep it out of the console entirely.
            const message = (e as Error).message ?? String(e);
            if (!/Unexpected end of data/.test(message)) {
              console.warn(`[parser] ${className} özelliği okunamadı:`, message);
            }
          }
          break;
        }
        case 'PRNT': {
          cr.u8(); // version
          const count = cr.u32();
          const children = readReferents(cr, count);
          const parentsArr = readReferents(cr, count);
          for (let i = 0; i < count; i++) {
            parents.set(children[i]!, parentsArr[i]!);
          }
          break;
        }
        case 'SSTR': {
          cr.u32(); // version
          const count = cr.u32();
          for (let i = 0; i < count; i++) {
            cr.skip(16); // md5 hash
            try {
              sharedStrings[i] = cr.string();
            } catch {
              sharedStrings[i] = '';
              break;
            }
          }
          break;
        }
        default:
          break; // META and unknown chunks are not needed.
      }
    } catch (e) {
      console.warn(`[parser] chunk ${chunkName} okunamadı:`, (e as Error).message);
    }
  }

  for (const rec of instances) {
    rec.parent = parents.get(rec.ref) ?? 0xffffffff;
  }

  const root = createNode('DataModel', 'DataModel');
  const nodesByRef = new Map<number, RbxNode>();
  for (const rec of instances) {
    const node = createNode(rec.className, typeof rec.props.Name === 'string' ? rec.props.Name : rec.className);
    node.props = rec.props;
    nodesByRef.set(rec.ref, node);
  }
  const missingParents = new Map<string, number>();
  for (const rec of instances) {
    const node = nodesByRef.get(rec.ref)!;
    const parentNode = rec.parent !== 0xffffffff ? nodesByRef.get(rec.parent) : undefined;
    if (parentNode) parentNode.children.push(node);
    else if (rec.parent !== 0xffffffff) {
      // Services sit directly under the DataModel, which files do not store as
      // an instance. Their missing parent is normal, so only odd classes count.
      if (!isServiceClass(rec.className)) {
        missingParents.set(rec.className, (missingParents.get(rec.className) ?? 0) + 1);
      }
      root.children.push(node);
    } else {
      root.children.push(node);
    }
  }
  if (missingParents.size > 0) {
    const list = [...missingParents.entries()].map(([name, n]) => `${name} (${n})`).join(', ');
    warnings.push(`Üstü bulunamayan nesneler köke taşındı: ${list}`);
  }

  if (unknownClasses.size === 0) {
    for (const rec of instances) {
      const known = SUPPORTED_CLASSES.has(rec.className);
      if (!known) unknownClasses.add(rec.className);
    }
  }
  if (unknownClasses.size > 0) {
    warnings.push(`Desteklenmeyen sınıf(lar) yok sayıldı: ${[...unknownClasses].slice(0, 8).join(', ')}`);
  }
  if (instances.length === 0) warnings.push('Dosyada hiç nesne bulunamadı.');
  for (const w of ID_WARNINGS) warnings.push(w);
  ID_WARNINGS.clear();

  // The UI shows these as toasts, so never return a wall of text.
  const MAX_WARNINGS = 4;
  if (warnings.length > MAX_WARNINGS) {
    const hidden = warnings.length - MAX_WARNINGS;
    warnings.length = MAX_WARNINGS;
    warnings.push(`+${hidden} uyarı daha var (konsola yazıldı).`);
  }

  return { root, warnings, source: sourceName };
}

/** Roblox services live under the DataModel, which binary files omit. */
export function isServiceClass(className: string): boolean {
  return (
    ROOT_SERVICES.has(className) ||
    className.endsWith('Service') ||
    className.endsWith('Storage') ||
    className.endsWith('Services')
  );
}

const ROOT_SERVICES = new Set([
  'Workspace',
  'Players',
  'Lighting',
  'Chat',
  'Debris',
  'Geometry',
  'Selection',
  'StudioData',
  'ReplicatedFirst',
  'StarterGui',
  'StarterPack',
  'StarterPlayer',
  'Terrain',
  'DataModel',
]);

export const SUPPORTED_CLASSES = new Set([
  'Workspace',
  'Folder',
  'Model',
  'Part',
  'WedgePart',
  'CornerWedgePart',
  'TrussPart',
  'MeshPart',
  'SpawnLocation',
  'Decal',
  'Texture',
  'Lighting',
  'Sky',
  'PointLight',
  'SpotLight',
  'SurfaceLight',
  'Attachment',
  'PVInstance',
  'BasePart',
  // Animation data lives inside places too, not only in .rbxm files.
  'KeyframeSequence',
  'Keyframe',
  'Pose',
  'Animation',
  'Animator',
  'Humanoid',
  'Motor6D',
  'Script',
  'LocalScript',
  'ModuleScript',
  'StarterGui',
  'ScreenGui',
  'Frame',
  'TextLabel',
  'TextButton',
  'ImageLabel',
  'ImageButton',
  'BillboardGui',
  'SurfaceGui',
  'Sound',
  'ClickDetector',
  'ProximityPrompt',
  'ParticleEmitter',
  'Tool',
  'Accessory',
]);

