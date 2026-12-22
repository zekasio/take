import { BODY_PARTS, DEFAULT_AVATAR, sanitizeAvatar, type AvatarConfig } from './types';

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
  accessories?: Array<{ id: number; name: string; kind: string; type: string; url: string }>;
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
  return config;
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
