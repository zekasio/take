import { Vector2 } from 'three';

export interface InputOptions {
  onZoom: (delta: number) => void;
  onToggleView: () => void;
  onToggleShiftLock: () => void;
  onSprintChange: (sprinting: boolean) => void;
  onChatKey: () => void;
}

/** Keyboard, mouse and touch input. Touch is fed by the mobile UI. */
export class InputManager {
  readonly keys = new Set<string>();
  readonly touchMove = new Vector2();
  readonly cameraDelta = new Vector2();
  jumpQueued = false;
  sitQueued = false;
  sprinting = false;
  readonly isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

  private readonly element: HTMLElement;
  private readonly options: InputOptions;
  private dragging = false;
  private lastPointer = new Vector2();
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onPointerDown: (e: PointerEvent) => void;
  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onContextMenu: (e: Event) => void;

  constructor(element: HTMLElement, options: InputOptions) {
    this.element = element;
    this.options = options;

    this.onKeyDown = (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const code = e.code;
      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      if (code === 'Space' && !this.keys.has('Space')) this.jumpQueued = true;
      if (code === 'KeyX' && !this.keys.has('KeyX')) this.sitQueued = true;
      if (code === 'ShiftLeft' && !this.sprinting) {
        this.sprinting = true;
        this.options.onSprintChange(true);
      }
      if (code === 'KeyV') this.options.onToggleView();
      if (code === 'KeyL') this.options.onToggleShiftLock();
      if (code === 'Enter' || code === 'NumpadEnter' || code === 'Slash') {
        if (!e.repeat) {
          e.preventDefault();
          this.options.onChatKey();
        }
      }
      this.keys.add(code);
    };

    this.onKeyUp = (e) => {
      this.keys.delete(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.sprinting = false;
        this.options.onSprintChange(false);
      }
    };

    this.onPointerDown = (e) => {
      if (e.pointerType === 'touch') return;
      if (e.button !== 0 && e.button !== 2) return;
      this.dragging = true;
      this.lastPointer.set(e.clientX, e.clientY);
      this.element.setPointerCapture(e.pointerId);
    };

    this.onPointerMove = (e) => {
      if (e.pointerType === 'touch') return;
      if (document.pointerLockElement === this.element) {
        this.cameraDelta.x += e.movementX;
        this.cameraDelta.y += e.movementY;
        return;
      }
      if (!this.dragging) return;
      this.cameraDelta.x += e.clientX - this.lastPointer.x;
      this.cameraDelta.y += e.clientY - this.lastPointer.y;
      this.lastPointer.set(e.clientX, e.clientY);
    };

    this.onPointerUp = (e) => {
      this.dragging = false;
      if (this.element.hasPointerCapture(e.pointerId)) {
        this.element.releasePointerCapture(e.pointerId);
      }
    };

    this.onWheel = (e) => {
      e.preventDefault();
      this.options.onZoom(Math.sign(e.deltaY) * 1.5);
    };

    this.onContextMenu = (e) => e.preventDefault();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    element.addEventListener('pointerdown', this.onPointerDown);
    element.addEventListener('pointermove', this.onPointerMove);
    element.addEventListener('pointerup', this.onPointerUp);
    element.addEventListener('pointercancel', this.onPointerUp);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    element.addEventListener('contextmenu', this.onContextMenu);
  }

  addCameraDelta(dx: number, dy: number): void {
    this.cameraDelta.x += dx;
    this.cameraDelta.y += dy;
  }

  pressJump(): void {
    this.jumpQueued = true;
  }

  consumeJump(): boolean {
    if (!this.jumpQueued) return false;
    this.jumpQueued = false;
    return true;
  }

  consumeSit(): boolean {
    if (!this.sitQueued) return false;
    this.sitQueued = false;
    return true;
  }

  readMove(out: Vector2): Vector2 {
    let x = 0;
    let y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    out.set(x + this.touchMove.x, y + this.touchMove.y);
    if (out.lengthSq() > 1) out.normalize();
    return out;
  }

  consumeCameraDelta(out: Vector2): Vector2 {
    out.copy(this.cameraDelta);
    this.cameraDelta.set(0, 0);
    return out;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointercancel', this.onPointerUp);
    this.element.removeEventListener('wheel', this.onWheel);
    this.element.removeEventListener('contextmenu', this.onContextMenu);
  }
}
