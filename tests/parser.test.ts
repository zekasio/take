import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentToMap, parseBinary, parseMapFile, parseXmlDocument } from '../src/parser';

function u32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function str(value: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(value));
  return [...u32(bytes.length), ...bytes];
}

function f32(value: number): number[] {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, true);
  return Array.from(new Uint8Array(buf));
}

function chunk(name: string, payload: number[]): number[] {
  return [
    ...[...name].map((c) => c.charCodeAt(0)),
    ...u32(0), // compressed length 0 = stored raw
    ...u32(payload.length),
    ...u32(0),
    ...payload,
  ];
}

function u16(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

function interleaveF32(values: number[]): number[] {
  const count = values.length;
  const raws = values.map((v) => {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, v, false);
    const bits = new DataView(buf).getUint32(0, false);
    return ((bits & 0x7fffffff) << 1) | (bits >>> 31);
  });
  const out = new Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = raws[i]!;
    out[i] = (r >>> 24) & 0xff;
    out[count + i] = (r >>> 16) & 0xff;
    out[2 * count + i] = (r >>> 8) & 0xff;
    out[3 * count + i] = r & 0xff;
  }
  return out;
}

function interleaveI32(values: number[]): number[] {
  const count = values.length;
  const zig = values.map((v) => ((v << 1) ^ (v >> 31)) >>> 0);
  const out = new Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = zig[i]!;
    out[i] = (r >>> 24) & 0xff;
    out[count + i] = (r >>> 16) & 0xff;
    out[2 * count + i] = (r >>> 8) & 0xff;
    out[3 * count + i] = r & 0xff;
  }
  return out;
}

function interleaveU32(values: number[]): number[] {
  const count = values.length;
  const out = new Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = values[i]! >>> 0;
    out[i] = (r >>> 24) & 0xff;
    out[count + i] = (r >>> 16) & 0xff;
    out[2 * count + i] = (r >>> 8) & 0xff;
    out[3 * count + i] = r & 0xff;
  }
  return out;
}

function buildBinaryMap(): Uint8Array {
  const header = [
    ...Array.from(new TextEncoder().encode('<roblox!')),
    0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
    ...u16(0),
    ...u32(2),
    ...u32(2),
    ...u32(0),
    ...u32(0),
  ];

  const instWorkspace = [...u32(0), ...str('Workspace'), 0, ...u32(1), ...interleaveI32([0])];
  const instPart = [...u32(1), ...str('Part'), 0, ...u32(1), ...interleaveI32([1])];

  const propWorkspace = [...u32(0), ...str('Name'), 0x01, ...str('Workspace')];

  const props: number[][] = [];
  const addProp = (classIdx: number, name: string, type: number, payload: number[]) => {
    props.push([...u32(classIdx), ...str(name), type, ...payload]);
  };

  addProp(1, 'Name', 0x01, [...str('TestPart')]);
  addProp(1, 'CFrame', 0x10, [
    0,
    ...f32(1), ...f32(0), ...f32(0),
    ...f32(0), ...f32(1), ...f32(0),
    ...f32(0), ...f32(0), ...f32(1),
    ...interleaveF32([10]), ...interleaveF32([5]), ...interleaveF32([-3]),
  ]);
  addProp(1, 'size', 0x0e, [...interleaveF32([4]), ...interleaveF32([2]), ...interleaveF32([6])]);
  addProp(1, 'Color3uint8', 0x1a, [255, 0, 0]);
  addProp(1, 'CanCollide', 0x02, [1]);
  addProp(1, 'Anchored', 0x02, [1]);
  addProp(1, 'Transparency', 0x04, [...interleaveF32([0.25])]);
  addProp(1, 'Material', 0x12, [...interleaveU32([256])]);

  const ch = interleaveI32([0, 1]);
  const pa = interleaveI32([-1, 1]);
  const prnt = [0, ...u32(2), ...ch, ...pa];

  const chunks = [
    ...chunk('INST', instWorkspace),
    ...chunk('INST', instPart),
    ...chunk('PROP', propWorkspace),
    ...props.map((p) => chunk('PROP', p)).flat(),
    ...chunk('PRNT', prnt),
  ];

  return new Uint8Array([...header, ...chunks]);
}

describe('XML .rbxlx parser', () => {
  const xml = readFileSync(resolve(process.cwd(), 'public/maps/mini.rbxlx'), 'utf8');
  const doc = parseXmlDocument(xml, 'mini.rbxlx');
  const map = documentToMap(doc);

  it('reads the instance tree', () => {
    const workspace = doc.root.children.find((c) => c.className === 'Workspace');
    expect(workspace).toBeTruthy();
    expect(workspace!.children.some((c) => c.className === 'Part')).toBe(true);
    expect(workspace!.children.some((c) => c.className === 'Model')).toBe(true);
  });

  it('converts parts with size, color and rotation', () => {
    const baseplate = map.parts.find((p) => p.name === 'Baseplate');
    expect(baseplate).toBeTruthy();
    expect(baseplate!.size).toEqual([120, 2, 120]);
    expect(baseplate!.canCollide).toBe(true);
    expect(baseplate!.rotation).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(map.parts.some((p) => p.shape === 'wedge' && p.name === 'Ramp')).toBe(true);
    expect(map.parts.some((p) => p.shape === 'truss')).toBe(true);
  });

  it('finds spawns, decals and lights', () => {
    expect(map.spawns.length).toBe(2);
    const ramp = map.parts.find((p) => p.name === 'Ramp');
    expect(ramp?.decals?.[0]?.face).toBe('back');
    expect(map.lights.length).toBe(1);
    expect(map.lighting.fogEnd).toBe(900);
  });

  it('parses the file through the generic entry point', () => {
    const bytes = readFileSync(resolve(process.cwd(), 'public/maps/mini.rbxlx'));
    const parsed = parseMapFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 'mini.rbxlx');
    expect(parsed.parts.length).toBe(map.parts.length);
  });
});

describe('binary .rbxl parser', () => {
  const bytes = buildBinaryMap();

  it('reads chunks, properties and parents', () => {
    const doc = parseBinary(bytes, 'test.rbxl');
    const workspace = doc.root.children.find((c) => c.className === 'Workspace');
    expect(workspace).toBeTruthy();
    expect(workspace!.children.length).toBe(1);
    const part = workspace!.children[0]!;
    expect(part.className).toBe('Part');
    expect(part.name).toBe('TestPart');
    const cf = part.props.CFrame as { position: number[]; rotation: number[] };
    expect(cf.position).toEqual([10, 5, -3]);
    expect(cf.rotation).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(part.props.size).toEqual([4, 2, 6]);
    expect(part.props.CanCollide).toBe(true);
    expect(part.props.Transparency).toBeCloseTo(0.25);
    expect(part.props.Material).toBe(256);
  });

  it('produces a usable map', () => {
    const map = documentToMap(parseBinary(bytes, 'test.rbxl'));
    expect(map.parts.length).toBe(1);
    expect(map.parts[0]!.name).toBe('TestPart');
    expect(map.parts[0]!.shape).toBe('box');
    expect(map.spawns.length).toBe(1); // fallback spawn
  });

  it('does not throw on an empty or broken file', () => {
    const empty = new Uint8Array(64);
    expect(() => parseBinary(empty, 'broken.rbxl')).not.toThrow();
  });
});
