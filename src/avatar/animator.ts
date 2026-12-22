import type { AvatarRig } from './rig';

export type AvatarAnimState = 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'sit';

/**
 * Procedural Roblox-style animation. Drives the rig's joint pivots directly.
 * A real KeyframeSequence reader can later replace the procedural poses.
 */
export class AvatarAnimator {
  phase = 0;
  idleTime = 0;
  state: AvatarAnimState = 'idle';

  update(
    rig: AvatarRig,
    dt: number,
    speed: number,
    grounded: boolean,
    verticalVelocity: number,
    sitting = false,
  ): void {
    const leftArm = rig.pivots.get('leftArm');
    const rightArm = rig.pivots.get('rightArm');
    const leftLeg = rig.pivots.get('leftLeg');
    const rightLeg = rig.pivots.get('rightLeg');
    if (!leftArm || !rightArm || !leftLeg || !rightLeg) return;

    if (!rig.config.animations) {
      rig.resetPose();
      return;
    }

    if (sitting) {
      this.state = 'sit';
      this.applySit(leftArm, rightArm, leftLeg, rightLeg, rig);
      return;
    }

    this.idleTime += dt;
    const moving = grounded && speed > 0.5;
    if (moving) {
      this.phase += dt * (speed > 12 ? 5.2 : 3.2 + speed * 0.55);
    } else if (!grounded) {
      this.phase += dt * 2;
    }

    if (!grounded) {
      this.state = verticalVelocity > 1 ? 'jump' : 'fall';
      const up = verticalVelocity > 1;
      leftArm.rotation.x = up ? -2.2 : -1.5;
      rightArm.rotation.x = up ? -2.2 : -1.5;
      leftArm.rotation.z = 0.15;
      rightArm.rotation.z = -0.15;
      leftLeg.rotation.x = up ? 0.25 : -0.6;
      rightLeg.rotation.x = up ? -0.15 : 0.4;
      leftArm.rotation.y = 0;
      rightArm.rotation.y = 0;
      rig.parts.get('head')?.rotation.set(0, 0, 0);
      return;
    }

    if (moving) {
      this.state = speed > 12 ? 'run' : 'walk';
      const amp = Math.min(0.95, 0.32 + speed / 30);
      const swing = Math.sin(this.phase) * amp;
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;
      leftArm.rotation.x = -swing * 0.9;
      rightArm.rotation.x = swing * 0.9;
      leftArm.rotation.z = 0.06;
      rightArm.rotation.z = -0.06;
      // slight torso bob
      rig.group.position.y += Math.abs(Math.sin(this.phase * 2)) * 0.02;
    } else {
      this.state = 'idle';
      const breathe = Math.sin(this.idleTime * 1.8) * 0.04;
      leftLeg.rotation.x = 0;
      rightLeg.rotation.x = 0;
      leftArm.rotation.x = breathe;
      rightArm.rotation.x = -breathe;
      leftArm.rotation.z = 0.03;
      rightArm.rotation.z = -0.03;
    }
    leftArm.rotation.y = 0;
    rightArm.rotation.y = 0;
    rig.parts.get('head')?.rotation.set(0, Math.sin(this.idleTime * 0.4) * 0.06, 0);
  }

  private applySit(
    leftArm: any,
    rightArm: any,
    leftLeg: any,
    rightLeg: any,
    rig: AvatarRig,
  ): void {
    leftLeg.rotation.x = -Math.PI / 2.1;
    rightLeg.rotation.x = -Math.PI / 2.1;
    leftLeg.rotation.z = 0.1;
    rightLeg.rotation.z = -0.1;
    leftArm.rotation.x = 0.8;
    rightArm.rotation.x = 0.8;
    leftArm.rotation.z = 0.2;
    rightArm.rotation.z = -0.2;
    rig.parts.get('head')?.rotation.set(0, 0, 0);
  }

  reset(): void {
    this.phase = 0;
    this.idleTime = 0;
  }
}