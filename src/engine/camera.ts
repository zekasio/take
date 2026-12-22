import { MathUtils, PerspectiveCamera, Vector2, Vector3 } from 'three';

/** Third person orbit camera with zoom, first person and shift lock. */
export class OrbitCamera {
  readonly camera: PerspectiveCamera;
  yaw = 0;
  pitch = -0.22;
  distance = 14;
  firstPerson = false;
  shiftLock = false;
  sensitivity = 0.0032;
  readonly targetOffset = new Vector3(0, 1.7, 0);
  private readonly desired = new Vector3();
  private readonly target = new Vector3();
  private readonly lookTarget = new Vector3();
  private readonly forward = new Vector3();

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(70, aspect, 0.1, 2000);
    this.camera.rotation.order = 'YXZ';
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  addLookDelta(delta: Vector2): void {
    this.yaw -= delta.x * this.sensitivity;
    this.pitch -= delta.y * this.sensitivity;
    this.pitch = MathUtils.clamp(this.pitch, -1.25, 1.15);
  }

  zoom(delta: number): void {
    if (this.firstPerson) {
      if (delta > 0) {
        this.firstPerson = false;
        this.distance = MathUtils.clamp(2.6 + delta, 2.6, 40);
      }
      return;
    }
    this.distance = MathUtils.clamp(this.distance + delta, 2.2, 40);
    // Zooming all the way in switches to first person, Roblox style.
    if (this.distance <= 2.25) {
      this.firstPerson = true;
      this.distance = 2.2;
    }
  }

  toggleFirstPerson(): void {
    this.firstPerson = !this.firstPerson;
    if (this.firstPerson) this.distance = 2.2;
    else this.distance = 14;
  }

  get forwardDirection(): Vector3 {
    return this.forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  update(dt: number, playerPosition: Vector3): void {
    this.target.copy(playerPosition).add(this.targetOffset);
    const pitchCos = Math.cos(this.pitch);
    const dist = this.firstPerson ? 0 : this.distance;
    this.desired.set(
      this.target.x + Math.sin(this.yaw) * pitchCos * dist,
      this.target.y + Math.sin(-this.pitch) * dist,
      this.target.z + Math.cos(this.yaw) * pitchCos * dist,
    );

    // Smooth only a little so input stays snappy.
    const lerp = 1 - Math.exp(-dt * 22);
    this.camera.position.lerp(this.desired, lerp);
    if (this.camera.position.distanceToSquared(this.desired) > 400) {
      this.camera.position.copy(this.desired);
    }

    if (this.firstPerson) {
      this.lookTarget.set(
        this.target.x - Math.sin(this.yaw) * Math.cos(this.pitch),
        this.target.y + Math.sin(-this.pitch) + 0.25,
        this.target.z - Math.cos(this.yaw) * Math.cos(this.pitch),
      );
      this.camera.position.copy(this.target).add(new Vector3(0, 0.35, 0));
      this.camera.lookAt(this.lookTarget);
    } else {
      this.camera.lookAt(this.target);
    }
  }
}
