import { DEFAULT_AVATAR, sanitizeAvatar, type AvatarConfig } from './types';

/**
 * Adapter for future avatar services (Roblox profile, custom backend, ...).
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

const ROBLOX_USERS = 'https://users.roblox.com/v1/usernames/users';
const ROBLOX_AVATAR = 'https://avatar.roblox.com/v1/users';
const ROBLOX_THUMBNAIL = 'https://thumbnails.roblox.com/v1/users/avatar-headshot';

export interface RobloxAdapterOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Roblox profile adapter. The Roblox web API blocks most browser CORS calls,
 * so every failure falls back to the default avatar instead of throwing.
 */
export class RobloxAvatarAdapter implements AvatarAdapter {
  readonly id = 'roblox';
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: RobloxAdapterOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 6000;
  }

  async fetchByName(name: string): Promise<AvatarConfig | null> {
    const clean = name.trim().slice(0, 20);
    if (!clean) return null;
    try {
      const userRes = await this.withTimeout(
        this.fetchImpl(ROBLOX_USERS, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usernames: [clean], excludeBannedUsers: true }),
          mode: 'cors',
          credentials: 'omit',
        }),
      );
      if (!userRes.ok) return null;
      const userJson = (await userRes.json()) as { data?: Array<{ id: number; name: string }> };
      const user = userJson.data?.[0];
      if (!user) return null;

      const avatarRes = await this.withTimeout(
        this.fetchImpl(`${ROBLOX_AVATAR}/${user.id}/avatar`, { mode: 'cors', credentials: 'omit' }),
      );
      const config = sanitizeAvatar(DEFAULT_AVATAR);
      config.name = user.name;
      if (avatarRes.ok) {
        const avatar = (await avatarRes.json()) as {
          bodyColors?: Record<string, number>;
          assets?: Array<{ assetType?: { name?: string } }>;
        };
        void avatar.bodyColors;
      }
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
        warning: 'Avatar servisi yanıt vermedi (tarayıcı CORS kısıtı olabilir). Varsayılan görünüm kullanılıyor.',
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
