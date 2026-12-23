import { describe, expect, it } from 'vitest';
import { createNode } from '../src/parser/model';
import { documentToMap, parseBinary } from '../src/parser';
import { applyGradient, applyLayout, proxyUrl, udim2ToCss } from '../src/ui/startergui';
import type { RbxDocument, RbxNode } from '../src/parser/model';

function u32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function str(value: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(value));
  return [...u32(bytes.length), ...bytes];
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

function interleaveI32(values: number[]): number[] {
  return interleaveU32(values.map((v) => ((v << 1) ^ (v >> 31)) >>> 0));
}

function chunk(name: string, payload: number[]): number[] {
  return [
    ...[...name].map((c) => c.charCodeAt(0)),
    ...u32(0),
    ...u32(payload.length),
    ...u32(0),
    ...payload,
  ];
}

/** One Part whose CFrame orientation byte and BrickColor are chosen by the test. */
function buildPartFile(orientId: number, brickColor: number): Uint8Array {
  const header = [
    ...Array.from(new TextEncoder().encode('<roblox!')),
    0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
    0, 0,
    ...u32(2),
    ...u32(2),
    ...u32(0),
    ...u32(0),
  ];
  const instWorkspace = [...u32(0), ...str('Workspace'), 0, ...u32(1), ...interleaveI32([0])];
  const instPart = [...u32(1), ...str('Part'), 0, ...u32(1), ...interleaveI32([1])];
  const propWorkspace = [...u32(0), ...str('Name'), 0x01, ...str('Workspace')];
  const props: number[][] = [];
  const addProp = (name: string, type: number, payload: number[]): void => {
    props.push([...u32(1), ...str(name), type, ...payload]);
  };
  addProp('Name', 0x01, [...str('Floor')]);
  addProp('CFrame', 0x10, [
    orientId,
    ...interleaveF32([0]),
    ...interleaveF32([0]),
    ...interleaveF32([0]),
  ]);
  addProp('size', 0x0e, [...interleaveF32([4]), ...interleaveF32([1]), ...interleaveF32([4])]);
  addProp('BrickColor', 0x0b, [...interleaveU32([brickColor])]);
  const ch = interleaveI32([0, 1]);
  const pa = interleaveI32([-1, 1]);
  const prnt = [0, ...u32(2), ...ch, ...pa];
  return new Uint8Array([
    ...header,
    ...chunk('INST', instWorkspace),
    ...chunk('INST', instPart),
    ...chunk('PROP', propWorkspace),
    ...props.map((p) => chunk('PROP', p)).flat(),
    ...chunk('PRNT', prnt),
  ]);
}

describe('binary parser orientation and colour', () => {
  it('reads orient id 0x02 as the identity matrix (floors stay flat)', () => {
    const doc = parseBinary(buildPartFile(0x02, 21), 'test.rbxl');
    const part = doc.root.children.find((c) => c.className === 'Workspace')!.children[0]!;
    const cf = (part.props as any).CFrame;
    expect(cf.rotation).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const map = documentToMap(doc);
    const floor = map.parts[0]!;
    // Surface normal must point up, not sideways.
    const normal = [floor.rotation[1], floor.rotation[4], floor.rotation[7]];
    expect(normal[1]).toBeCloseTo(1);
  });

  it('does not shift the orient table: 0x03 is the 90 degree X matrix', () => {
    const doc = parseBinary(buildPartFile(0x03, 21), 'test.rbxl');
    const part = doc.root.children.find((c) => c.className === 'Workspace')!.children[0]!;
    expect((part.props as any).CFrame.rotation).toEqual([1, 0, 0, 0, 0, -1, 0, 1, 0]);
  });

  it('reads BrickColor as an unsigned palette index', () => {
    const doc = parseBinary(buildPartFile(0x02, 21), 'test.rbxl');
    const map = documentToMap(doc);
    // BrickColor 21 = Bright red (196, 40, 28).
    const color = map.parts[0]!.color;
    expect((color >> 16) & 0xff).toBe(196);
    expect((color >> 8) & 0xff).toBe(40);
    expect(color & 0xff).toBe(28);
  });
});

