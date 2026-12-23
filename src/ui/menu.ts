import type { Engine } from '../engine/engine';
import type { QualityMode } from '../engine/quality';
import { inviteLink, envRelayUrl, makeRoomCodeFrom } from './menu-helpers';
import { button, copyText, h, labeled, Toaster } from './dom';
import type { DebugHud } from './hud';

export interface MenuOptions {
  engine: Engine;
  hud: DebugHud;
  toaster: Toaster;
  quality: QualityMode;
  onQualityChange: (mode: QualityMode) => void;
  onMapFile: (file: File) => Promise<void>;
  onDefaultMap: () => Promise<void>;
  onNameChange: (name: string) => void;
  onOpenAvatar: () => void;
  initialInvite?: string | null;
}

const QUALITY_LABELS: Record<QualityMode, string> = {
  ultra: 'Ultra (gölgeler açık)',
  balanced: 'Dengeli',
  performance: 'Performans',
  potato: 'Potato (en yüksek FPS)',
};

const SENSITIVITY_KEY = 'take.cameraSensitivity';

/**
 * Roblox style ESC menu with tabs. Multiplayer lives in its own tab so the
 * play settings stay clean.
 */
export class SettingsPanel {
  readonly root: HTMLElement;
  private readonly options: MenuOptions;
  private readonly networkStatus: HTMLElement;
  private readonly inviteArea: HTMLTextAreaElement;
  private readonly answerArea: HTMLTextAreaElement;
  private readonly answerRow: HTMLElement;
  private readonly answerInput: HTMLTextAreaElement;
  private readonly joinInput: HTMLTextAreaElement;
  private readonly inviteLinkInput: HTMLInputElement;
  private readonly localIdText: HTMLElement;
  private readonly mapNameText: HTMLElement;
  private playersList!: HTMLElement;
  private readonly roomCode: string;
  private readonly tabs = new Map<string, { tab: HTMLElement; page: HTMLElement }>();

