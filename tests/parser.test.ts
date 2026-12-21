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

function buildBinaryMap(): Uint8Array {
  const header = [
    ...Array.from(new TextEncoder().encode('<roblox!')),
    0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, // 16 byte magic
    ...u32(0).slice(0, 2), // version u16
    ...u32(2), // class count
    ...u32(2), // instance count
    ...u32(0),
    ...u32(0),
  ];

  const instWorkspace = [...u32(0), ...str('Workspace'), 0, ...u32(1), ...u32(2)];
  const instPart = [...u32(1), ...str('Part'), 0, ...u32(1), ...u32(1)];

  const propWorkspace = [...u32(0), ...str('Name'), 0x01, ...u32(0), 0, ...str('Workspace')];

  const propPart = [
    ...u32(1),
    ...str('Name'), 0x01,
    ...str('CFrame'), 0x10,
    ...str('size'), 0x0e,
    ...str('Color3uint8'), 0x1a,
    ...str('CanCollide'), 0x02,
    ...str('Anchored'), 0x02,
    ...str('Transparency'), 0x04,
    ...str('Material'), 0x12,
    ...u32(0),
    0,
    // Values grouped by type: String, CFrame, Vector3, Color3uint8, Bool, Float32, Enum.
    ...str('TestPart'),
    0x02, ...f32(10), ...f32(5), ...f32(-3),
    ...f32(4), ...f32(2), ...f32(6),
    255, 0, 0,
    1,
    1,
    ...f32(0.25),
    ...u32(256),
  ];

  const prnt = [0, ...u32(2), ...u32(1), ...u32(2), ...u32(2), ...u32(0xffffffff)];

  return new Uint8Array([
    ...header,
    ...chunk('INST', instWorkspace),
    ...chunk('INST', instPart),
    ...chunk('PROP', propWorkspace),
    ...chunk('PROP', propPart),
    ...chunk('PRNT', prnt),
  ]);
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
    expect(ramp?.decal?.face).toBe('back');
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
