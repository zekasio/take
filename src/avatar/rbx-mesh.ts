/**
 * Minimal Roblox mesh (FileMesh) reader.
 * Supports version 2/3 (stride from the header) and version 4/5 (40 byte vertices).
 * Only the first LOD is returned: later LODs are lower detail copies of the same shape.
 *
 * Layout source: https://devforum.roblox.com/t/roblox-filemesh-format-specification/326114
 */

export interface MeshGeometryData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export function parseRbxMesh(buffer: ArrayBuffer): MeshGeometryData | null {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  let newline = -1;
  for (let i = 0; i < Math.min(bytes.length, 32); i++) {
    if (bytes[i] === 0x0a) {
      newline = i;
      break;
    }
  }
  if (newline < 0) return null;

  const versionLine = String.fromCharCode(...bytes.subarray(0, newline));
  const version = /version\s+(\d+)\.(\d+)/.exec(versionLine);
  if (!version) return null;
  const major = Number(version[1]);

  const header = newline + 1;
  let headerSize: number;
  let vertexStride: number;
  let numVerts: number;
  let numFaces: number;
  let numBones = 0;
  let lodTable: number;

  if (major >= 4) {
    headerSize = view.getUint16(header, true);
    numVerts = view.getUint32(header + 4, true);
    numFaces = view.getUint32(header + 8, true);
    lodTable = view.getUint16(header + 12, true);
    numBones = view.getUint16(header + 14, true);
    vertexStride = 40;
  } else if (major === 3) {
    headerSize = view.getUint16(header, true);
    vertexStride = bytes[header + 2];
    numVerts = view.getUint32(header + 8, true);
    numFaces = view.getUint32(header + 12, true);
    lodTable = view.getUint16(header + 6, true);
  } else if (major === 2) {
    headerSize = view.getUint16(header, true);
    vertexStride = bytes[header + 2];
    numVerts = view.getUint32(header + 4, true);
    numFaces = view.getUint32(header + 8, true);
    lodTable = view.getUint16(header + 6, true);
  } else {
    return null;
  }

  if (vertexStride < 32 || numVerts === 0 || numFaces === 0) return null;

  const vertexStart = header + headerSize;
  let faceStart = vertexStart + numVerts * vertexStride;
  if (major >= 4 && numBones > 0) faceStart += numVerts * 8;
  if (faceStart + numFaces * 12 > bytes.length) return null;

  const positions = new Float32Array(numVerts * 3);
  const normals = new Float32Array(numVerts * 3);
  const uvs = new Float32Array(numVerts * 2);
  for (let i = 0; i < numVerts; i++) {
    const at = vertexStart + i * vertexStride;
    positions[i * 3] = view.getFloat32(at, true);
    positions[i * 3 + 1] = view.getFloat32(at + 4, true);
    positions[i * 3 + 2] = view.getFloat32(at + 8, true);
    normals[i * 3] = view.getFloat32(at + 12, true);
    normals[i * 3 + 1] = view.getFloat32(at + 16, true);
    normals[i * 3 + 2] = view.getFloat32(at + 20, true);
    uvs[i * 2] = view.getFloat32(at + 24, true);
    // Roblox stores v with the origin at the top; three.js wants it flipped.
    uvs[i * 2 + 1] = 1 - view.getFloat32(at + 28, true);
  }

  // The face array holds every LOD back to back; the first band is the detailed one.
  let faceCount = numFaces;
  if (lodTable > 1 && major >= 4) {
    const lodStart = faceStart + numFaces * 12;
    if (lodStart + lodTable * 4 <= bytes.length) {
      const end = view.getUint32(lodStart + 4, true);
      if (end > 0 && end <= numFaces) faceCount = end;
    }
  }

  const indices = new Uint32Array(faceCount * 3);
  for (let i = 0; i < faceCount * 3; i++) {
    const index = view.getUint32(faceStart + i * 4, true);
    if (index >= numVerts) return null;
    indices[i] = index;
  }

  return { positions, normals, uvs, indices };
}
