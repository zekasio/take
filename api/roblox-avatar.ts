import {
  extractRbxAssetIds,
  handlePreflight,
  queryParam,
  robloxCookieValue,
  robloxFetch,
  sendError,
  sendJson,
  brickColorToHex,
  type ApiRequest,
  type ApiResponse,
} from './_lib.js';
import { parseAccessoryRbxm } from './_rbxm.js';

/**
 * GET /api/roblox-avatar?username=<name>   (or ?userId=<id>)
 *
 * Returns the public profile of a Roblox user with body colors, clothing and
 * accessory assets. CORS is open so the browser game can call it directly.
 */

interface RobloxUser {
  id: number;
  name: string;
  displayName?: string;
  description?: string;
}

interface RobloxAsset {
  id: number;
  name?: string;
  assetType?: { id?: number; name?: string };
  currentVersionId?: number;
}

interface RobloxAvatar {
  bodyColors?: {
    headColorId?: number;
    torsoColorId?: number;
    leftArmColorId?: number;
    rightArmColorId?: number;
    leftLegColorId?: number;
    rightLegColorId?: number;
    headColor?: string;
    torsoColor?: string;
    leftArmColor?: string;
    rightArmColor?: string;
    leftLegColor?: string;
    rightLegColor?: string;
  };
  assets?: RobloxAsset[];
  scales?: Record<string, number>;
  playerAvatarType?: string;
}

export type AvatarAssetKind =
  | 'shirt'
  | 'pants'
  | 'face'
  | 'hat'
  | 'hair'
  | 'accessory'
  | 'animation'
  | 'tshirt';

export interface AvatarAssetInfo {
  id: number;
  name: string;
  type: string;
  kind: AvatarAssetKind;
  url: string;
}

function kindOf(type: string): AvatarAssetKind {
  const lower = type.toLowerCase();
  // Run, Walk, Idle... are animations, not wearable items.
  if (lower.endsWith('animation')) return 'animation';
  // A T-shirt is a 128x128 image, not the 585x559 classic shirt template.
  if (lower === 'tshirt' || lower === 't-shirt') return 'tshirt';
  if (lower.includes('shirt')) return 'shirt';
  if (lower.includes('pants')) return 'pants';
  // Only the classic 2D face is a face. "FaceAccessory" (glasses, masks) is an accessory.
  if (lower === 'face') return 'face';
  if (lower.includes('hair')) return 'hair';
  if (lower.includes('hat')) return 'hat';
  return 'accessory';
}

/** Tells a Roblox mesh file apart from a texture inside an accessory bundle. */
async function assetKind(id: string): Promise<'mesh' | 'image' | 'other'> {
  try {
    const res = await robloxFetch(
      `https://assetdelivery.roblox.com/v1/asset/?id=${id}`,
      { headers: { Accept: '*/*' } },
      12000,
    );
    if (!res.ok) return 'other';
    const head = Buffer.from(await res.arrayBuffer());
    if (head.subarray(0, 8).toString('latin1').startsWith('version ')) return 'mesh';
    if (head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image';
    if (head[0] === 0xff && head[1] === 0xd8) return 'image';
    return 'other';
  } catch {
    return 'other';
  }
}

/**
 * Reads an accessory model (RBXM) and returns the mesh and texture ids inside it.
 * Ids are not always in the same order, so each one is checked by its file header.
 */
interface AccessoryModelInfo {
  meshId: string | null;
  textureId: string | null;
  handleCFrame: number[] | null;
  handleColor: [number, number, number] | null;
  meshScale: [number, number, number] | null;
  attachmentCFrame: number[] | null;
}

async function accessoryAssets(id: number): Promise<AccessoryModelInfo> {
  const empty: AccessoryModelInfo = { meshId: null, textureId: null, handleCFrame: null, handleColor: null, meshScale: null, attachmentCFrame: null };
  try {
    const res = await robloxFetch(
      `https://assetdelivery.roblox.com/v1/asset/?id=${id}`,
      { headers: { Accept: '*/*' } },
      12000,
    );
    if (!res.ok) return empty;
    const buffer = Buffer.from(await res.arrayBuffer());
    const ids = extractRbxAssetIds(buffer).slice(0, 6);
    let meshId: string | null = null;
    let textureId: string | null = null;
    for (const candidate of ids) {
      if (meshId && textureId) break;
      const kind = await assetKind(candidate);
      if (kind === 'mesh' && !meshId) meshId = candidate;
      else if (kind === 'image' && !textureId) textureId = candidate;
    }
    let handleCFrame: number[] | null = null;
    let handleColor: [number, number, number] | null = null;
    let meshScale: [number, number, number] | null = null;
    let attachmentCFrame: number[] | null = null;
    try {
      const parsed = await parseAccessoryRbxm(buffer);
      handleCFrame = parsed.handleCFrame;
      handleColor = parsed.handleColor;
      meshScale = parsed.meshScale;
      attachmentCFrame = parsed.attachmentCFrame;
    } catch {
      /* keep nulls */
    }
    return { meshId, textureId, handleCFrame, handleColor, meshScale, attachmentCFrame };
  } catch {
    return empty;
  }
}

function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const hex = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return `#${hex.toUpperCase()}`;
  return null;
}

