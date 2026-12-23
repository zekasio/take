import './ui/styles.css';
import { loadAvatar, loadPlayerName, savePlayerName } from './avatar/storage';
import { DEFAULT_AVATAR, cloneAvatar, type AvatarConfig } from './avatar/types';
import { Engine } from './engine/engine';
import { detectDefaultQuality, type QualityMode } from './engine/quality';
import { randomId, readInviteFromUrl } from './network/transport';
import { builtInMap, loadMapFromUrl } from './parser';
import { ChatPanel } from './ui/chat';
import { h, Toaster } from './ui/dom';
import { SettingsPanel } from './ui/menu';
import { MobileControls } from './ui/mobile';
import { renderStarterGui } from './ui/startergui';
import { bindMapGui } from './ui/mapgui';

function readQualityParam(): QualityMode | null {
  const q = new URLSearchParams(window.location.search).get('q');
  if (q === 'ultra' || q === 'balanced' || q === 'performance' || q === 'potato') return q;
  return null;
}

/** Standard Roblox top bar icon: the tilted square logo. */
const ROBLOX_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" transform="rotate(15 12 12)" />
</svg>`;

/** Standard Roblox chat icon: a speech bubble. */
const CHAT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d="M4.5 4h15A1.5 1.5 0 0 1 21 5.5v9A1.5 1.5 0 0 1 19.5 16H10l-4.3 3.6A.8.8 0 0 1 4.4 19v-2.4A1.5 1.5 0 0 1 3 15.1V5.5A1.5 1.5 0 0 1 4.5 4Z" fill="currentColor" />
</svg>`;

function topbarButton(icon: string, title: string): HTMLButtonElement {
  const b = h('button', 'topbar-btn');
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = icon;
  return b;
}

function boot(): void {
  const app = document.querySelector<HTMLDivElement>('#app');
  if (!app) throw new Error('#app bulunamadı');

  const gameContainer = h('div', 'engine-container');
  app.appendChild(gameContainer);

  const toaster = new Toaster(app);

  // Only the standard Roblox top bar stays: menu icon, then chat icon.
  const topbar = h('header', 'topbar');
  const robloxButton = topbarButton(ROBLOX_ICON, 'Roblox menüsü (ESC)');
  const chatButton = topbarButton(CHAT_ICON, 'Sohbet');
  topbar.append(robloxButton, chatButton);
  app.appendChild(topbar);

  let chat: ChatPanel;
  let settings: SettingsPanel;

  robloxButton.addEventListener('click', () => settings?.toggle());
  chatButton.addEventListener('click', () => chat?.toggle());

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
      onStatus: (text) => {
        toaster.show(text, 'info');
        settings?.setNetworkStatus(text);
      },
      onWarnings: (warnings, mapName) => {
        // Map problems stay in the console. Nothing covers the screen.
        for (const warning of warnings) console.warn(`[${mapName}] ${warning}`);
      },
      onMapLoaded: (map) => {
        const label = `${map.name} • ${map.parts.length} parça`;
        settings?.setMapName(label);
      },
      onDocument: (doc) => {
        // The map ships its own UI. Render it as it is.
        const elementMap = new Map();
        renderStarterGui(doc, app, {
          elementMap,
          onButton: (label) => engine.playAnimation(label),
        });
        bindMapGui(doc, elementMap, engine);
      },
      onChat: (entry) => chat?.add(entry),
      onNetworkChange: () => {
        const n = engine.network;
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
    onClose: () => chatButton.classList.remove('active'),
  });
  app.appendChild(chat.root);

  const mobile = new MobileControls(app, engine);
  document.body.classList.toggle('is-touch', engine.input.isTouch);
  mobile.setVisible(true);

  settings = new SettingsPanel(app, {
    engine,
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
        const map = await loadMapFromUrl('/maps/map2.rbxl');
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
    if (e.key !== 'Escape') return;
    // ESC opens and closes the standard Roblox menu.
    settings.toggle();
    chat.close();
  });

  // Debug handle: the console and support screenshots can read map and player state.
  (window as unknown as { __engine: Engine }).__engine = engine;

  void engine.init();
}

boot();