describe('map class handling', () => {
  const buildDoc = (): RbxDocument => {
    const root = createNode('DataModel');
    const workspace = createNode('Workspace');
    root.children.push(workspace);
    const makePart = (className: string, name: string): RbxNode => {
      const part = createNode(className, name);
      part.props = {
        CFrame: { position: [0, 1, 0], rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
        size: [4, 1, 4],
        Color3uint8: [1, 0, 0],
        CanCollide: true,
      };
      workspace.children.push(part);
      return part;
    };
    makePart('Seat', 'Chair');
    makePart('VehicleSeat', 'DriverSeat');
    makePart('NegateOperation', 'Hole');
    const wall = makePart('Part', 'Wall');
    for (const face of [5, 2]) {
      const decal = createNode('Decal', `Decal${face}`);
      decal.props = { Texture: 'rbxassetid://12345', Face: face, Color3: [1, 1, 1] };
      wall.children.push(decal);
    }
    return { root, warnings: [], source: 'test' };
  };

  it('draws seats and drops negate parts', () => {
    const map = documentToMap(buildDoc());
    expect(map.parts.some((p) => p.isSeat && p.name === 'Chair')).toBe(true);
    expect(map.parts.some((p) => p.className === 'VehicleSeat')).toBe(true);
    expect(map.parts.some((p) => p.className === 'NegateOperation')).toBe(false);
  });

  it('keeps every decal on a part, one per face', () => {
    const map = documentToMap(buildDoc());
    const wall = map.parts.find((p) => p.name === 'Wall')!;
    expect(wall.decals?.length).toBe(2);
    expect(wall.decals?.map((d) => d.face).sort()).toEqual(['back', 'front']);
  });
});

describe('StarterGui helpers', () => {
  it('sends Roblox URLs through the asset proxy', () => {
    expect(proxyUrl('rbxassetid://987')).toBe('/api/roblox-asset?id=987');
    expect(proxyUrl('https://www.roblox.com/asset/?id=555')).toBe('/api/roblox-asset?id=555');
    expect(proxyUrl('https://example.com/a.png')).toBeNull();
  });

  it('turns a ColorSequence into a gradient without touching transform', () => {
    const el = { style: {} as CSSStyleDeclaration } as unknown as HTMLElement;
    el.style.transform = 'translate(-50%, -50%)';
    const node = createNode('Frame');
    const gradient = createNode('UIGradient');
    gradient.props = {
      Rotation: 0,
      Color: [
        { time: 0, color: [1, 0, 0] },
        { time: 1, color: [0, 0, 1] },
      ],
    };
    node.children.push(gradient);
    applyGradient(el, node);
    expect(el.style.backgroundImage).toContain('linear-gradient(90deg');
    expect(el.style.transform).toBe('translate(-50%, -50%)');
  });

  it('maps list alignment to the correct axis for a row', () => {
    const el = { style: {}, dataset: {} } as unknown as HTMLElement;
    const node = createNode('Frame');
    const list = createNode('UIListLayout');
    list.props = { FillDirection: 0, HorizontalAlignment: 2, VerticalAlignment: 0 };
    node.children.push(list);
    applyLayout(el, node);
    expect(el.style.flexDirection).toBe('row');
    expect(el.style.justifyContent).toBe('flex-end');
    expect(el.style.alignItems).toBe('flex-start');
  });

  it('builds mixed scale/offset sizes', () => {
    const css = udim2ToCss({ x: { scale: 0.5, offset: 10 }, y: { scale: 0, offset: 40 } }, {
      x: { scale: 0.25, offset: 0 },
      y: { scale: 0, offset: 32 },
    });
    expect(css.width).toBe('25%');
    expect(css.height).toBe('32px');
    expect(css.left).toBe('calc(50% + 10px)');
  });
});
