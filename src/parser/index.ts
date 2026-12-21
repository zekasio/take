import { parseBinary } from './binary';
import { documentToMap, type MapData } from './map';
import { parseXmlDocument } from './xml';

export * from './model';
export * from './map';
export { parseBinary } from './binary';
export { parseXmlDocument, parseXml, decodeEntities } from './xml';

/** Binary files start with the 16 byte "<roblox!" magic, XML files with a tag. */
export function isXmlMap(bytes: Uint8Array): boolean {
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, 64))
    .replace(/^\uFEFF/, '')
    .trimStart();
  return (
    head.startsWith('<?xml') ||
    head.startsWith('<!DOCTYPE') ||
    /^<roblox[\s>]/.test(head)
  );
}

export function parseMapFile(buffer: ArrayBuffer, fileName: string): MapData {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength === 0) throw new Error('Dosya boş.');
  let doc;
  if (isXmlMap(bytes)) {
    const text = new TextDecoder('utf-8').decode(bytes);
    doc = parseXmlDocument(text, fileName);
  } else {
    doc = parseBinary(buffer, fileName);
  }
  return documentToMap(doc);
}

export async function loadMapFromUrl(url: string): Promise<MapData> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Harita indirilemedi (${res.status}): ${url}`);
  const buf = await res.arrayBuffer();
  const name = url.split('/').pop() ?? 'map.rbxlx';
  return parseMapFile(buf, name);
}

export async function loadMapFromFile(file: File): Promise<MapData> {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.rbxl') && !name.endsWith('.rbxlx') && !name.endsWith('.rbxm') && !name.endsWith('.rbxmx')) {
    throw new Error('Sadece .rbxl, .rbxlx, .rbxm veya .rbxmx dosyaları desteklenir.');
  }
  const buf = await file.arrayBuffer();
  return parseMapFile(buf, file.name);
}
