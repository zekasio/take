import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { extractRbxAssetIds } from '../api/_lib';
import { parseAccessoryRbxm } from '../api/_rbxm';

function u32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function str(value: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(value));
  return [...u32(bytes.length), ...bytes];
}

function chunk(name: string, payload: number[]): number[] {
  return [
    ...Array.from(new TextEncoder().encode(name.padEnd(4, ' ').slice(0, 4))),
    ...u32(0), // comp = 0 => stored raw
    ...u32(payload.length), // uncomp
    ...u32(0), // reserved
    ...payload,
  ];
}

function inst(classId: number, className: string): number[] {
  return [...u32(classId), ...str(className)];
}

function prop(classId: number, propName: string, type: number, value: number[]): number[] {
  return [...u32(classId), ...str(propName), type, ...value];
}

function buildRbxm(chunks: number[][]): Buffer {
  const header = new Array(32).fill(0);
  const body: number[] = [];
  for (const c of chunks) body.push(...c);
  return Buffer.from([...header, ...body]);
}

describe('extractRbxAssetIds', () => {
  it('extracts rbxassetid references', () => {
    const buf = Buffer.from('foo rbxassetid://12345 bar rbxassetid://67890');
    expect(extractRbxAssetIds(buf)).toEqual(['12345', '67890']);
  });

  it('extracts http roblox asset urls', () => {
    const buf = Buffer.from('tex http://www.roblox.com/asset/?id=12274673500 and https://roblox.com/asset?id=999');
    const ids = extractRbxAssetIds(buf);
    expect(ids).toContain('12274673500');
    expect(ids).toContain('999');
  });

  it('deduplicates ids', () => {
    const buf = Buffer.from('rbxassetid://111 rbxassetid://111');
    expect(extractRbxAssetIds(buf)).toEqual(['111']);
  });

  it('returns empty when no ids present', () => {
    expect(extractRbxAssetIds(Buffer.from('nothing here'))).toEqual([]);
  });
});

describe('parseAccessoryRbxm', () => {
  it('returns nulls for an empty buffer', async () => {
    const info = await parseAccessoryRbxm(Buffer.alloc(32));
    expect(info.handleCFrame).toBeNull();
    expect(info.handleColor).toBeNull();
    expect(info.meshScale).toBeNull();
    expect(info.attachmentPoint).toBeNull();
    expect(info.attachmentCFrame).toBeNull();
  });

  it('parses Part CFrame, color, SpecialMesh scale and Attachment', async () => {
    const cframeValue = [0x01, ...new Array(12).fill(0)]; // flag 1 => identity rot, zero pos
    const buffer = buildRbxm([
      chunk('INST', inst(0, 'Part')),
      chunk('INST', inst(1, 'SpecialMesh')),
      chunk('INST', inst(2, 'Attachment')),
      chunk('PROP', prop(0, 'CFrame', 0x10, cframeValue)),
      chunk('PROP', prop(0, 'Color3uint8', 0x1a, [255, 128, 0])),
      chunk('PROP', prop(1, 'Scale', 0x0e, new Array(12).fill(0))),
      chunk('PROP', prop(2, 'Name', 0x01, str('HatAttachment'))),
      chunk('PROP', prop(2, 'CFrame', 0x10, [0x01, ...new Array(12).fill(0)])),
    ]);
    const info = await parseAccessoryRbxm(buffer);
    expect(info.handleCFrame).not.toBeNull();
    expect(info.handleCFrame!.length).toBe(12);
    expect(info.handleColor).toEqual([255, 128, 0]);
    expect(info.meshScale).not.toBeNull();
    expect(info.meshScale!.length).toBe(3);
    expect(info.attachmentPoint).toBe('HatAttachment');
    expect(info.attachmentCFrame).not.toBeNull();
    expect(info.attachmentCFrame!.length).toBe(12);
  });
});