async function resolveUser(name: string, userId: string): Promise<RobloxUser | null> {
  if (userId) {
    const res = await robloxFetch(`https://users.roblox.com/v1/users/${encodeURIComponent(userId)}`);
    if (!res.ok) return null;
    const user = (await res.json()) as RobloxUser;
    return typeof user?.id === 'number' ? user : null;
  }
  if (!name) return null;
  const res = await robloxFetch('https://users.roblox.com/v1/usernames/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usernames: [name], excludeBannedUsers: true }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { data?: RobloxUser[] };
  const user = json.data?.[0];
  return user && typeof user.id === 'number' ? user : null;
}

function bodyColorsFrom(colors: RobloxAvatar['bodyColors']): Record<string, string> {
  const out: Record<string, string> = {};
  if (!colors) return out;
  const pairs: Array<[string, number | undefined, string | undefined]> = [
    ['head', colors.headColorId, colors.headColor],
    ['torso', colors.torsoColorId, colors.torsoColor],
    ['leftArm', colors.leftArmColorId, colors.leftArmColor],
    ['rightArm', colors.rightArmColorId, colors.rightArmColor],
    ['leftLeg', colors.leftLegColorId, colors.leftLegColor],
    ['rightLeg', colors.rightLegColorId, colors.rightLegColor],
  ];
  for (const [part, id, hex] of pairs) {
    const color = brickColorToHex(id) ?? normalizeHex(hex);
    if (color) out[part] = color;
  }
  return out;
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (handlePreflight(req, res)) return;
  if (req.method !== 'GET') {
    sendError(res, 405, 'Only GET is supported.');
    return;
  }

  const username = queryParam(req, 'username').slice(0, 32);
  const userId = queryParam(req, 'userId').replace(/[^0-9]/g, '').slice(0, 20);

  if (!username && !userId) {
    sendError(res, 400, 'Pass ?username=<name> or ?userId=<id>.');
    return;
  }

  try {
    const user = await resolveUser(username, userId);
    if (!user) {
      sendError(res, 404, `Roblox user not found: ${username || userId}`);
      return;
    }

    let avatar: RobloxAvatar = {};
    let avatarWarning: string | null = null;
    try {
      const avatarRes = await robloxFetch(`https://avatar.roblox.com/v1/users/${user.id}/avatar`);
      if (avatarRes.ok) {
        avatar = (await avatarRes.json()) as RobloxAvatar;
      } else {
        avatarWarning = `avatar.roblox.com returned ${avatarRes.status}.`;
      }
    } catch (e) {
      avatarWarning = `avatar.roblox.com failed: ${(e as Error).message}.`;
    }

    const assets = (avatar.assets ?? [])
      .filter((asset) => asset && typeof asset.id === 'number')
      .map<AvatarAssetInfo>((asset) => {
        const type = asset.assetType?.name ?? 'Unknown';
        const kind = kindOf(type);
        return {
          id: asset.id,
          name: asset.name ?? `${type} ${asset.id}`,
          type,
          kind,
          // Faces are 3D meshes on asset delivery, so take their 2D image from thumbnails.
          url: kind === 'face' ? `/api/roblox-asset?id=${asset.id}&thumb=1` : `/api/roblox-asset?id=${asset.id}`,
        };
      });

    // Wearable items are 3D models; give the client the mesh and texture ids.
    const wearable = assets.filter((a) => ['hat', 'hair', 'face', 'accessory'].includes(a.kind)).slice(0, 12);
    const models = await Promise.all(
      wearable.map(async (asset) => ({ asset, ...(await accessoryAssets(asset.id)) })),
    );
    const modelById = new Map(models.map((m) => [m.asset.id, m]));

    const pick = (kind: AvatarAssetKind): AvatarAssetInfo | undefined => assets.find((a) => a.kind === kind);

    const shirt = pick('shirt');
    const pants = pick('pants');
    const face = pick('face');

    sendJson(
      res,
      200,
      {
        id: user.id,
        name: user.name,
        displayName: user.displayName ?? user.name,
        profileUrl: `https://www.roblox.com/users/${user.id}/profile`,
        bodyColors: bodyColorsFrom(avatar.bodyColors),
        shirtUrl: shirt?.url ?? null,
        pantsUrl: pants?.url ?? null,
        faceUrl: face?.url ?? null,
        shirt: shirt ?? null,
        pants: pants ?? null,
        face: face ?? null,
        accessories: assets
          .filter((a) => !['shirt', 'pants', 'face', 'animation', 'tshirt'].includes(a.kind))
          .map((a) => ({
            ...a,
            meshId: modelById.get(a.id)?.meshId ?? null,
            textureId: modelById.get(a.id)?.textureId ?? null,
            handleCFrame: modelById.get(a.id)?.handleCFrame ?? null,
            handleColor: modelById.get(a.id)?.handleColor ?? null,
            meshScale: modelById.get(a.id)?.meshScale ?? null,
            attachmentCFrame: modelById.get(a.id)?.attachmentCFrame ?? null,
          })),
        assets,
        avatarType: avatar.playerAvatarType ?? null,
        scales: avatar.scales ?? null,
        hasSession: Boolean(robloxCookieValue()),
        warning: avatarWarning,
      },
      300,
    );
  } catch (e) {
    sendError(res, 502, `Roblox API error: ${(e as Error).message}`);
  }
}
