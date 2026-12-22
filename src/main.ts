import './ui/styles.css';
import { RobloxAvatarAdapter, fetchAvatarSafely } from './avatar/adapter';
import { loadAvatar, loadPlayerName, saveAvatar, savePlayerName } from './avatar/storage';
import { DEFAULT_AVATAR, cloneAvatar, type AvatarConfig } from './avatar/types';
import { Engine } from './engine/engine';
import { detectDefaultQuality, type QualityMode } from './engine/quality';
import { randomId, readInviteFromUrl } from './network/transport';
import { builtInMap, loadMapFromUrl } from './parser';
import { AvatarPanel } from './ui/avatar-panel';
import { ChatPanel } from './ui/chat';
import { h, iconButton, Toaster } from './ui/dom';
import { DebugHud } from './ui/hud';
import { SettingsPanel } from './ui/menu';
import { MobileControls } from './ui/mobile';
import { ProximityPrompt } from './ui/proximity-prompt';

function readQualityParam(): QualityMode | null {
  const q = new URLSearchParams(window.location.search).get('q');
  if (q === 'ultra' || q === 'balanced' || q === 'performance' || q === 'potato') return q;
  return null;
}

function boot(): void {
  const app = document.querySelector<HTMLDivElement>('#app');
  if (!app) throw new Error('#app bulunamadı');

  const gameContainer = h('div', 'engine-container');
  app.appendChild(gameContainer);

  const toaster = new Toaster(app);
  const hud = new DebugHud(app);
  const _proximityPrompt = new ProximityPrompt(app);
  void _proximityPrompt;

  // Top bar.
  const topbar = h('header', 'topbar');
  const brand = h('div', 'brand');
  brand.append(h('span', 'brand-mark', 'RBX'), h('span', 'brand-name', 'Web Engine'));
  const mapTitle = h('span', 'map-title', 'Harita yükleniyor...');
  const peerBadge = h('span', 'peer-badge', 'Tek oyunculu');
  const topActions = h('div', 'top-actions');

  let chat: ChatPanel;
  let settings: SettingsPanel;
  let avatarPanel: AvatarPanel;

  topActions.append(
    iconButton('Sohbet', 'Sohbeti aç (Enter)', () => chat.focusInput()),
    iconButton('Avatar', 'Avatar modlama', () => avatarPanel.toggle()),
    iconButton('Ayarlar', 'Ayarlar, harita ve oda', () => settings.toggle()),
    iconButton('HUD', 'Debug HUD (F2)', () => hud.setVisible(!hud.isVisible)),
    iconButton('⛶', 'Tam ekran', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen?.();
    }),
  );
  topbar.append(brand, mapTitle, peerBadge, topActions);
  app.appendChild(topbar);

  const storedAvatar = loadAvatar();
  const avatarConfig: AvatarConfig = storedAvatar ?? cloneAvatar(DEFAULT_AVATAR);
  const playerName = loadPlayerName() || `Player${randomId(3).toUpperCase()}`;
  avatarConfig.name = playerName;
  const quality = readQualityParam() ?? detectDefaultQuality();

  let engine: Engine;
  try {
    engine = new Engine({
      container: gameContainer,
      avatar: avatarConfig,
      playerName,
      quality,
      onStats: (stats) => hud.update(stats),
      onStatus: (text) => {
        toaster.show(text, 'info');
        settings?.setNetworkStatus(text);
      },
      onWarnings: (warnings) => {
        for (const warning of warnings) toaster.show(warning, 'warn', 6000);
      },
      onMapLoaded: (map) => {
        const label = `${map.name} • ${map.parts.length} parça`;
        mapTitle.textContent = label;
        settings?.setMapName(label);
      },
      onChat: (entry) => chat?.add(entry),
      onNetworkChange: () => {
        const n = engine.network;
        peerBadge.textContent = n.connected ? `${n.peerCount + 1} oyuncu` : 'Tek oyunculu';
        settings?.setNetworkStatus(
          n.connected ? `${n.transport?.label ?? 'Bağlı'} • ${n.peerCount} oyuncu` : 'Bağlı değil.',
        );
      },
      onChatKey: () => chat.focusInput(),
    });
  } catch (e) {
    toaster.show(`WebGL başlatılamadı: ${(e as Error).message}`, 'error', 20000);
    return;
  }

  chat = new ChatPanel({
    onSend: (text) => {
      const sent = engine.network.sendChat(text);
      if (!sent) chat.system('Mesaj çok hızlı veya boş. Biraz bekle.');
      return true;
    },
    onFocusChange: (focused) => {
      if (focused) engine.input.keys.clear();
    },
  });
  app.appendChild(chat.root);

  const mobile = new MobileControls(app, engine);
  document.body.classList.toggle('is-touch', engine.input.isTouch);
  mobile.setVisible(true);

  const robloxAdapter = new RobloxAvatarAdapter();

  avatarPanel = new AvatarPanel(app, {
    initial: engine.avatarConfig,
    playerName,
    onChange: (config, name) => {
      engine.setAvatar(config);
      engine.setPlayerName(name);
    },
    onSave: (config, name) => {
      saveAvatar(config);
      savePlayerName(name);
    },
    onFetchAvatar: async (name) => {
      const result = await fetchAvatarSafely(robloxAdapter, name);
      if (result.warning) toaster.show(result.warning, 'warn', 6000);
      return result.config;
    },
    onToast: (text, kind) => toaster.show(text, kind ?? 'info'),
  });

  settings = new SettingsPanel(app, {
    engine,
    hud,
    toaster,
    quality,
    onQualityChange: (mode) => {
      engine.setQuality(mode);
      toaster.show(`Grafik modu: ${mode}`, 'info');
    },
    onMapFile: async (file) => {
      await engine.loadMapFile(file);
      toaster.show(`${file.name} yüklendi.`, 'info');
    },
    onDefaultMap: async () => {
      try {
        const map = await loadMapFromUrl('/maps/mini.rbxlx');
        engine.loadMapData(map);
        toaster.show('Varsayılan harita yüklendi.', 'info');
      } catch (e) {
        engine.loadMapData(builtInMap());
        toaster.show(`Varsayılan harita yüklenemedi: ${(e as Error).message}`, 'warn');
      }
    },
    onNameChange: (name) => {
      engine.setPlayerName(name);
      savePlayerName(name);
    },
    onOpenAvatar: () => avatarPanel.open(),
    initialInvite: readInviteFromUrl(),
  });

  // Drag & drop map loading.
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('dragging');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove('dragging');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    try {
      await engine.loadMapFile(file);
      toaster.show(`${file.name} yüklendi.`, 'info');
    } catch (err) {
      toaster.show(`Harita açılamadı: ${(err as Error).message}`, 'error', 7000);
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'F2') {
      e.preventDefault();
      hud.setVisible(!hud.isVisible);
    }
    if (e.key === 'Escape') {
      avatarPanel.close();
      settings.close();
    }
  });

  if (import.meta.env.DEV) {
    (window as unknown as { __engine: Engine }).__engine = engine;
  }

  void engine.init();
}

boot();
