import {
  CORS,
  handlePreflight,
  queryParam,
  robloxCookieValue,
  robloxFetch,
  sendError,
  type ApiRequest,
  type ApiResponse,
} from './_lib.js';

/**
 * GET /api/roblox-asset?id=<assetId>
 *
 * Proxies Roblox asset delivery (shirt, pants, face, texture, mesh) with CORS
 * headers. When ROBLOX_COOKIE is set, the `.ROBLOSECURITY` cookie is sent so
 * assets that require a session can be fetched too.
 */

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_HOPS = 3;

/** A 1x1 transparent PNG. */
const PLACEHOLDER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * Deleted, moderated and private assets are common inside public maps. A 403
 * answer paints a red line in the browser console for every such asset, so the
 * proxy sends an empty image instead.
 */
function sendPlaceholder(res: ApiResponse): void {
  res.statusCode = 200;
  for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value);
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Length', String(PLACEHOLDER_PNG.byteLength));
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.end(PLACEHOLDER_PNG);
}

/**
 * Roblox's CDN often labels images as binary/octet-stream; browsers need the real type.
 */
function sniffContentType(buffer: Buffer, fallback: string): string {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 6).toString('ascii') === 'GIF89a' || buffer.subarray(0, 6).toString('ascii') === 'GIF87a') {
    return 'image/gif';
  }
  if (buffer.subarray(0, 4).toString('ascii') === 'DDS ') return 'image/vnd-ms.dds';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (fallback.includes('octet-stream')) return 'application/octet-stream';
  return fallback || 'application/octet-stream';
}

function assetUrl(id: string, version?: string): string {
  const base = `https://assetdelivery.roblox.com/v1/asset/?id=${encodeURIComponent(id)}`;
  return version ? `${base}&version=${encodeURIComponent(version)}` : base;
}

/**
 * Shirt/pants assets answer with an XML body that points at the real image:
 * `<url>http://www.roblox.com/asset/?id=...</url>`. Returns the next asset id
 * (or a direct URL for non-asset links). Returns null when the pointer loops.
 */
async function followAssetXml(body: string, currentId: string): Promise<string | null> {
  const match = /<url>\s*([^<\s]+)\s*<\/url>/i.exec(body);
  if (!match) return null;
  const url = match[1].replace(/&amp;/g, '&').trim();
  const idMatch = /[?&]id=(\d+)/.exec(url);
  if (idMatch) return idMatch[1] === currentId ? null : assetUrl(idMatch[1]);
  if (url.startsWith('http://')) return `https://${url.slice(7)}`;
  return url.startsWith('https://') ? url : null;
}

/** Face assets are 3D meshes on asset delivery; the 2D texture comes from thumbnails. */
/** Asset delivery is slow now and then; one retry keeps a timeout from breaking a fetch. */
async function fetchAsset(url: string, init: RequestInit, timeoutMs = 12000): Promise<Response> {
  try {
    return await robloxFetch(url, init, timeoutMs);
  } catch {
    return robloxFetch(url, init, timeoutMs + 6000);
  }
}

async function resolveThumbnail(id: string): Promise<string | null> {
  for (const query of ['&isCircular=false', '']) {
    const res = await robloxFetch(
      `https://thumbnails.roblox.com/v1/assets?assetIds=${encodeURIComponent(id)}&size=420x420&format=Png${query}`,
    );
    if (!res.ok) continue;
    const json = (await res.json()) as { data?: Array<{ imageUrl?: string; state?: string }> };
    const url = json.data?.[0]?.imageUrl;
    if (url) return url;
  }
  return null;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (handlePreflight(req, res)) return;
  if (req.method !== 'GET') {
    sendError(res, 405, 'Only GET is supported.');
    return;
  }

  const id = queryParam(req, 'id').replace(/[^0-9]/g, '').slice(0, 20);
  const version = queryParam(req, 'version').replace(/[^0-9]/g, '').slice(0, 20);
  const useThumbnail = Boolean(queryParam(req, 'thumb'));
  if (!id) {
    sendError(res, 400, 'Pass ?id=<assetId>.');
    return;
  }

  try {
    if (useThumbnail) {
      const thumbUrl = await resolveThumbnail(id);
      if (!thumbUrl) {
        sendError(res, 404, `No thumbnail for asset ${id}.`);
        return;
      }
      const response = await fetchAsset(thumbUrl, { headers: { Accept: 'image/*' } }, 12000);
      if (!response.ok) {
        sendError(res, 502, `Thumbnail ${id} not available (${response.status}).`);
        return;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > MAX_BYTES) {
        sendError(res, 413, `Thumbnail ${id} is too large.`);
        return;
      }
      res.statusCode = 200;
      for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value);
      res.setHeader('Content-Type', sniffContentType(buffer, response.headers.get('content-type') ?? ''));
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
      res.end(buffer);
      return;
    }

    let currentId = id;
    let url = assetUrl(id, version);

    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const response = await fetchAsset(url, { headers: { Accept: '*/*' } }, 12000);
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          sendPlaceholder(res);
          return;
        }
        if (response.status === 404) {
          sendPlaceholder(res);
          return;
        }
        sendError(res, 502, `Roblox asset ${id} not available (${response.status}).`);
        return;
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > MAX_BYTES) {
        sendError(res, 413, `Roblox asset ${id} is too large (${buffer.byteLength} bytes).`);
        return;
      }

      const declaredType = (response.headers.get('content-type') ?? '').toLowerCase();
      if (declaredType.includes('json')) {
        // Asset delivery reports missing sessions and private assets as JSON errors.
        sendPlaceholder(res);
        return;
      }
      const head = buffer.subarray(0, 64).toString('utf8').trimStart();
      if (head.startsWith('<roblox') || head.startsWith('<?xml') || declaredType.includes('xml')) {
        const body = buffer.toString('utf8');
        const next = await followAssetXml(body, currentId);
        if (!next) {
          sendError(res, 404, `Roblox asset ${id} has no image behind its XML pointer.`);
          return;
        }
        const nextId = /[?&]id=(\d+)/.exec(next)?.[1];
        if (nextId) currentId = nextId;
        url = next;
        continue;
      }

      res.statusCode = 200;
      for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value);
      res.setHeader('Content-Type', sniffContentType(buffer, declaredType));
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader(
        'Cache-Control',
        robloxCookieValue() ? 'private, max-age=300' : 'public, max-age=3600, s-maxage=86400',
      );
      res.end(buffer);
      return;
    }

    sendError(res, 502, `Roblox asset ${id} could not be resolved.`);
  } catch (e) {
    sendError(res, 502, `Roblox asset proxy error: ${(e as Error).message}`);
  }
}
