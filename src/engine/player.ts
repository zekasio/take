import { Vector2, Vector3 } from 'three';
import { collideBox, type PhysicsWorld } from './physics';

export type PlayerAnim = 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'sit';

/** Roblox style character controller with fixed timestep physics. */
export class PlayerController {
  readonly position = new Vector3(0, 6, 0);
  readonly velocity = new Vector3();
  readonly half = new Vector3(1.0, 2.63, 0.5);
  yaw = 0;
  grounded = false;
  anim: PlayerAnim = 'idle';
  sitting = false;
  speed = 0;
  walkSpeed = 16;
  sprintSpeed = 24;
  jumpPower = 50;
  gravity = 196.2;
  private readonly desired = new Vector3();
  private readonly moveDir = new Vector3();

  teleport(position: Vector3, yaw: number): void {
    this.position.copy(position);
    this.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.grounded = false;
  }

  /** One fixed step (1/60 s). */
  step(
    dt: number,
    input: Vector2,
    jump: boolean,
    cameraYaw: number,
    world: PhysicsWorld,
    sprinting: boolean,
    shiftLock: boolean,
  ): void {
    if (this.sitting) {
      this.velocity.x = 0;
      this.velocity.z = 0;
      this.velocity.y = Math.max(-320, this.velocity.y - this.gravity * dt);
      this.position.y += this.velocity.y * dt;
      const v = collideBox(world, this.position, this.half, this.velocity, 0.0);
      this.grounded = v.grounded;
      if (this.grounded && this.velocity.y < 0) this.velocity.y = 0;
      this.anim = 'sit';
      this.speed = 0;
      return;
    }
    const forwardX = -Math.sin(cameraYaw);
    const forwardZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);

    this.moveDir.set(input.x * rightX + input.y * forwardX, 0, input.x * rightZ + input.y * forwardZ);
    const inputLength = Math.min(1, this.moveDir.length());
    if (inputLength > 0.001) this.moveDir.multiplyScalar(1 / Math.max(inputLength, 0.001));

    const targetSpeed = (sprinting && input.y > 0.1 ? this.sprintSpeed : this.walkSpeed) * inputLength;
    this.desired.copy(this.moveDir).multiplyScalar(targetSpeed);

    if (this.grounded) {
      this.velocity.x = this.desired.x;
      this.velocity.z = this.desired.z;
      if (jump) {
        this.velocity.y = this.jumpPower;
        this.grounded = false;
      }
    } else {
      // Limited air control, Roblox style.
      const control = 1 - Math.exp(-dt * 4.5);
      this.velocity.x += (this.desired.x - this.velocity.x) * control;
      this.velocity.z += (this.desired.z - this.velocity.z) * control;
    }

    this.velocity.y = Math.max(-320, this.velocity.y - this.gravity * dt);

    // Horizontal then vertical sweep, both resolved against the world.
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    collideBox(world, this.position, this.half, this.velocity, 0.72);

    this.position.y += this.velocity.y * dt;
    const vertical = collideBox(world, this.position, this.half, this.velocity, 0.0);

    this.grounded = vertical.grounded || (this.grounded && !vertical.hitCeiling && Math.abs(this.velocity.y) < 2);
    if (this.grounded && this.velocity.y < 0) this.velocity.y = 0;
    if (vertical.hitCeiling && this.velocity.y > 0) this.velocity.y = 0;

    const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.speed = horizontalSpeed;

    if (horizontalSpeed > 0.4) {
      const targetYaw = Math.atan2(this.velocity.x, this.velocity.z);
      this.yaw = smoothAngle(this.yaw, targetYaw, dt * 14);
      if (shiftLock) this.yaw = cameraYaw + Math.PI;
    }

    if (!this.grounded) {
      this.anim = this.velocity.y > 1 ? 'jump' : 'fall';
    } else if (horizontalSpeed > 0.6) {
      this.anim = sprinting && input.y > 0.1 && horizontalSpeed > this.walkSpeed + 0.5 ? 'run' : 'walk';
    } else {
      this.anim = 'idle';
    }
  }
}

function smoothAngle(current: number, target: number, t: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.min(1, t);
}
