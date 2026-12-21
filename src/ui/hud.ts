import type { EngineStats } from '../engine/engine';
import { h } from './dom';

/** Small debug overlay: FPS, draw calls, triangles, ping. */
export class DebugHud {
  readonly root: HTMLElement;
  private readonly fps: HTMLElement;
  private readonly calls: HTMLElement;
  private readonly tris: HTMLElement;
  private readonly ping: HTMLElement;
  private readonly mode: HTMLElement;
  private readonly pos: HTMLElement;
  private readonly peers: HTMLElement;
  private visible = false;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'debug-hud');
    const row = (label: string): HTMLElement => {
      const line = h('div', 'debug-row');
      const l = h('span', 'debug-label', label);
      const v = h('span', 'debug-value', '-');
      line.append(l, v);
      this.root.appendChild(line);
      return v;
    };
    this.fps = row('FPS');
    this.calls = row('Draw call');
    this.tris = row('Üçgen');
    this.ping = row('Ping');
    this.mode = row('Mod');
    this.pos = row('Konum');
    this.peers = row('Oyuncu');
    parent.appendChild(this.root);
    this.setVisible(false);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.root.classList.toggle('show', visible);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  update(stats: EngineStats): void {
    if (!this.visible) return;
    this.fps.textContent = String(stats.fps);
    this.calls.textContent = String(stats.drawCalls);
    this.tris.textContent = stats.triangles.toLocaleString('tr-TR');
    this.ping.textContent = stats.peers > 0 ? `${stats.ping} ms` : '-';
    this.mode.textContent = `${stats.mode} • DPR ${stats.pixelRatio}`;
    this.pos.textContent = stats.position.map((n) => Math.round(n)).join(', ');
    this.peers.textContent = String(stats.peers + 1);
  }
}
