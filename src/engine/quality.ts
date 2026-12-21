export type QualityMode = 'ultra' | 'balanced' | 'performance' | 'potato';

export interface QualitySettings {
  mode: QualityMode;
  label: string;
  shadows: boolean;
  shadowMapSize: number;
  dprCap: number;
  minPixelRatio: number;
  maxLights: number;
  viewDistance: number;
  simpleMaterials: boolean;
  antialias: boolean;
}

const PRESETS: Record<QualityMode, QualitySettings> = {
  ultra: {
    mode: 'ultra',
    label: 'Ultra',
    shadows: true,
    shadowMapSize: 2048,
    dprCap: 2,
    minPixelRatio: 0.75,
    maxLights: 8,
    viewDistance: 1200,
    simpleMaterials: false,
    antialias: true,
  },
  balanced: {
    mode: 'balanced',
    label: 'Dengeli',
    shadows: false,
    shadowMapSize: 1024,
    dprCap: 1.5,
    minPixelRatio: 0.65,
    maxLights: 4,
    viewDistance: 700,
    simpleMaterials: false,
    antialias: true,
  },
  performance: {
    mode: 'performance',
    label: 'Performans',
    shadows: false,
    shadowMapSize: 512,
    dprCap: 1,
    minPixelRatio: 0.6,
    maxLights: 2,
    viewDistance: 350,
    simpleMaterials: true,
    antialias: false,
  },
  potato: {
    mode: 'potato',
    label: 'Potato',
    shadows: false,
    shadowMapSize: 256,
    dprCap: 0.75,
    minPixelRatio: 0.5,
    maxLights: 0,
    viewDistance: 180,
    simpleMaterials: true,
    antialias: false,
  },
};

export function qualityPreset(mode: QualityMode): QualitySettings {
  return { ...PRESETS[mode] };
}

/** Picks a starting mode for the current device. */
export function detectDefaultQuality(): QualityMode {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  if (mobile) {
    if (cores <= 4 || memory <= 3) return 'potato';
    return 'performance';
  }
  if (cores >= 8) return 'balanced';
  return 'balanced';
}

/**
 * Tracks FPS and adjusts the render resolution to hold the frame rate.
 */
export class QualityManager {
  settings: QualitySettings;
  dprScale = 1;
  fps = 60;
  private frames = 0;
  private elapsed = 0;
  private lowSeconds = 0;
  private highSeconds = 0;
  private readonly onChange: (s: QualitySettings) => void;

  constructor(mode: QualityMode, onChange: (s: QualitySettings) => void) {
    this.settings = qualityPreset(mode);
    this.onChange = onChange;
  }

  setMode(mode: QualityMode): void {
    this.settings = qualityPreset(mode);
    this.dprScale = 1;
    this.onChange(this.settings);
    this.applyPixelRatio();
  }

  get mode(): QualityMode {
    return this.settings.mode;
  }

  get pixelRatio(): number {
    const base = Math.min(window.devicePixelRatio || 1, this.settings.dprCap);
    return Math.max(this.settings.minPixelRatio, base * this.dprScale);
  }

  applyPixelRatio(): void {
    const renderer = (this as unknown as { renderer?: { setPixelRatio(v: number): void } }).renderer;
    if (renderer) renderer.setPixelRatio(this.pixelRatio);
  }

  /** Attach the renderer that receives pixel ratio updates. */
  bindRenderer(renderer: { setPixelRatio(v: number): void }): void {
    (this as unknown as { renderer?: { setPixelRatio(v: number): void } }).renderer = renderer;
    this.applyPixelRatio();
  }

  /** Call once per rendered frame. */
  update(dt: number): void {
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < 0.5) return;
    this.fps = this.frames / this.elapsed;
    this.frames = 0;
    this.elapsed = 0;

    if (this.fps < 52) {
      this.lowSeconds += 0.5;
      this.highSeconds = 0;
    } else if (this.fps > 58) {
      this.highSeconds += 0.5;
      this.lowSeconds = 0;
    } else {
      this.lowSeconds = 0;
      this.highSeconds = 0;
    }

    let changed = false;
    if (this.lowSeconds >= 1.5 && this.dprScale > 0.55) {
      this.dprScale = Math.max(0.5, this.dprScale - 0.1);
      this.lowSeconds = 0;
      changed = true;
    } else if (this.highSeconds >= 4 && this.dprScale < 1) {
      this.dprScale = Math.min(1, this.dprScale + 0.05);
      this.highSeconds = 0;
      changed = true;
    }
    if (changed) {
      this.applyPixelRatio();
      this.onChange(this.settings);
    }
  }
}
