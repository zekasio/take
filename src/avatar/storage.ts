import { sanitizeAvatar, type AvatarConfig } from './types';

const KEY = 'rbx-web-engine.avatar.v1';
const NAME_KEY = 'rbx-web-engine.name';

export function loadAvatar(): AvatarConfig | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return sanitizeAvatar(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveAvatar(config: AvatarConfig): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(config));
  } catch {
    // Quota exceeded, e.g. large data URL images. The avatar still works this session.
  }
}

export function loadPlayerName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function savePlayerName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name.slice(0, 20));
  } catch {
    /* private mode */
  }
}

export function exportAvatarJson(config: AvatarConfig): string {
  return JSON.stringify(config, null, 2);
}

export function importAvatarJson(text: string): AvatarConfig {
  return sanitizeAvatar(JSON.parse(text));
}

export function downloadAvatarJson(config: AvatarConfig): void {
  const blob = new Blob([exportAvatarJson(config)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${config.name || 'avatar'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readFileAsDataUrl(file: File, maxBytes = 2_500_000): Promise<string> {
  if (file.size > maxBytes) throw new Error('Dosya çok büyük (en fazla 2.5 MB).');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
}
