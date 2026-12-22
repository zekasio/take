import type { IncomingMessage, ServerResponse } from 'node:http';

/** Shared helpers for the Roblox proxy functions (files starting with "_" are not routes). */

export type ApiRequest = IncomingMessage;
export type ApiResponse = ServerResponse;

export const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

export function sendJson(res: ApiResponse, status: number, payload: unknown, cacheSeconds = 0): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader(
    'Cache-Control',
    cacheSeconds > 0 ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}` : 'no-store',
  );
  res.end(body);
}

export function sendError(res: ApiResponse, status: number, message: string): void {
  sendJson(res, status, { error: message, status });
}

/** Reads one query value from the request URL. */
export function queryParam(req: ApiRequest, name: string): string {
  const url = new URL(req.url ?? '/', 'http://internal');
  return (url.searchParams.get(name) ?? '').trim();
}

export function handlePreflight(req: ApiRequest, res: ApiResponse): boolean {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    for (const [key, value] of Object.entries(CORS)) res.setHeader(key, value);
    res.end();
    return true;
  }
  return false;
}

/**
 * The `.ROBLOSECURITY` cookie value from the environment, without the cookie name.
 * Password login is not possible on the server: Roblox protects the login endpoint
 * with a captcha and optional 2FA, so a session cookie is the only usable option.
 */
export function robloxCookieValue(): string | null {
  const raw = process.env.ROBLOX_COOKIE ?? process.env.ROBLOSECURITY ?? '';
  let value = raw.trim();
  if (!value) return null;
  if (value.toLowerCase().startsWith('cookie:')) value = value.slice(7).trim();
  if (value.startsWith('.ROBLOSECURITY=')) value = value.slice('.ROBLOSECURITY='.length);
  value = value.replace(/^["']|["']$/g, '').trim();
  return value || null;
}

function isRobloxHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'roblox.com' || host.endsWith('.roblox.com') || host.endsWith('.rbxcdn.com');
  } catch {
    return false;
  }
}

/** fetch() with a browser-like user agent, an optional session cookie and a timeout. */
export async function robloxFetch(url: string, init: RequestInit = {}, timeoutMs = 9000): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('User-Agent')) headers.set('User-Agent', 'rbx-web-engine/0.1 (avatar proxy)');
  if (!headers.has('Accept')) headers.set('Accept', 'application/json, text/plain, */*');
  const cookie = robloxCookieValue();
  if (cookie && isRobloxHost(url)) headers.set('Cookie', `.ROBLOSECURITY=${cookie}`);
  return fetch(url, { ...init, headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
}

/**
 * Pulls `rbxassetid://...` references out of an accessory model (RBXM).
 * Roblox stores MeshId before TextureId, so the first id is the mesh.
 */
export function extractRbxAssetIds(buffer: Buffer): string[] {
  const text = buffer.toString('latin1');
  const ids = [
    ...text.matchAll(/rbxassetid:\/\/(\d+)/g),
    ...text.matchAll(/roblox\.com\/asset\/?\?id=(\d+)/g),
    ...text.matchAll(/assetdelivery\.roblox\.com\/v1\/asset\/?\?id=(\d+)/g),
  ].map((m) => m[1]);
  return [...new Set(ids)];
}

/** Classic BrickColor ids used for avatar body colors. */
export const BRICK_COLORS: Record<number, string> = {
  1: '#F2F3F3',
  2: '#A1A5A2',
  3: '#F9E999',
  5: '#D7C59A',
  6: '#C2DAB8',
  9: '#E8BAC8',
  11: '#80BBDB',
  12: '#CB8442',
  18: '#CC8E69',
  21: '#C4281C',
  22: '#C470A0',
  23: '#0D69AC',
  24: '#F5CD30',
  25: '#624732',
  26: '#1B2A35',
  27: '#6D6E6C',
  28: '#287F47',
  29: '#A1C48C',
  36: '#F3CF9B',
  37: '#4B974B',
  38: '#A05F35',
  39: '#C1CADE',
  45: '#B4D2E4',
  100: '#6B327C',
  101: '#DA867A',
  102: '#8F4D74',
  104: '#6B327C',
  105: '#E29B40',
  106: '#DA8541',
  125: '#EAB892',
  192: '#694028',
  194: '#A3A2A5',
  199: '#635F62',
  217: '#7C5C46',
  226: '#FDEA8D',
  330: '#FF98DC',
  361: '#564236',
  1001: '#F8F8F8',
  1002: '#CDCDCD',
  1003: '#111111',
  1004: '#FF0000',
  1009: '#FFFF00',
  1010: '#0000FF',
  1012: '#2154B9',
  1016: '#FF66CC',
  1019: '#00FFFF',
  1020: '#00FF00',
  1021: '#3A7D15',
  1030: '#FFCC99',
  1031: '#6225D1',
  1032: '#FF00BF',
};

export const DEFAULT_BODY_COLOR = '#A3A2A5';

export function brickColorToHex(id: unknown): string | null {
  if (typeof id !== 'number' || !Number.isFinite(id)) return null;
  return BRICK_COLORS[Math.trunc(id)] ?? null;
}
