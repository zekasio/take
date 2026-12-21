import { decompress as lz4Decompress } from 'lz4js';
import { decompress as zstdDecompress } from 'fzstd';
import { Reader } from './reader';
import { createNode, type CFrameValue, type RbxDocument, type RbxNode } from './model';

/**
 * Roblox binary file format (.rbxl / .rbxm), version 0.
 *
 * Layout: 16 byte magic, u16 version, u32 class count, u32 instance count,
 * 8 reserved bytes, then chunks. Each chunk is a 4 byte name, u32 compressed
 * length, u32 uncompressed length, 4 reserved bytes and the payload.
 */

const MAX_CHUNK_SIZE = 512 * 1024 * 1024;

const TYPE = {
  String: 0x01,
  Bool: 0x02,
  Int32: 0x03,
  Float32: 0x04,
  Float64: 0x05,
  UDim: 0x06,
  UDim2: 0x07,
  Ray: 0x08,
  Faces: 0x09,
  Axes: 0x0a,
  BrickColor: 0x0b,
  Color3: 0x0c,
  Vector2: 0x0d,
  Vector3: 0x0e,
  Vector2int16: 0x0f,
  CFrame: 0x10,
  Quaternion: 0x11,
  Enum: 0x12,
  Ref: 0x13,
  Vector3int16: 0x14,
  NumberSequence: 0x15,
  ColorSequence: 0x16,
  NumberRange: 0x17,
  Rect: 0x18,
  PhysicalProperties: 0x19,
  Color3uint8: 0x1a,
  Int64: 0x1b,
  SharedString: 0x1c,
} as const;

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

export function decompressChunk(raw: Uint8Array, uncompressedLength: number): Uint8Array {
  if (raw.byteLength === uncompressedLength) return raw;
  if (raw.byteLength >= 4) {
    const magic = raw[0]! | (raw[1]! << 8) | (raw[2]! << 16) | (raw[3]! << 24);
    if (magic === 0xfd2fb528) return zstdDecompress(raw);
    if (magic === 0x184d2204) return lz4Decompress(raw);
  }
  // Unknown compression. Try LZ4, then ZSTD, then raw.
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

interface PropMeta {
  name: string;
  type: number;
}

interface InstanceRecord {
  ref: number;
  className: string;
  props: Record<string, unknown>;
  parent: number;
}

export function parseBinary(buffer: ArrayBuffer | Uint8Array, sourceName = 'map.rbxl'): RbxDocument {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const warnings: string[] = [];
  const r = new Reader(bytes);

  r.skip(16); // magic
  const version = r.u16();
  const classCount = r.u32();
  r.u32(); // instance count
  r.skip(8);

  if (version > 4) warnings.push(`Bilinmeyen dosya sürümü: ${version}. Yine de okunuyor.`);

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
      data = decompressChunk(raw, uncompressedLength);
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
          cr.u8(); // service marker
          const count = cr.u32();
          classes[classIndex] = className;
          const refs: number[] = [];
          for (let i = 0; i < count; i++) {
            const ref = cr.u32();
            refs.push(ref);
            registerInstance(ref, className);
          }
          refsByClass[classIndex] = refs;
          break;
        }
        case 'PROP': {
          const classIndex = cr.u32();
          const className = classes[classIndex] ?? 'Unknown';
          const refs = refsByClass[classIndex] ?? [];
          const metas: PropMeta[] = [];
          for (;;) {
            const name = cr.string();
            const type = cr.u8();
            if (!name || type === 0) break;
            metas.push({ name, type });
          }
          const values: unknown[] = new Array(metas.length);
          const order: number[] = [];
          const groups = new Map<number, number[]>();
          metas.forEach((m, i) => {
            let g = groups.get(m.type);
            if (!g) {
              g = [];
              groups.set(m.type, g);
              order.push(m.type);
            }
            g.push(i);
          });
          try {
            for (const type of order) {
              for (const i of groups.get(type)!) {
                values[i] = readValue(cr, type, sharedStrings);
              }
            }
          } catch (e) {
            warnings.push(`${className} özellikleri kısmen okundu: ${(e as Error).message}`);
          }
          refs.forEach((ref, i) => {
            const rec = byRef.get(ref);
            if (!rec) return;
            metas.forEach((m, idx) => {
              if (values[idx] !== undefined) rec.props[m.name] = values[idx];
            });
            if (i === refs.length - 1 && unknownClasses.has(className)) {
              warnings.push(`${className} sınıfı desteklenmiyor, atlandı.`);
            }
          });
          break;
        }
        case 'PRNT': {
          cr.u8(); // version
          const count = cr.u32();
          for (let i = 0; i < count; i++) {
            const child = cr.u32();
            const parent = cr.u32();
            parents.set(child, parent);
          }
          break;
        }
        case 'SSTR': {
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
      warnings.push(`Chunk ${chunkName} okunamadı: ${(e as Error).message}`);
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
  for (const rec of instances) {
    const node = nodesByRef.get(rec.ref)!;
    const parentNode = rec.parent !== 0xffffffff ? nodesByRef.get(rec.parent) : undefined;
    if (parentNode) parentNode.children.push(node);
    else if (rec.parent !== 0xffffffff) {
      warnings.push(`${rec.className} için üst nesne bulunamadı, köke taşındı.`);
      root.children.push(node);
    } else {
      root.children.push(node);
    }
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

  void classCount;
  return { root, warnings, source: sourceName };
}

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
]);

