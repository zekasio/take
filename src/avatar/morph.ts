import type { Engine } from '../engine/engine';
import { RobloxAvatarAdapter, fetchAvatarSafely } from './adapter';

/**
 * Applies a Roblox avatar to the engine from a username or numeric userId.
 * Usable from UI panels and, later, from in-map morph pads / .rbxl scripts.
 */
export async function applyMorph(engine: Engine, usernameOrUserId: string): Promise<void> {
  const input = usernameOrUserId.trim();
  if (!input) return;
  const adapter = new RobloxAvatarAdapter();
  let config = null;
  if (/^\\d+$/.test(input)) {
    config = await adapter.fetchById(Number(input));
  } else {
    const result = await fetchAvatarSafely(adapter, input);
    config = result.config;
  }
  if (config) {
    engine.setAvatar(config);
    engine.setPlayerName(config.name);
  }
}
