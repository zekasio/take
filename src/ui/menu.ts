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

/** Settings, map loading, quality and multiplayer panel. */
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
  private readonly roomCode: string;

  constructor(parent: HTMLElement, options: MenuOptions) {
    this.options = options;
    this.roomCode = makeRoomCodeFrom(options.engine.network.localId);
    this.root = h('aside', 'side-panel hidden');
    this.root.setAttribute('aria-label', 'Ayarlar');
    const panel = h('div', 'side-panel-inner');

    const header = h('header', 'side-header');
    header.appendChild(h('h2', '', 'Ayarlar ve Oda'));
    header.appendChild(button('Kapat', 'btn ghost small', () => this.close()));
    panel.appendChild(header);
    const body = h('div', 'side-body');

    // Graphics.
    const gfx = h('section', 'panel-section');
    gfx.appendChild(h('h3', '', 'Grafik'));
    const qualitySelect = h('select', 'select');
    (Object.keys(QUALITY_LABELS) as QualityMode[]).forEach((mode) => {
      const opt = h('option', '', QUALITY_LABELS[mode]);
      opt.value = mode;
      if (mode === options.quality) opt.selected = true;
      qualitySelect.appendChild(opt);
    });
    qualitySelect.addEventListener('change', () => options.onQualityChange(qualitySelect.value as QualityMode));
    gfx.appendChild(labeled('Grafik modu', qualitySelect));
    const hudToggle = h('input', '');
    hudToggle.type = 'checkbox';
    hudToggle.checked = options.hud.isVisible;
    hudToggle.addEventListener('change', () => options.hud.setVisible(hudToggle.checked));
    gfx.appendChild(labeled('Debug HUD (F2)', hudToggle));
    const viewRow = h('div', 'inline-row');
    viewRow.append(
      button('1. şahıs (V)', 'btn small', () => options.engine.toggleFirstPerson()),
      button('Shift-Lock (L)', 'btn small', () => options.engine.toggleShiftLock()),
      button('Avatari düzenle', 'btn small', () => {
        options.onOpenAvatar();
        this.close();
      }),
    );
    gfx.appendChild(viewRow);
    body.appendChild(gfx);

    // Player.
    const player = h('section', 'panel-section');
    player.appendChild(h('h3', '', 'Oyuncu'));
    const nameInput = h('input', 'text-input');
    nameInput.value = options.engine.playerName;
    nameInput.maxLength = 20;
    nameInput.addEventListener('change', () => options.onNameChange(nameInput.value.trim().slice(0, 20) || 'Player'));
    player.appendChild(labeled('Ad', nameInput));
    body.appendChild(player);

    // Map.
    const mapSection = h('section', 'panel-section');
    mapSection.appendChild(h('h3', '', 'Harita'));
    const mapName = h('p', 'muted', '');
    mapName.textContent = `${options.engine.map.name} • ${options.engine.map.parts.length} parça`;
    this.mapNameText = mapName;
    const mapFileLabel = h('label', 'btn small file-chip', 'Dosya seç (.rbxl / .rbxlx)');
    const mapFile = h('input', 'hidden-input');
    mapFile.type = 'file';
    mapFile.accept = '.rbxl,.rbxlx,.rbxm,.rbxmx';
    mapFile.addEventListener('change', async () => {
      const file = mapFile.files?.[0];
      if (!file) return;
      try {
        await options.onMapFile(file);
      } catch (e) {
        options.toaster.show((e as Error).message, 'error');
      }
      mapFile.value = '';
    });
    mapFileLabel.appendChild(mapFile);
    const mapRow = h('div', 'inline-row');
    mapRow.append(mapFileLabel, button('Varsayılan harita', 'btn small ghost', () => void options.onDefaultMap()));
    mapSection.append(mapName, mapRow);
    mapSection.appendChild(
      h('p', 'muted small', 'Haritayı pencereye sürükleyip bırakabilirsin. rbxasset kimlikli mesh ve decal görselleri CORS nedeniyle yüklenmez; parçalar blok olarak gösterilir.'),
    );
    body.appendChild(mapSection);

    // Multiplayer.
    const netSection = h('section', 'panel-section');
    netSection.appendChild(h('h3', '', 'Çevrimiçi oda'));
    this.networkStatus = h('p', 'network-status', 'Bağlı değil.');
    this.localIdText = h('p', 'muted small', '');
    netSection.append(this.networkStatus, this.localIdText);

    const netButtons = h('div', 'inline-row');
    netButtons.append(
      button('Yerel oda (sekmeler)', 'btn small', () => void this.connectLocal()),
      button('WebRTC oda kur', 'btn small primary', () => void this.hostWebRTC()),
      button('Bağlantıyı kes', 'btn small ghost', () => this.disconnect()),
    );
    netSection.appendChild(netButtons);

    // Host: invite code + link.
    this.inviteArea = h('textarea', 'code-area');
    this.inviteArea.readOnly = true;
    this.inviteArea.placeholder = 'Davet kodu (oda kurunca burada görünür)';
    this.inviteArea.rows = 3;
    this.inviteLinkInput = h('input', 'text-input');
    this.inviteLinkInput.readOnly = true;
    this.inviteLinkInput.placeholder = 'Davet linki';
    const inviteCopy = h('div', 'inline-row');
    inviteCopy.append(
      button('Davet kodunu kopyala', 'btn small', () => void this.copy(this.inviteArea.value, 'Davet kodu kopyalandı.')),
      button('Linki kopyala', 'btn small', () => void this.copy(this.inviteLinkInput.value, 'Davet linki kopyalandı.')),
    );
    netSection.append(inviteCopy, this.inviteArea, this.inviteLinkInput);

    // Host: paste answer.
    this.answerInput = h('textarea', 'code-area');
    this.answerInput.rows = 3;
    this.answerInput.placeholder = 'Karşı taraftan gelen cevap kodunu buraya yapıştır';
    this.answerRow = h('div', 'inline-row');
    this.answerRow.append(button('Cevabı bağla', 'btn small primary', () => void this.acceptAnswer()));
    netSection.append(labeled('Cevap kodu (oda sahibi)', this.answerInput), this.answerRow);

    // Guest: paste invite.
    this.joinInput = h('textarea', 'code-area');
    this.joinInput.rows = 3;
    this.joinInput.placeholder = 'Davet kodunu buraya yapıştır';
    if (options.initialInvite) this.joinInput.value = options.initialInvite;
    netSection.append(
      labeled('Davet kodu (konuk)', this.joinInput),
      button('Davet koduyla katıl', 'btn small primary', () => void this.joinWithOffer(this.joinInput.value)),
    );

    // Answer code output for guest.
    this.answerArea = h('textarea', 'code-area');
    this.answerArea.readOnly = true;
    this.answerArea.rows = 3;
    this.answerArea.placeholder = 'Senin cevap kodun burada görünür';
    netSection.appendChild(this.answerArea);
    netSection.appendChild(
      button('Cevap kodunu kopyala', 'btn small', () => void this.copy(this.answerArea.value, 'Cevap kodu kopyalandı.')),
    );

    // Relay (optional).
    if (envRelayUrl()) {
      const relayRow = h('div', 'inline-row');
      const roomInput = h('input', 'text-input');
      roomInput.value = this.roomCode;
      roomInput.placeholder = 'Oda kodu';
      relayRow.append(
        roomInput,
        button('Harici sunucuya bağlan', 'btn small', () => void this.connectRelay(roomInput.value.trim())),
      );
      netSection.append(
        h('p', 'muted small', 'Harici WebSocket sunucusu tanımlı. Oda koduyla bağlanabilirsin.'),
        relayRow,
      );
    }

    const help = h('p', 'muted small');
    help.textContent =
      'WebRTC: Oda sahibi "WebRTC oda kur"a basar, davet kodunu paylaşır. Konuk kodu yapıştırıp katılır ve cevap kodunu geri gönderir. Oda sahibi cevabı yapıştırıp bağlar. Aynı anda en fazla 7 konuk eklenebilir.';
    netSection.appendChild(help);
    body.appendChild(netSection);

    // Controls.
    const controls = h('section', 'panel-section');
    controls.appendChild(h('h3', '', 'Kontroller'));
    const list = h('ul', 'controls-list');
    for (const text of [
      'WASD / oklar: hareket',
      'Space: zıpla',
      'Fare sürükle: kamera, tekerlek: yakınlaştır',
      'Shift: koş, V: 1. şahıs, L: Shift-Lock',
      'Enter veya /: sohbet',
      'F2: debug HUD',
      'Mobil: sol joystick, sağ alan kamera, Zıpla ve Shift butonları',
    ]) {
      list.appendChild(h('li', '', text));
    }
    controls.appendChild(list);
    body.appendChild(controls);

    panel.appendChild(body);
    this.root.appendChild(panel);
    parent.appendChild(this.root);

    this.answerRow.classList.add('hidden');
    // Auto-join when an invite link is opened.
    if (options.initialInvite) {
      queueMicrotask(() => {
        void this.joinWithOffer(options.initialInvite!);
      });
    }
  }

  private playerName(): string {
    return this.options.engine.playerName;
  }

  private async connectLocal(): Promise<void> {
    const engine = this.options.engine;
    try {
      await engine.network.connectLocal(this.playerName(), engine.avatarConfig);
      this.options.toaster.show('Yerel oda açıldı. İkinci sekmede oyunu aç ve aynı düğmeye bas.', 'info');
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

  /** Called by guest with the host's invite code. */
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
    this.options.toaster.show(ok ? okMessage : 'Kopyalanamadı. Metni elle seçebilirsin.', ok ? 'info' : 'warn');
  }

  setMapName(text: string): void {
    this.mapNameText.textContent = text;
  }

  setNetworkStatus(text: string): void {
    this.networkStatus.textContent = text;
    const transport = this.options.engine.network.transport;
    const peers = this.options.engine.network.peerCount;
    this.localIdText.textContent = transport
      ? `Taşıma: ${transport.label} • Sen: ${this.options.engine.network.localName} • Bağlı oyuncu: ${peers}`
      : '';
  }

  open(): void {
    this.root.classList.remove('hidden');
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  toggle(): void {
    this.root.classList.toggle('hidden');
  }
}
