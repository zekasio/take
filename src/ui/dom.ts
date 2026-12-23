export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(label: string, className = 'btn', onClick?: () => void): HTMLButtonElement {
  const b = h('button', className, label);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

export function iconButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = button(label, 'icon-btn', onClick);
  b.title = title;
  b.setAttribute('aria-label', title);
  return b;
}

export function labeled(labelText: string, control: HTMLElement): HTMLLabelElement {
  const wrap = h('label', 'field');
  wrap.append(h('span', 'field-label', labelText), control);
  return wrap;
}

export class Toaster {
  private readonly root: HTMLElement;
  private readonly shown = new Set<string>();
  private readonly live: HTMLElement[] = [];
  /** Screens stay readable: only this many messages are visible at once. */
  private readonly maxVisible = 3;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'toast-stack');
    parent.appendChild(this.root);
  }

  private dismiss(toast: HTMLElement): void {
    const index = this.live.indexOf(toast);
    if (index >= 0) this.live.splice(index, 1);
    this.shown.delete(toast.dataset.key ?? '');
    toast.classList.add('toast-out');
    setTimeout(() => toast.remove(), 250);
  }

  show(text: string, kind: 'info' | 'warn' | 'error' = 'info', timeout = 4200): void {
    const key = `${kind}:${text}`;
    if (this.shown.has(key)) return;
    this.shown.add(key);
    // Drop the oldest toast instead of stacking over the whole screen.
    while (this.live.length >= this.maxVisible) {
      const oldest = this.live[0];
      if (!oldest) break;
      this.dismiss(oldest);
    }
    const toast = h('div', `toast toast-${kind}`, text);
    toast.dataset.key = key;
    this.root.appendChild(toast);
    this.live.push(toast);
    setTimeout(() => {
      if (!toast.isConnected) return;
      this.dismiss(toast);
    }, timeout);
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