function readValue(r: Reader, type: number, sharedStrings: string[]): unknown {
  switch (type) {
    case TYPE.String:
      return r.string();
    case TYPE.Bool:
      return r.u8() !== 0;
    case TYPE.Int32:
      return r.i32();
    case TYPE.Float32:
      return r.f32();
    case TYPE.Float64:
      return r.f64();
    case TYPE.UDim:
      return { scale: r.f32(), offset: r.i32() };
    case TYPE.UDim2:
      return {
        x: { scale: r.f32(), offset: r.i32() },
        y: { scale: r.f32(), offset: r.i32() },
      };
    case TYPE.Ray:
      return {
        origin: [r.f32(), r.f32(), r.f32()],
        direction: [r.f32(), r.f32(), r.f32()],
      };
    case TYPE.Faces:
      return r.u8();
    case TYPE.Axes:
      return r.u8();
    case TYPE.BrickColor:
      return brickColorToRgb(r.i32());
    case TYPE.Color3:
      return [r.f32(), r.f32(), r.f32()];
    case TYPE.Vector2:
      return [r.f32(), r.f32()];
    case TYPE.Vector3:
      return [r.f32(), r.f32(), r.f32()];
    case TYPE.Vector2int16:
      return [r.i16(), r.i16()];
    case TYPE.Vector3int16:
      return [r.i16(), r.i16(), r.i16()];
    case TYPE.CFrame: {
      const id = r.u8();
      let rotation: number[];
      if (id === 0) {
        rotation = [];
        for (let i = 0; i < 9; i++) rotation.push(r.f32());
      } else {
        rotation = ROTATION_IDS[id] ?? [...ROTATION_IDS[0x02]!];
      }
      const position: [number, number, number] = [r.f32(), r.f32(), r.f32()];
      return { position, rotation } satisfies CFrameValue;
    }
    case TYPE.Quaternion:
      return [r.f32(), r.f32(), r.f32(), r.f32()];
    case TYPE.Enum:
      return r.u32();
    case TYPE.Ref:
      return r.u32();
    case TYPE.NumberSequence: {
      const count = r.u32();
      const points: Array<{ time: number; value: number; envelope: number }> = [];
      for (let i = 0; i < count; i++) {
        points.push({ time: r.f32(), value: r.f32(), envelope: r.u8() });
      }
      return points;
    }
    case TYPE.ColorSequence: {
      const count = r.u32();
      const points: Array<{ time: number; color: [number, number, number]; envelope: number }> = [];
      for (let i = 0; i < count; i++) {
        points.push({
          time: r.f32(),
          color: [r.f32(), r.f32(), r.f32()],
          envelope: r.f32(),
        });
      }
      return points;
    }
    case TYPE.NumberRange:
      return [r.f32(), r.f32()];
    case TYPE.Rect: {
      const read = (): number => {
        const kind = r.u8();
        return kind === 0 ? r.f32() : r.i32();
      };
      return { min: [read(), read()], max: [read(), read()] };
    }
    case TYPE.PhysicalProperties: {
      const custom = r.u8();
      if (custom) {
        return {
          custom: true,
          density: r.f32(),
          friction: r.f32(),
          elasticity: r.f32(),
          frictionWeight: r.f32(),
          elasticityWeight: r.f32(),
        };
      }
      return { custom: false, enum: r.u32() };
    }
    case TYPE.Color3uint8:
      return [r.u8() / 255, r.u8() / 255, r.u8() / 255];
    case TYPE.Int64:
      return r.i64();
    case TYPE.SharedString:
      return sharedStrings[r.u32()] ?? '';
    default:
      throw new Error(`Bilinmeyen özellik tipi 0x${type.toString(16)}`);
  }
}
