import {
  BODY_PARTS,
  DEFAULT_AVATAR,
  sanitizeAvatar,
  type AccessoryConfig,
  type AccessoryKind,
  type AvatarConfig,
} from './types';

/**
 * Adapter for avatar services (Roblox profile, custom backend, ...).
 * Keep the network code here so the engine stays independent.
 */
export interface AvatarAdapter {
  readonly id: string;
  fetchByName(name: string): Promise<AvatarConfig | null>;
}

export class UnconfiguredAvatarAdapter implements AvatarAdapter {
  readonly id = 'unconfigured';
  async fetchByName(): Promise<AvatarConfig | null> {
    return null;
  }
}

/** Same-origin proxy that runs as a Vercel function (`api/roblox-avatar.ts`). */
const ROBLOX_AVATAR_PROXY = '/api/roblox-avatar';
const ROBLOX_USERS = 'https://users.roblox.com/v1/usernames/users';
const ROBLOX_THUMBNAIL = 'https://thumbnails.roblox.com/v1/users/avatar-headshot';

/** Response of `/api/roblox-avatar`. */
export interface RobloxAvatarResponse {
  id: number;
  name: string;
  displayName?: string;
  bodyColors?: Partial<Record<string, string>>;
  shirtUrl?: string | null;
  pantsUrl?: string | null;
  faceUrl?: string | null;
  accessories?: Array<{
    id: number;
    name: string;
    kind: string;
    type: string;
    url: string;
    meshId?: string | null;
    textureId?: string | null;
    handleCFrame?: number[] | null;
    handleColor?: number[] | null;
    meshScale?: number[] | null;
  attachmentCFrame?: number[] | null;
  }>;
  avatarType?: string | null;
  scales?: Record<string, number> | null;
  hasSession?: boolean;
  warning?: string | null;
}

export interface RobloxAdapterOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Set to false to skip the server proxy (e.g. static hosting without functions). */
  useProxy?: boolean;
}

/**
 * Roblox profile adapter. It calls the server proxy first, because Roblox blocks
 * browser CORS calls. If the proxy is missing (plain static preview) it falls
 * back to the direct API and finally to the default avatar.
 */
export class RobloxAvatarAdapter implements AvatarAdapter {
  readonly id = 'roblox';
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly useProxy: boolean;

  constructor(options: RobloxAdapterOptions = {}) {
    // Wrap so fetch() is not called as a method of this class (illegal invocation).
    const impl = options.fetchImpl ?? fetch;
    this.fetchImpl = (input, init) => impl(input, init);
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.useProxy = options.useProxy !== false;
  }

  async fetchByName(name: string): Promise<AvatarConfig | null> {
    const clean = name.trim().slice(0, 20);
    if (!clean) return null;

    let proxyError: Error | null = null;
    if (this.useProxy) {
      try {
        const config = await this.fromProxy(clean);
        if (config) return config;
      } catch (e) {
        // Proxy missing or failed: try the direct API below.
        proxyError = e as Error;
      }
    }
    const direct = await this.fromDirectApi(clean);
    if (direct) return direct;
    // Keep the proxy reason so the UI can tell the user what actually failed.
    if (proxyError) throw proxyError;
    return null;
  }

  async fetchById(userId: number): Promise<AvatarConfig | null> {
    if (!this.useProxy) return null;
    try {
      const res = await this.withTimeout(
        this.fetchImpl(`${ROBLOX_AVATAR_PROXY}?userId=${userId}`, {
          mode: 'cors',
          credentials: 'same-origin',
          cache: 'no-store',
        }),
      );
      if (res.status === 404) throw new Error('Roblox kullanıcısı bulunamadı.');
      if (!res.ok) throw new Error(`Proxy ${res.status}`);
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) throw new Error('Proxy JSON değil.');
      const data = (await res.json()) as RobloxAvatarResponse;
      if (!data || typeof data.id !== 'number') return null;
      return configFromResponse(data);
    } catch {
      return null;
    }
  }

  private async fromProxy(name: string): Promise<AvatarConfig | null> {
    const res = await this.withTimeout(
      this.fetchImpl(`${ROBLOX_AVATAR_PROXY}?username=${encodeURIComponent(name)}`, {
        mode: 'cors',
        credentials: 'same-origin',
        cache: 'no-store',
      }),
    );
    if (res.status === 404) throw new Error('Roblox kullanıcısı bulunamadı.');
    if (!res.ok) throw new Error(`Proxy ${res.status}`);

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      throw new Error('Sunucu proxy cevabı JSON değil. Statik yayında /api fonksiyonları çalışmıyor olabilir.');
    }

    const data = (await res.json()) as RobloxAvatarResponse;
    if (!data || typeof data.id !== 'number') return null;
    return configFromResponse(data);
  }

  private async fromDirectApi(name: string): Promise<AvatarConfig | null> {
    try {
      const userRes = await this.withTimeout(
        this.fetchImpl(ROBLOX_USERS, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usernames: [name], excludeBannedUsers: true }),
          mode: 'cors',
          credentials: 'omit',
        }),
      );
      if (!userRes.ok) return null;
      const userJson = (await userRes.json()) as { data?: Array<{ id: number; name: string }> };
      const user = userJson.data?.[0];
      if (!user) return null;

      const config = sanitizeAvatar(DEFAULT_AVATAR);
      config.name = user.name;

      const thumbRes = await this.withTimeout(
        this.fetchImpl(
          `${ROBLOX_THUMBNAIL}?userIds=${user.id}&size=420x420&format=Png&isCircular=false`,
          { mode: 'cors', credentials: 'omit' },
        ),
      );
      if (thumbRes.ok) {
        const thumbs = (await thumbRes.json()) as { data?: Array<{ imageUrl?: string }> };
        const imageUrl = thumbs.data?.[0]?.imageUrl;
        if (imageUrl) config.faceUrl = imageUrl;
      }
      return config;
    } catch {
      return null;
    }
  }

  private withTimeout(promise: Promise<Response>): Promise<Response> {
    return Promise.race([
      promise,
      new Promise<Response>((_, reject) => setTimeout(() => reject(new Error('timeout')), this.timeoutMs)),
    ]);
  }
}

