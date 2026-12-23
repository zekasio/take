import {
  CLASSIC_COLORS,
  BODY_PARTS,
  cloneAvatar,
  defaultAccessory,
  type AccessoryConfig,
  type AccessoryKind,
  type AvatarConfig,
  type BodyPart,
} from '../avatar/types';
import { downloadAvatarJson, importAvatarJson, readFileAsDataUrl } from '../avatar/storage';
import { button, h, labeled } from './dom';

const PART_LABELS: Record<BodyPart, string> = {
  head: 'Kafa',
  torso: 'Gövde',
  leftArm: 'Sol kol',
  rightArm: 'Sağ kol',
  leftLeg: 'Sol bacak',
  rightLeg: 'Sağ bacak',
};

const KIND_LABELS: Record<AccessoryKind, string> = {
  hat: 'Şapka',
  hair: 'Saç',
  back: 'Sırt',
  shoulder: 'Omuz',
  neck: 'Boyun',
  face: 'Yüz',
};

export interface AvatarPanelOptions {
  initial: AvatarConfig;
  playerName: string;
  onChange: (config: AvatarConfig, name: string) => void;
  onSave: (config: AvatarConfig, name: string) => void;
  onFetchAvatar: (name: string) => Promise<AvatarConfig | null>;
  onToast: (text: string, kind?: 'info' | 'warn' | 'error') => void;
}

export class AvatarPanel {
  readonly root: HTMLElement;
  private config: AvatarConfig;
  private playerName: string;
  private readonly options: AvatarPanelOptions;
  private readonly nameInput: HTMLInputElement;
  private readonly accessoriesRoot: HTMLElement;
  private readonly scaleInput: HTMLInputElement;
  private readonly animInput: HTMLInputElement;
  private readonly rigInput: HTMLSelectElement;
  private readonly faceUrlInput: HTMLInputElement;
  private readonly shirtUrlInput: HTMLInputElement;
  private readonly pantsUrlInput: HTMLInputElement;
  private readonly colorInputs = new Map<BodyPart, HTMLInputElement>();

