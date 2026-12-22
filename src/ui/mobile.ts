import type { Engine } from '../engine/engine';
import { h } from './dom';

/** Virtual joystick, camera area, jump and shift-lock buttons for touch. */
export class MobileControls {
  readonly root: HTMLElement;
  private readonly joystick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly cameraZone: HTMLElement;
  private readonly engine: Engine;
  private joystickPointer: number | null = null;
  private cameraPointer: number | null = null;
  private cameraLast = { x: 0, y: 0 };
  private readonly center = { x: 0, y: 0 };
  private readonly radius = 56;

  constructor(parent: HTMLElement, engine: Engine) {
    this.engine = engine;
    this.root = h('div', 'mobile-controls');

    this.joystick = h('div', 'joystick');
    this.knob = h('div', 'joystick-knob');
    this.joystick.appendChild(this.knob);

    this.cameraZone = h('div', 'camera-zone');

    const actions = h('div', 'mobile-actions');
    const jump = h('button', 'mobile-btn jump-btn', 'Zıpla');
    jump.type = 'button';
    jump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      engine.input.pressJump();
    });

    const shift = h('button', 'mobile-btn shift-btn', 'Shift');
    shift.type = 'button';
    shift.addEventListener('click', () => engine.toggleShiftLock());

    const view = h('button', 'mobile-btn view-btn', 'Görünüm');
    view.type = 'button';
    view.addEventListener('click', () => engine.toggleFirstPerson());

    const fullscreen = h('button', 'mobile-btn fs-btn', '⛶');
    fullscreen.type = 'button';
    fullscreen.title = 'Tam ekran';
    fullscreen.addEventListener('click', () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen?.();
    });

    actions.append(shift, view, fullscreen, jump);
    this.root.append(this.cameraZone, this.joystick, actions);
    parent.appendChild(this.root);

    this.joystick.addEventListener('pointerdown', (e) => this.onJoystickDown(e));
    this.joystick.addEventListener('pointermove', (e) => this.onJoystickMove(e));
    this.joystick.addEventListener('pointerup', (e) => this.onJoystickUp(e));
    this.joystick.addEventListener('pointercancel', (e) => this.onJoystickUp(e));

    this.cameraZone.addEventListener('pointerdown', (e) => this.onCameraDown(e));
    this.cameraZone.addEventListener('pointermove', (e) => this.onCameraMove(e));
    this.cameraZone.addEventListener('pointerup', (e) => this.onCameraUp(e));
    this.cameraZone.addEventListener('pointercancel', (e) => this.onCameraUp(e));

    if (!engine.input.isTouch) this.root.classList.add('desktop-mobile-hidden');
  }

  private onJoystickDown(e: PointerEvent): void {
    e.preventDefault();
    this.joystickPointer = e.pointerId;
    const rect = this.joystick.getBoundingClientRect();
    this.center.x = rect.left + rect.width / 2;
    this.center.y = rect.top + rect.height / 2;
    this.joystick.setPointerCapture(e.pointerId);
    this.updateJoystick(e.clientX, e.clientY);
  }

  private onJoystickMove(e: PointerEvent): void {
    if (this.joystickPointer !== e.pointerId) return;
    e.preventDefault();
    this.updateJoystick(e.clientX, e.clientY);
  }

  private onJoystickUp(e: PointerEvent): void {
    if (this.joystickPointer !== e.pointerId) return;
    this.joystickPointer = null;
    this.engine.input.touchMove.set(0, 0);
    this.knob.style.transform = 'translate(-50%, -50%)';
  }

  private updateJoystick(x: number, y: number): void {
    let dx = x - this.center.x;
    let dy = y - this.center.y;
    const dist = Math.hypot(dx, dy);
    if (dist > this.radius) {
      dx = (dx / dist) * this.radius;
      dy = (dy / dist) * this.radius;
    }
    this.engine.input.touchMove.set(dx / this.radius, -dy / this.radius);
    this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  private onCameraDown(e: PointerEvent): void {
    if (e.pointerType === 'touch' && e.clientX < window.innerWidth * 0.38) return;
    this.cameraPointer = e.pointerId;
    this.cameraLast.x = e.clientX;
    this.cameraLast.y = e.clientY;
    this.cameraZone.setPointerCapture(e.pointerId);
  }

  private onCameraMove(e: PointerEvent): void {
    if (this.cameraPointer !== e.pointerId) return;
    const dx = e.clientX - this.cameraLast.x;
    const dy = e.clientY - this.cameraLast.y;
    this.cameraLast.x = e.clientX;
    this.cameraLast.y = e.clientY;
    this.engine.input.addCameraDelta(dx, dy);
  }

  private onCameraUp(e: PointerEvent): void {
    if (this.cameraPointer !== e.pointerId) return;
    this.cameraPointer = null;
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  dispose(): void {
    this.root.remove();
  }
}
