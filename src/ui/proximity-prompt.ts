import { h } from './dom';

export class ProximityPrompt {
  readonly root: HTMLElement;
  private keyEl: HTMLElement;
  private labelEl: HTMLElement;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'proximity-prompt hidden');
    this.keyEl = h('span', 'pp-key', 'E');
    this.labelEl = h('span', 'pp-label', '');
    this.root.append(this.keyEl, this.labelEl);
    parent.appendChild(this.root);
  }

  show(label: string, key = 'E'): void {
    this.keyEl.textContent = key;
    this.labelEl.textContent = label;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
