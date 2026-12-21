import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PhysicsWorld, collideBox, mtvAabbObb } from '../src/engine/physics';
import { PlayerController } from '../src/engine/player';

describe('spatial hash physics', () => {
  it('finds colliders by AABB query and dedupes them', () => {
    const world = new PhysicsWorld();
    world.add(new Vector3(0, 0, 0), new Vector3(50, 1, 50), new Quaternion());
    world.add(new Vector3(0, 20, 0), new Vector3(2, 2, 2), new Quaternion());
    const out: import('../src/engine/physics').Collider[] = [];
    world.query(new Vector3(-1, -1, -1), new Vector3(1, 40, 1), out);
    expect(out.length).toBe(2);
    const again: import('../src/engine/physics').Collider[] = [];
    world.query(new Vector3(100, 100, 100), new Vector3(102, 102, 102), again);
    expect(again.length).toBe(0);
  });

  it('resolves a falling box onto the ground', () => {
    const world = new PhysicsWorld();
    world.add(new Vector3(0, -1, 0), new Vector3(60, 1, 60), new Quaternion());
    const center = new Vector3(0, 4, 0);
    const half = new Vector3(1, 2.5, 0.5);
    const velocity = new Vector3(0, -10, 0);

    for (let i = 0; i < 20; i++) {
      center.x += velocity.x / 60;
      center.z += velocity.z / 60;
      collideBox(world, center, half, velocity, 0.7);
      center.y += velocity.y / 60;
      const result = collideBox(world, center, half, velocity, 0.0);
      if (result.grounded) {
        velocity.y = 0;
        expect(center.y - half.y).toBeGreaterThanOrEqual(-0.01);
        expect(center.y - half.y).toBeLessThan(0.3);
        break;
      }
    }
    expect(velocity.y).toBe(0);
  });

  it('pushes out along the smallest axis', () => {
    const out = new Vector3();
    const hit = mtvAabbObb(
      new Vector3(0, 0, 0),
      new Vector3(1, 1, 1),
      new Vector3(1.5, 0, 0),
      new Vector3(1, 1, 1),
      new Quaternion(),
      out,
    );
    expect(hit).toBe(true);
    expect(out.x).toBeLessThan(0);
    expect(Math.abs(out.x)).toBeCloseTo(0.5, 3);
  });

  it('detects overlap with a rotated box', () => {
    const out = new Vector3();
    const rot = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 4);
    const hit = mtvAabbObb(
      new Vector3(0, 0, 0),
      new Vector3(1, 1, 1),
      new Vector3(1.4, 0, 0),
      new Vector3(1, 1, 1),
      rot,
      out,
    );
    expect(hit).toBe(true);
    expect(out.length()).toBeGreaterThan(0);
  });

  it('does not allow the player to pass through a wall', () => {
    const world = new PhysicsWorld();
    world.add(new Vector3(0, -1, 0), new Vector3(40, 1, 40), new Quaternion());
    world.add(new Vector3(0, 2, -3), new Vector3(10, 4, 1), new Quaternion());
    const player = new PlayerController();
    player.teleport(new Vector3(0, 4.5, 0), 0);
    const input = new Vector3(0, 1, 0) as unknown as import('three').Vector2;
    // Input is a Vector2-like with y = forward.
    (input as unknown as { x: number; y: number }).x = 0;
    (input as unknown as { x: number; y: number }).y = -1;
    for (let i = 0; i < 120; i++) {
      player.step(1 / 60, input, false, 0, world, false, false);
    }
    expect(player.position.z).toBeGreaterThan(-2.6);
  });
});
