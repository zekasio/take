import type { ChatEntry } from '../network/network';
import { formatTime, h } from './dom';

export interface ChatOptions {
  onSend: (text: string) => boolean;
  onFocusChange?: (focused: boolean) => void;
  onClose?: () => void;
}

/** Roblox style chat window. The top bar chat icon opens and closes it. */
export class ChatPanel {
  readonly root: HTMLElement;
  private readonly log: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly options: ChatOptions;
  private open = false;

  constructor(options: ChatOptions) {
    this.options = options;
    this.root = h('section', 'chat hidden');
    this.root.setAttribute('aria-label', 'Sohbet');

    const header = h('header', 'chat-header');
    const title = h('span', 'chat-title', 'Sohbet');
    this.closeButton = h('button', 'chat-toggle', '×');
    this.closeButton.type = 'button';
    this.closeButton.title = 'Sohbeti kapat';
    this.closeButton.addEventListener('click', () => this.close());
    header.append(title, this.closeButton);

    this.log = h('div', 'chat-log');
    this.log.setAttribute('role', 'log');
    this.log.setAttribute('aria-live', 'polite');

    this.form = h('form', 'chat-form');
    this.input = h('input', 'chat-input');
    this.input.type = 'text';
    this.input.maxLength = 200;
    this.input.autocomplete = 'off';
    this.input.placeholder = 'Mesaj yaz...';
    this.form.appendChild(this.input);
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (!text) return;
      if (!this.options.onSend(text)) {
        this.system('Mesaj gönderilemedi (bağlantı yok veya çok hızlı).');
      }
      this.input.value = '';
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.input.blur();
        this.options.onFocusChange?.(false);
        e.stopPropagation();
      }
    });
    this.input.addEventListener('focus', () => this.options.onFocusChange?.(true));
    this.input.addEventListener('blur', () => this.options.onFocusChange?.(false));

    this.root.append(header, this.log, this.form);
  }

  add(entry: ChatEntry): void {
    const line = h('div', `chat-line${entry.system ? ' chat-system' : ''}`);
    if (!entry.system) {
      const name = h('span', 'chat-name', `${entry.name}: `);
      const text = h('span', 'chat-text', entry.text);
      const time = h('span', 'chat-time', formatTime(entry.ts));
      line.append(name, text, time);
    } else {
      line.append(h('span', 'chat-text', entry.text));
    }
    this.log.appendChild(line);
    while (this.log.children.length > 80) this.log.firstElementChild?.remove();
    this.log.scrollTop = this.log.scrollHeight;
  }

  system(text: string): void {
    this.add({ id: 'system', name: 'Sistem', text, ts: Date.now(), system: true });
  }

  focusInput(prefill = ''): void {
    this.setOpen(true);
    this.input.focus();
    if (prefill) {
      this.input.value = prefill;
      this.input.setSelectionRange(prefill.length, prefill.length);
    }
  }

  get isOpen(): boolean {
    return this.open;
  }

  private setOpen(open: boolean): void {
    this.open = open;
    this.root.classList.toggle('hidden', !open);
    if (open) this.log.scrollTop = this.log.scrollHeight;
  }

  openPanel(): void {
    this.setOpen(true);
  }

  close(): void {
    if (!this.open) return;
    this.setOpen(false);
    this.input.blur();
    this.options.onClose?.();
  }

  toggle(): void {
    if (this.open) this.close();
    else this.setOpen(true);
  }

  dispose(): void {
    this.root.remove();
  }
}