/** Turns the proxy JSON into a full avatar config, keeping defaults for gaps. */
export function configFromResponse(data: RobloxAvatarResponse): AvatarConfig {
  const config = sanitizeAvatar(DEFAULT_AVATAR);
  config.name = (data.name || data.displayName || 'Player').slice(0, 20);
  if (data.bodyColors) {
    for (const part of BODY_PARTS) {
      const color = data.bodyColors[part];
      if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)) config.bodyColors[part] = color.toUpperCase();
    }
  }
  config.faceUrl = data.faceUrl ?? null;
  config.shirtUrl = data.shirtUrl ?? null;
  config.pantsUrl = data.pantsUrl ?? null;
  config.rig = data.avatarType === 'R15' ? 'R15' : 'R6';
  if (data.scales) {
    config.scales = {
      height: data.scales.Height ?? data.scales.height ?? 1,
      width: data.scales.Width ?? data.scales.width ?? 1,
      depth: data.scales.Depth ?? data.scales.depth ?? 1,
      head: data.scales.Head ?? data.scales.head ?? 1,
      proportion: data.scales.Proportion ?? data.scales.proportion ?? 0,
      bodyType: data.scales.BodyType ?? data.scales.bodyType ?? 0,
    };
  }
  config.accessories = accessoriesFrom(data.accessories);
  return config;
}

function accessoryKind(type: string): AccessoryKind {
  const lower = type.toLowerCase();
  if (lower.includes('face')) return 'face';
  if (lower.includes('hair')) return 'hair';
  if (lower.includes('back') || lower.includes('wing') || lower.includes('tail')) return 'back';
  if (lower.includes('shoulder') || lower.includes('neck')) return 'shoulder';
  return 'hat';
}

/** Roblox meshes cannot be loaded here, so each item uses its transparent thumbnail as a billboard. */
function accessoriesFrom(list: RobloxAvatarResponse['accessories']): AccessoryConfig[] {
  if (!Array.isArray(list)) return [];
  const out: AccessoryConfig[] = [];
  for (const item of list.slice(0, 12)) {
    if (!item || typeof item.id !== 'number') continue;
    // Only wearable accessories: skip animations and layered torso items.
    if (!/accessory$|^hat$/i.test(item.type ?? '')) continue;
    const kind = accessoryKind(`${item.type ?? ''} ${item.name ?? ''}`);
    const index = out.filter((a) => a.kind === kind).length;
    const layout: Record<AccessoryKind, { size: [number, number, number]; offset: [number, number, number] }> = {
      // The rig fits each image to the head by its opaque area; y stays 0 here.
      // z stays in front of the head so the image does not sink into the head box.
      hat: { size: [1, 1, 1], offset: [0, 0, -0.66 - index * 0.004] },
      hair: { size: [1, 1, 1], offset: [0, 0, -0.665 - index * 0.004] },
      // Glasses sit in front of hats, otherwise a kemono head hides them.
      face: { size: [1, 1, 1], offset: [0, 0, -0.8] },
      back: { size: [1, 1, 1], offset: [0, 0.5, 0.7] },
      shoulder: { size: [1, 1, 1], offset: [1, 0.6, -0.45] },
    };
    const { size, offset } = layout[kind];
          const color = item.handleColor
        ? `#${item.handleColor.map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')).join('')}`
        : '#a3a2a5';
      out.push({
      id: `rbx-${item.id}`,
      kind,
      name: item.name.slice(0, 30),
      shape: 'box',
      color,
      size,
      offset,
      rotation: [0, 0, 0],
      imageUrl: `/api/roblox-asset?id=${item.id}&thumb=1`,
      meshId: item.meshId ?? undefined,
      textureId: item.textureId ?? undefined,
      handleCFrame: item.handleCFrame ?? undefined,
      handleColor: item.handleColor ?? undefined,
      meshScale: item.meshScale ?? undefined,
      attachmentCFrame: item.attachmentCFrame ?? undefined,
    });
  }
  return out;
}

export interface AvatarFetchResult {
  config: AvatarConfig | null;
  warning: string | null;
}

/** Tries an adapter and always returns something usable. */
export async function fetchAvatarSafely(adapter: AvatarAdapter, name: string): Promise<AvatarFetchResult> {
  try {
    const config = await adapter.fetchByName(name);
    if (!config) {
      return {
        config: null,
        warning:
          'Avatar servisi yanıt vermedi (kullanıcı yoksa veya CORS kısıtı varsa). Varsayılan görünüm kullanılıyor.',
      };
    }
    return { config: sanitizeAvatar(config), warning: null };
  } catch (e) {
    return {
      config: null,
      warning: `Avatar çekilemedi: ${(e as Error).message}. Varsayılan görünüm kullanılıyor.`,
    };
  }
}
