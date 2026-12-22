
async function decompressChunks(buffer: Buffer): Promise<Array<{ name: string; data: Buffer }>> {
  const lz4: any = await import('lz4js');
  const out: Array<{ name: string; data: Buffer }> = [];
  let o = 32;
  while (o + 16 <= buffer.length) {
    const name = buffer.subarray(o, o + 4).toString('latin1');
    const comp = buffer.readUInt32LE(o + 4);
    const uncomp = buffer.readUInt32LE(o + 8);
    // comp === 0 means the chunk is stored raw (size given by uncomp).
    const stored = comp === 0 ? uncomp : comp;
    const data = buffer.subarray(o + 16, o + 16 + stored);
    o += 16 + stored;
    if (name.startsWith('END')) break;
    let decoded: Buffer;
    if (comp === 0) {
      decoded = Buffer.from(data);
    } else if (uncomp > 0) {
      const arr = new Uint8Array(uncomp);
      lz4.decompressBlock(data, arr, 0, data.length, 0);
      decoded = Buffer.from(arr);
    } else {
      decoded = Buffer.from(data);
    }
    out.push({ name, data: decoded });
  }
  return out;
}

function readString(buf: Buffer, start: number): { value: string; next: number } {
  const len = buf.readUInt32LE(start);
  const value = buf.subarray(start + 4, start + 4 + len).toString('utf8');
  return { value, next: start + 4 + len };
}

function robloxFLoatToNumber(buf: Buffer, offset: number): number {
  const bits = buf.readUInt32BE(offset);
  const sign = bits & 1;
  const exponent = (bits >> 24) & 0xff;
  const mantissa = (bits >> 1) & 0x7fffff;
  const standardBits = (sign << 31) | (exponent << 23) | mantissa;
  const out = Buffer.alloc(4);
  out.writeUInt32LE(standardBits >>> 0, 0);
  return out.readFloatLE(0);
}

function decodeVector3(buf: Buffer, offset = 0): [number, number, number] | null {
  if (offset + 12 > buf.length) return null;
  return [
    robloxFLoatToNumber(buf, offset),
    robloxFLoatToNumber(buf, offset + 4),
    robloxFLoatToNumber(buf, offset + 8),
  ];
}

function matrixFromId(i: number): number[] {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  i = i - 1;
  if (i >= 35) return m;
  if (Math.floor(i / 6) % 3 === i % 3) return m;
  m[Math.floor(i / 6) % 3 * 3] = 1 - Math.floor(i / 18) * 2;
  m[(i % 6) % 3 * 3 + 1] = 1 - Math.floor((i % 6) / 3) * 2;
  m[2] = m[3] * m[7] - m[4] * m[6];
  m[5] = m[6] * m[1] - m[7] * m[0];
  m[8] = m[0] * m[4] - m[1] * m[3];
  // If the result is all zeros (invalid id), fall back to identity.
  if (m.every((x) => x === 0)) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return m;
}

function decodeCFrame(buf: Buffer): number[] | null {
  if (buf.length < 2) return null;
  const flag = buf[0];
  if (flag === 0) {
    // Full CFrame: 9 rotation floats (little-endian standard) + 3 position floats (Roblox format, big-endian).
    if (buf.length < 1 + 36 + 12) return null;
    const out: number[] = [];
    for (let i = 0; i < 9; i++) out.push(buf.readFloatLE(1 + i * 4));
    const pos = decodeVector3(buf, 1 + 36);
    if (!pos) return null;
    out.push(pos[0], pos[1], pos[2]);
    return out;
  }
  if (flag === 1) {
    // Position only, identity rotation.
    const pos = decodeVector3(buf, 1);
    if (!pos) return null;
    return [1, 0, 0, 0, 1, 0, 0, 0, 1, pos[0], pos[1], pos[2]];
  }
  // Special (short) CFrame: predefined rotation + 3 position floats.
  if (buf.length < 1 + 12) return null;
  const rotation = matrixFromId(flag);
  const pos = decodeVector3(buf, 1);
  if (!pos) return null;
  return [...rotation, pos[0], pos[1], pos[2]];
}

function decodeProp(type: number, value: Buffer): unknown {
  switch (type) {
    case 0x01: // String
      return readString(value, 0).value;
    case 0x02: // Bool
      return value[0] !== 0;
    case 0x0e: // Vector3
      return decodeVector3(value, 0);
    case 0x10: // CFrame
      return decodeCFrame(value);
    case 0x1a: // Color3uint8
      return [value[0], value[1], value[2]];
    default:
      return null;
  }
}

export interface RbxmAccessoryInfo {
  meshId: string | null;
  textureId: string | null;
  handleCFrame: number[] | null;
  handleColor: [number, number, number] | null;
  meshScale: [number, number, number] | null;
  attachmentPoint: string | null;
  attachmentCFrame: number[] | null;
}

export async function parseAccessoryRbxm(buffer: Buffer): Promise<RbxmAccessoryInfo> {
  // mesh/texture ids are resolved by the caller via assetKind.
  const chunks = await decompressChunks(buffer);
  const classes: Record<number, string> = {};
  const props: Record<string, Record<string, unknown[]>> = {};

  for (const chunk of chunks) {
    if (chunk.name === 'INST') {
      const ci = chunk.data.readUInt32LE(0);
      const len = chunk.data.readUInt32LE(4);
      const cn = chunk.data.subarray(8, 8 + len).toString('utf8');
      classes[ci] = cn;
    }
    if (chunk.name === 'PROP') {
      const ci = chunk.data.readUInt32LE(0);
      const len = chunk.data.readUInt32LE(4);
      const pn = chunk.data.subarray(8, 8 + len).toString('utf8');
      const t = chunk.data[8 + len];
      const v = chunk.data.subarray(9 + len);
      const cn = classes[ci];
      if (!cn) continue;
      if (!props[cn]) props[cn] = {};
      if (!props[cn][pn]) props[cn][pn] = [];
      props[cn][pn].push(decodeProp(t, v));
    }
  }

  const partProps = props['Part'] || props['MeshPart'] || {};
  const specialProps = props['SpecialMesh'] || {};
  const attachProps = props['Attachment'] || {};

  const handleCFrame = (partProps['CFrame']?.[0] as number[] | null) ?? null;
  const colorRaw = (partProps['Color3uint8']?.[0] as number[] | null) ?? null;
  const handleColor: [number, number, number] | null = colorRaw
    ? [colorRaw[0], colorRaw[1], colorRaw[2]]
    : null;
  const scaleRaw = (specialProps['Scale']?.[0] as number[] | null) ?? null;
  const meshScale: [number, number, number] | null = scaleRaw
    ? [scaleRaw[0], scaleRaw[1], scaleRaw[2]]
    : null;
  const attachmentPoint = (attachProps['Name']?.[0] as string | null) ?? null;
  const attachmentCFrame = (attachProps['CFrame']?.[0] as number[] | null) ?? null;

  return {
    meshId: null,
    textureId: null,
    handleCFrame,
    handleColor,
    meshScale,
    attachmentPoint,
    attachmentCFrame,
  };
}