  constructor(parent: HTMLElement, options: MenuOptions) {
    this.options = options;
    this.roomCode = makeRoomCodeFrom(options.engine.network.localId);
    this.root = h('div', 'roblox-menu hidden');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Roblox menüsü');

    // Widgets live in the tabs but several tabs are built before their fields
    // are assigned, so create them first.
    this.inviteArea = h('textarea', 'code-area');
    this.inviteArea.readOnly = true;
    this.inviteArea.rows = 2;
    this.inviteLinkInput = h('input', 'text-input');
    this.answerArea = h('textarea', 'code-area');
    this.answerArea.readOnly = true;
    this.answerArea.rows = 2;
    this.answerInput = h('textarea', 'code-area');
    this.answerInput.rows = 2;
    this.joinInput = h('textarea', 'code-area');
    this.joinInput.rows = 2;
    if (options.initialInvite) this.joinInput.value = options.initialInvite;
    this.answerRow = h('div', 'inline-row');
    this.mapNameText = h('p', 'roblox-muted', `${options.engine.map.name} • ${options.engine.map.parts.length} parça`);

    const shell = h('div', 'roblox-menu-shell');

    // Left tab rail.
    const rail = h('nav', 'roblox-menu-tabs');
    const title = h('div', 'roblox-menu-title', 'Roblox');
    rail.appendChild(title);
    const pageHost = h('div', 'roblox-menu-pages');

    const addTab = (id: string, label: string, build: () => HTMLElement): void => {
      const tab = button(label, 'roblox-tab', () => this.showTab(id));
      tab.dataset.tab = id;
      const page = h('section', 'roblox-page');
      page.appendChild(h('h2', 'roblox-page-title', label));
      const scroll = h('div', 'roblox-page-scroll');
      scroll.appendChild(build());
      page.appendChild(scroll);
      pageHost.appendChild(page);
      rail.appendChild(tab);
      this.tabs.set(id, { tab, page });
    };

    addTab('players', 'Oyuncular', () => {
      const box = h('div', 'roblox-section');
      this.playersList = h('ul', 'roblox-player-list');
      box.appendChild(this.playersList);
      return box;
    });

    addTab('settings', 'Ayarlar', () => this.buildSettings());
    addTab('controls', 'Kontroller', () => this.buildControls());
    addTab('room', 'Oda', () => this.buildRoom());

    shell.append(rail, pageHost);

    // Footer buttons, Roblox style.
    const footer = h('div', 'roblox-menu-footer');
    this.networkStatus = h('p', 'roblox-status', 'Bağlı değil.');
    this.localIdText = h('p', 'roblox-muted', '');
    const statusBox = h('div', 'roblox-status-box');
    statusBox.append(this.networkStatus, this.localIdText);
    footer.appendChild(statusBox);
    footer.append(
      button('Reset', 'roblox-btn', () => {
        options.engine.respawn(true);
        options.toaster.show('Karakter yeniden doğdu.', 'info');
        this.close();
      }),
      button('Devam Et', 'roblox-btn primary', () => this.close()),
      button('Yeniden Başlat', 'roblox-btn', () => {
        options.engine.respawn(true);
        this.close();
      }),
    );
    shell.appendChild(footer);

    this.root.appendChild(shell);
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.close();
    });
    parent.appendChild(this.root);

    this.showTab('players');
    this.root.classList.add('hidden');

    if (options.initialInvite) {
      queueMicrotask(() => {
        void this.joinWithOffer(options.initialInvite!);
      });
    }
  }

  private buildSettings(): HTMLElement {
    const box = h('div', 'roblox-section');

    const qualitySelect = h('select', 'select');
    (Object.keys(QUALITY_LABELS) as QualityMode[]).forEach((mode) => {
      const opt = h('option', '', QUALITY_LABELS[mode]);
      opt.value = mode;
      if (mode === this.options.quality) opt.selected = true;
      qualitySelect.appendChild(opt);
    });
    qualitySelect.addEventListener('change', () =>
      this.options.onQualityChange(qualitySelect.value as QualityMode),
    );
    box.appendChild(labeled('Grafik kalitesi', qualitySelect));

    const distance = h('select', 'select');
    for (const [value, label] of [
      ['ultra', 'Çok yüksek'],
      ['balanced', 'Orta'],
      ['performance', 'Düşük'],
      ['potato', 'En düşük'],
    ] as const) {
      const opt = h('option', '', label);
      opt.value = value;
      if (value === this.options.quality) opt.selected = true;
      distance.appendChild(opt);
    }
    distance.addEventListener('change', () => this.options.onQualityChange(distance.value as QualityMode));
    box.appendChild(labeled('Render mesafesi', distance));

    const hudToggle = h('input', '');
    hudToggle.type = 'checkbox';
    hudToggle.checked = this.options.hud.isVisible;
    hudToggle.addEventListener('change', () => this.options.hud.setVisible(hudToggle.checked));
    box.appendChild(labeled('FPS göstergesi (F2)', hudToggle));

    const sensitivity = h('input', 'range');
    sensitivity.type = 'range';
    sensitivity.min = '0.001';
    sensitivity.max = '0.009';
    sensitivity.step = '0.0005';
    const stored = Number(localStorage.getItem(SENSITIVITY_KEY));
    sensitivity.value = String(Number.isFinite(stored) && stored > 0 ? stored : this.options.engine.cameraController.sensitivity);
    sensitivity.addEventListener('input', () => {
      const value = Number(sensitivity.value);
      this.options.engine.cameraController.sensitivity = value;
      try {
        localStorage.setItem(SENSITIVITY_KEY, String(value));
      } catch {
        /* storage can be blocked */
      }
    });
    box.appendChild(labeled('Kamera hassasiyeti', sensitivity));

    const viewRow = h('div', 'inline-row');
    viewRow.append(
      button('1. şahıs (V)', 'roblox-btn small', () => this.options.engine.toggleFirstPerson()),
      button('Shift-Lock (L)', 'roblox-btn small', () => this.options.engine.toggleShiftLock()),
      button('Görünümü düzenle', 'roblox-btn small', () => {
        this.options.onOpenAvatar();
        this.close();
      }),
    );
    box.appendChild(viewRow);

    const nameInput = h('input', 'text-input');
    nameInput.value = this.options.engine.playerName;
    nameInput.maxLength = 20;
    nameInput.addEventListener('change', () =>
      this.options.onNameChange(nameInput.value.trim().slice(0, 20) || 'Player'),
    );
    box.appendChild(labeled('Görünen ad', nameInput));

    const mapRow = h('div', 'inline-row');
    const mapFileLabel = h('label', 'roblox-btn small file-chip', 'Harita dosyası (.rbxl)');
    const mapFile = h('input', 'hidden-input');
    mapFile.type = 'file';
    mapFile.accept = '.rbxl,.rbxlx,.rbxm,.rbxmx';
    mapFile.addEventListener('change', async () => {
      const file = mapFile.files?.[0];
      if (!file) return;
      try {
        await this.options.onMapFile(file);
      } catch (e) {
        this.options.toaster.show((e as Error).message, 'error');
      }
      mapFile.value = '';
    });
    mapFileLabel.appendChild(mapFile);
    mapRow.append(mapFileLabel, button('Varsayılan harita', 'roblox-btn small', () => void this.options.onDefaultMap()));
    const mapSection = h('div', 'roblox-section');
    mapSection.append(this.mapNameText, mapRow);
    box.appendChild(mapSection);

    return box;
  }

  private buildControls(): HTMLElement {
    const box = h('div', 'roblox-section');
    const list = h('ul', 'controls-list');
    for (const text of [
      'WASD / oklar: hareket',
      'Space: zıpla',
      'Fare sürükle: kamera, tekerlek: yakınlaştır',
      'Shift: koş, V: 1. şahıs, L: Shift-Lock',
      'Enter veya /: sohbet',
      'F2: debug HUD, ESC: bu menü',
      'Mobil: sol joystick, sağ alan kamera, Zıpla ve Shift butonları',
    ]) {
      list.appendChild(h('li', '', text));
    }
    box.appendChild(list);
    return box;
  }

  private buildRoom(): HTMLElement {
    const box = h('div', 'roblox-section');

    const netButtons = h('div', 'inline-row');
    netButtons.append(
      button('Yerel oda (sekmeler)', 'roblox-btn small', () => void this.connectLocal()),
      button('WebRTC oda kur', 'roblox-btn small primary', () => void this.hostWebRTC()),
      button('Bağlantıyı kes', 'roblox-btn small', () => this.disconnect()),
    );
    box.appendChild(netButtons);

    this.inviteArea.placeholder = 'Davet kodu (oda kurunca burada görünür)';
    this.inviteLinkInput.readOnly = true;
    this.inviteLinkInput.placeholder = 'Davet linki';
    const inviteCopy = h('div', 'inline-row');
    inviteCopy.append(
      button('Davet kodunu kopyala', 'roblox-btn small', () =>
        void this.copy(this.inviteArea.value, 'Davet kodu kopyalandı.'),
      ),
      button('Linki kopyala', 'roblox-btn small', () =>
        void this.copy(this.inviteLinkInput.value, 'Davet linki kopyalandı.'),
      ),
    );
    box.append(inviteCopy, this.inviteArea, this.inviteLinkInput);

    this.answerInput.placeholder = 'Karşı taraftan gelen cevap kodunu buraya yapıştır';
    this.answerRow.append(button('Cevabı bağla', 'roblox-btn small primary', () => void this.acceptAnswer()));
    box.append(labeled('Cevap kodu (oda sahibi)', this.answerInput), this.answerRow);

    this.joinInput.placeholder = 'Davet kodunu buraya yapıştır';
    box.append(
      labeled('Davet kodu (konuk)', this.joinInput),
      button('Davet koduyla katıl', 'roblox-btn small primary', () => void this.joinWithOffer(this.joinInput.value)),
      this.answerArea,
      button('Cevap kodunu kopyala', 'roblox-btn small', () =>
        void this.copy(this.answerArea.value, 'Cevap kodu kopyalandı.'),
      ),
    );

    if (envRelayUrl()) {
      const relayRow = h('div', 'inline-row');
      const roomInput = h('input', 'text-input');
      roomInput.value = this.roomCode;
      relayRow.append(
        roomInput,
        button('Harici sunucuya bağlan', 'roblox-btn small', () => void this.connectRelay(roomInput.value.trim())),
      );
      box.append(h('p', 'roblox-muted', 'Harici WebSocket sunucusu tanımlı.'), relayRow);
    }

    box.appendChild(
      h(
        'p',
        'roblox-muted',
        'Oda sahibi "WebRTC oda kur"a basar ve davet kodunu paylaşır. Konuk kodu yapıştırıp katılır, cevap kodunu geri gönderir. En fazla 7 konuk eklenebilir.',
      ),
    );
    return box;
  }

  private showTab(id: string): void {
    for (const [key, entry] of this.tabs) {
      const active = key === id;
      entry.page.classList.toggle('active', active);
      entry.tab.classList.toggle('active', active);
    }
  }

  private refreshPlayers(): void {
    if (!this.playersList) return;
    this.playersList.textContent = '';
    const add = (name: string, self: boolean): void => {
      const li = h('li', 'roblox-player');
      const dot = h('span', 'roblox-player-dot');
      const label = h('span', '', self ? `${name} (sen)` : name);
      li.append(dot, label);
      this.playersList.appendChild(li);
    };
    add(this.options.engine.playerName, true);
    for (const peer of this.options.engine.network.peers.values()) {
      const info = peer as unknown as { name?: string; info?: { name?: string } };
      add(info.info?.name ?? info.name ?? 'Oyuncu', false);
    }
  }

  private playerName(): string {
    return this.options.engine.playerName;
  }

  private async connectLocal(): Promise<void> {
    const engine = this.options.engine;
    try {
      await engine.network.connectLocal(this.playerName(), engine.avatarConfig);
      this.options.toaster.show('Yerel oda açıldı. İkinci sekmede oyunu aç.', 'info');
    } catch (e) {
      this.options.toaster.show((e as Error).message, 'error');
    }
  }

  private async hostWebRTC(): Promise<void> {
    const engine = this.options.engine;
    try {
      await engine.network.startWebRTC(this.playerName(), engine.avatarConfig);
      const code = await engine.network.createOffer();
      this.inviteArea.value = code;
      this.inviteLinkInput.value = inviteLink(window.location.href.split('#')[0]!, code);
      this.answerRow.classList.remove('hidden');
      this.options.toaster.show('Davet kodu hazır. Kopyala ve karşı tarafa gönder.', 'info');
    } catch (e) {
      this.options.toaster.show((e as Error).message, 'error');
    }
  }

  async joinWithOffer(code: string): Promise<string | null> {
    const engine = this.options.engine;
    const clean = code.trim();
    if (!clean) {
      this.options.toaster.show('Davet kodu boş.', 'warn');
      return null;
    }
    try {
      if (!engine.network.transport) {
        await engine.network.startWebRTC(this.playerName(), engine.avatarConfig);
      }
      const answer = await engine.network.acceptOffer(clean);
      this.answerArea.value = answer;
      this.options.toaster.show('Cevap kodu hazır. Oda sahibine gönder.', 'info');
      return answer;
    } catch (e) {
      this.options.toaster.show(`Katılınamadı: ${(e as Error).message}`, 'error');
      return null;
    }
  }

  private async acceptAnswer(): Promise<void> {
    const clean = this.answerInput.value.trim();
    if (!clean) {
      this.options.toaster.show('Cevap kodu boş.', 'warn');
      return;
    }
    try {
      await this.options.engine.network.acceptAnswer(clean);
      this.options.toaster.show('Cevap alındı, bağlantı kuruluyor...', 'info');
    } catch (e) {
      this.options.toaster.show(`Bağlanamadı: ${(e as Error).message}`, 'error');
    }
  }

  private async connectRelay(room: string): Promise<void> {
    const engine = this.options.engine;
    if (!room) {
      this.options.toaster.show('Oda kodu gir.', 'warn');
      return;
    }
    try {
      await engine.network.connectRelay(this.playerName(), engine.avatarConfig, room.toUpperCase());
    } catch (e) {
      this.options.toaster.show((e as Error).message, 'error');
    }
  }

  private disconnect(): void {
    this.options.engine.network.closeConnection();
    this.inviteArea.value = '';
    this.answerArea.value = '';
    this.answerInput.value = '';
    this.options.toaster.show('Bağlantı kesildi.', 'info');
  }

  private async copy(text: string, okMessage: string): Promise<void> {
    if (!text) {
      this.options.toaster.show('Kopyalanacak kod yok.', 'warn');
      return;
    }
    const ok = await copyText(text);
    this.options.toaster.show(ok ? okMessage : 'Kopyalanamadı.', ok ? 'info' : 'warn');
  }

  setMapName(text: string): void {
    this.mapNameText.textContent = text;
  }

  setNetworkStatus(text: string): void {
    this.networkStatus.textContent = text;
    const transport = this.options.engine.network.transport;
    this.localIdText.textContent = transport
      ? `Taşıma: ${transport.label} • Sen: ${this.options.engine.network.localName}`
      : '';
    this.refreshPlayers();
  }

  open(): void {
    this.refreshPlayers();
    this.root.classList.remove('hidden');
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  toggle(): void {
    if (this.root.classList.contains('hidden')) this.open();
    else this.close();
  }
}