  constructor(parent: HTMLElement, options: AvatarPanelOptions) {
    this.options = options;
    this.config = cloneAvatar(options.initial);
    this.playerName = options.playerName;

    this.root = h('div', 'modal hidden');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Avatar modlama');
    const panel = h('div', 'modal-panel avatar-panel');

    const header = h('header', 'modal-header');
    header.appendChild(h('h2', '', 'Avatar Modlama'));
    const close = button('Kapat', 'btn ghost', () => this.close());
    header.appendChild(close);
    panel.appendChild(header);

    const body = h('div', 'modal-body');

    // Name + fetch.
    const nameRow = h('div', 'inline-row');
    this.nameInput = h('input', 'text-input');
    this.nameInput.value = this.playerName;
    this.nameInput.maxLength = 20;
    this.nameInput.placeholder = 'Kullanıcı adı';
    this.nameInput.addEventListener('input', () => {
      this.playerName = this.nameInput.value.slice(0, 20) || 'Player';
      this.emit();
    });
    const fetchBtn = button('Kullanıcı adından avatar çek', 'btn small', async () => {
      const name = this.nameInput.value.trim();
      if (!name) return;
      fetchBtn.disabled = true;
      fetchBtn.textContent = 'Getiriliyor...';
      const fetched = await this.options.onFetchAvatar(name);
      fetchBtn.disabled = false;
      fetchBtn.textContent = 'Kullanıcı adından avatar çek';
      if (fetched) {
        this.config = cloneAvatar(fetched);
        this.config.name = name;
        this.emit();
        this.renderColors();
        this.renderAccessories();
        this.refreshStatic();
        this.options.onToast('Avatar servisinden görünüm alındı.', 'info');
      }
    });
    nameRow.append(this.nameInput, fetchBtn);
    body.appendChild(labeled('Oyuncu adı', nameRow));

    // Body colors.
    const colorsSection = h('section', 'panel-section');
    colorsSection.appendChild(h('h3', '', 'Vücut renkleri'));
    this.colorsRoot = h('div', 'color-grid');
    colorsSection.appendChild(this.colorsRoot);
    body.appendChild(colorsSection);
    this.renderColors();

    // Images.
    const imageSection = h('section', 'panel-section');
    imageSection.appendChild(h('h3', '', 'Yüz, gömlek ve pantolon'));
    this.faceUrlInput = this.imageRow(imageSection, 'Yüz', 'faceUrl', 'Varsayılan yüz');
    this.shirtUrlInput = this.imageRow(imageSection, 'Gömlek', 'shirtUrl', 'Gömlek yok');
    this.pantsUrlInput = this.imageRow(imageSection, 'Pantolon', 'pantsUrl', 'Pantolon yok');
    body.appendChild(imageSection);

    // Accessories.
    const accessorySection = h('section', 'panel-section');
    accessorySection.appendChild(h('h3', '', 'Aksesuarlar'));
    const addRow = h('div', 'chip-row');
    (Object.keys(KIND_LABELS) as AccessoryKind[]).forEach((kind) => {
      addRow.appendChild(
        button(`+ ${KIND_LABELS[kind]}`, 'chip', () => {
          this.config.accessories.push(defaultAccessory(kind));
          this.renderAccessories();
          this.emit();
        }),
      );
    });
    const modelLabel = h('label', 'chip file-chip', 'Model yükle (.glb/.obj)');
    const modelInput = h('input', 'hidden-input');
    modelInput.type = 'file';
    modelInput.accept = '.glb,.obj';
    modelInput.addEventListener('change', async () => {
      const file = modelInput.files?.[0];
      if (!file) return;
      try {
        const url = await readFileAsDataUrl(file);
        const accessory = defaultAccessory('hat');
        accessory.name = file.name.slice(0, 24);
        accessory.modelUrl = url;
        accessory.modelType = file.name.toLowerCase().endsWith('.obj') ? 'obj' : 'glb';
        this.config.accessories.push(accessory);
        this.renderAccessories();
        this.emit();
        this.options.onToast('Model aksesuarı eklendi.', 'info');
      } catch (e) {
        this.options.onToast((e as Error).message, 'error');
      }
      modelInput.value = '';
    });
    modelLabel.appendChild(modelInput);
    addRow.appendChild(modelLabel);
    accessorySection.appendChild(addRow);
    this.accessoriesRoot = h('div', 'accessory-list');
    accessorySection.appendChild(this.accessoriesRoot);
    body.appendChild(accessorySection);
    this.renderAccessories();

    // Scale + animation.
    const misc = h('section', 'panel-section');
    this.scaleInput = h('input', 'range-input');
    this.scaleInput.type = 'range';
    this.scaleInput.min = '0.7';
    this.scaleInput.max = '1.5';
    this.scaleInput.step = '0.05';
    this.scaleInput.addEventListener('input', () => {
      this.config.scale = Number(this.scaleInput.value);
      this.emit();
    });
    this.animInput = h('input', '');
    this.animInput.type = 'checkbox';
    this.animInput.addEventListener('change', () => {
      this.config.animations = this.animInput.checked;
      this.emit();
    });
    this.rigInput = h('select', 'select');
    for (const rig of ['R6', 'R15'] as const) {
      const opt = h('option', '', rig);
      opt.value = rig;
      this.rigInput.appendChild(opt);
    }
    this.rigInput.addEventListener('change', () => {
      this.config.rig = this.rigInput.value === 'R15' ? 'R15' : 'R6';
      this.emit();
    });
    misc.append(
      labeled('Gövde tipi', this.rigInput),
      labeled('Boyut', this.scaleInput),
      labeled('Animasyonlar', this.animInput),
    );
    body.appendChild(misc);

    // JSON.
    const jsonSection = h('section', 'panel-section');
    jsonSection.appendChild(h('h3', '', 'Avatar JSON'));
    const jsonRow = h('div', 'inline-row');
    jsonRow.appendChild(
      button('JSON indir', 'btn small', () => downloadAvatarJson(this.config)),
    );
    const importLabel = h('label', 'btn small file-chip', 'JSON yükle');
    const importInput = h('input', 'hidden-input');
    importInput.type = 'file';
    importInput.accept = '.json,application/json';
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        this.config = importAvatarJson(await file.text());
        this.refreshStatic();
        this.renderAccessories();
        this.emit();
        this.options.onToast('Avatar JSON yüklendi.', 'info');
      } catch {
        this.options.onToast('JSON okunamadı.', 'error');
      }
      importInput.value = '';
    });
    importLabel.appendChild(importInput);
    jsonRow.appendChild(importLabel);
    jsonRow.appendChild(
      button('Varsayılana dön', 'btn small ghost', () => {
        this.config = cloneAvatar(options.initial);
        this.refreshStatic();
        this.renderAccessories();
        this.emit();
      }),
    );
    jsonSection.appendChild(jsonRow);
    body.appendChild(jsonSection);

    panel.appendChild(body);

    const footer = h('footer', 'modal-footer');
    footer.appendChild(
      button('Kaydet ve kapat', 'btn primary', () => {
        this.options.onSave(this.config, this.playerName);
        this.options.onToast('Avatar kaydedildi.', 'info');
        this.close();
      }),
    );
    panel.appendChild(footer);

    this.root.appendChild(panel);
    this.root.addEventListener('pointerdown', (e) => {
      if (e.target === this.root) this.close();
    });
    parent.appendChild(this.root);
    this.refreshStatic();
  }

  private colorsRoot!: HTMLElement;

  private renderColors(): void {
    this.colorsRoot.replaceChildren();
    this.colorInputs.clear();
    for (const part of BODY_PARTS) {
      const row = h('div', 'color-row');
      row.appendChild(h('span', 'color-label', PART_LABELS[part]));
      const input = h('input', 'color-input');
      input.type = 'color';
      input.value = this.config.bodyColors[part];
      input.addEventListener('input', () => {
        this.config.bodyColors[part] = input.value;
        this.emit();
      });
      this.colorInputs.set(part, input);
      row.appendChild(input);
      const swatches = h('div', 'swatches');
      for (const color of CLASSIC_COLORS.slice(0, 12)) {
        const swatch = h('button', 'swatch');
        swatch.type = 'button';
        swatch.style.background = color.hex;
        swatch.title = color.name;
        swatch.addEventListener('click', () => {
          this.config.bodyColors[part] = color.hex;
          input.value = color.hex;
          this.emit();
        });
        swatches.appendChild(swatch);
      }
      row.appendChild(swatches);
      this.colorsRoot.appendChild(row);
    }
  }

  private imageRow(
    parent: HTMLElement,
    label: string,
    key: 'faceUrl' | 'shirtUrl' | 'pantsUrl',
    clearLabel: string,
  ): HTMLInputElement {
    const row = h('div', 'image-row');
    row.appendChild(h('span', 'color-label', label));
    const url = h('input', 'text-input');
    url.placeholder = 'Görsel URL';
    url.value = this.config[key] ?? '';
    url.addEventListener('change', () => {
      this.config[key] = url.value.trim() || null;
      this.emit();
    });
    const uploadLabel = h('label', 'btn small file-chip', 'Dosya');
    const upload = h('input', 'hidden-input');
    upload.type = 'file';
    upload.accept = 'image/*';
    upload.addEventListener('change', async () => {
      const file = upload.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await readFileAsDataUrl(file);
        this.config[key] = dataUrl;
        url.value = dataUrl.slice(0, 32) + '...';
        this.emit();
      } catch (e) {
        this.options.onToast((e as Error).message, 'error');
      }
      upload.value = '';
    });
    uploadLabel.appendChild(upload);
    const clear = button(clearLabel, 'btn small ghost', () => {
      this.config[key] = null;
      url.value = '';
      this.emit();
    });
    row.append(url, uploadLabel, clear);
    parent.appendChild(row);
    return url;
  }

  private renderAccessories(): void {
    this.accessoriesRoot.replaceChildren();
    if (this.config.accessories.length === 0) {
      this.accessoriesRoot.appendChild(h('p', 'muted', 'Aksesuar yok. Yukarıdan ekleyebilirsin.'));
      return;
    }
    this.config.accessories.forEach((accessory, index) => {
      this.accessoriesRoot.appendChild(this.accessoryEditor(accessory, index));
    });
  }

  private accessoryEditor(accessory: AccessoryConfig, index: number): HTMLElement {
    const card = h('div', 'accessory-card');
    const head = h('div', 'accessory-head');
    const name = h('input', 'text-input compact');
    name.value = accessory.name;
    name.addEventListener('input', () => {
      accessory.name = name.value.slice(0, 30);
      this.emit();
    });
    const kind = h('select', 'select compact');
    for (const [value, label] of Object.entries(KIND_LABELS)) {
      const opt = h('option', '', label);
      opt.value = value;
      if (value === accessory.kind) opt.selected = true;
      kind.appendChild(opt);
    }
    kind.addEventListener('change', () => {
      accessory.kind = kind.value as AccessoryKind;
      this.emit();
    });
    const remove = button('Sil', 'btn small danger', () => {
      this.config.accessories.splice(index, 1);
      this.renderAccessories();
      this.emit();
    });
    head.append(name, kind, remove);
    card.appendChild(head);

    const vecRow = (
      label: string,
      values: [number, number, number],
      onChange: (values: [number, number, number]) => void,
      step = 0.1,
    ): HTMLElement => {
      const row = h('div', 'vec-row');
      row.appendChild(h('span', 'vec-label', label));
      const inputs: HTMLInputElement[] = [];
      values.forEach((value, i) => {
        const input = h('input', 'number-input');
        input.type = 'number';
        input.step = String(step);
        input.value = String(value);
        input.addEventListener('input', () => {
          const next = [...values] as [number, number, number];
          next[i] = Number(input.value) || 0;
          values = next;
          onChange(next);
        });
        inputs.push(input);
        row.appendChild(input);
      });
      void inputs;
      return row;
    };

    const colorRow = h('div', 'inline-row');
    const colorLabel = h('span', 'color-label', 'Renk');
    const color = h('input', 'color-input');
    color.type = 'color';
    color.value = accessory.color;
    color.addEventListener('input', () => {
      accessory.color = color.value;
      this.emit();
    });
    colorRow.append(colorLabel, color);
    if (accessory.modelUrl) {
      colorRow.appendChild(h('span', 'muted', accessory.modelType === 'obj' ? 'OBJ model' : 'GLB model'));
    }
    card.appendChild(colorRow);

    card.appendChild(
      vecRow('Boyut', accessory.size, (v) => {
        accessory.size = v.map((n) => Math.min(12, Math.max(0.05, n))) as [number, number, number];
        this.emit();
      }),
    );
    card.appendChild(
      vecRow('Konum', accessory.offset, (v) => {
        accessory.offset = v;
        this.emit();
      }),
    );
    card.appendChild(
      vecRow(
        'Dönüş°',
        accessory.rotation,
        (v) => {
          accessory.rotation = v;
          this.emit();
        },
        15,
      ),
    );
    return card;
  }

  private refreshStatic(): void {
    this.nameInput.value = this.playerName;
    for (const part of BODY_PARTS) {
      const input = this.colorInputs.get(part);
      if (input) input.value = this.config.bodyColors[part];
    }
    this.faceUrlInput.value = this.config.faceUrl ?? '';
    this.shirtUrlInput.value = this.config.shirtUrl ?? '';
    this.pantsUrlInput.value = this.config.pantsUrl ?? '';
    this.scaleInput.value = String(this.config.scale);
    this.rigInput.value = this.config.rig;
    this.animInput.checked = this.config.animations;
  }

  private emit(): void {
    this.options.onChange(cloneAvatar(this.config), this.playerName);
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
