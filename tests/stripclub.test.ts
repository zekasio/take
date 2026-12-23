import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentToMap, parseBinary } from '../src/parser';

const path = resolve(process.cwd(), 'public/maps/strip_club.rbxl');

describe('strip_club.rbxl smoke test', () => {
  const bytes = readFileSync(path);
  const doc = parseBinary(bytes, 'strip_club.rbxl');
  const map = documentToMap(doc);

  it('keeps the map geometry upright', () => {
    expect(map.parts.length).toBeGreaterThan(1000);
    // A rotated orient table used to tip every floor onto its side. A floor
    // part keeps its Y axis pointing up: rotation[4] near 1 or -1.
    const floors = map.parts.filter((p) => p.size[1] < 1 && p.size[0] > 4 && p.size[2] > 4);
    const upright = floors.filter((p) => Math.abs(Math.abs(p.rotation[4]!) - 1) < 0.01);
    expect(floors.length).toBeGreaterThan(0);
    expect(upright.length / floors.length).toBeGreaterThan(0.9);
  });

  it('keeps seats and drops negate parts', () => {
    expect(map.parts.some((p) => p.isSeat)).toBe(true);
    expect(map.parts.some((p) => p.className === 'NegateOperation')).toBe(false);
  });

  it('keeps every decal and the map sounds', () => {
    const decalCount = map.parts.reduce((sum, p) => sum + (p.decals?.length ?? 0), 0);
    expect(decalCount).toBeGreaterThan(0);
    expect(map.sounds.length).toBeGreaterThan(0);
  });

  it('reads every chunk without property errors and keeps warnings short', () => {
    const noisy = doc.warnings.filter((w) => /PROP|String length|üst nesne bulunamadı/i.test(w));
    expect(noisy).toEqual([]);
    // Services live under the DataModel, which files omit: that is not a fault.
    expect(doc.warnings.some((w) => /AssetService|CollectionService|HttpService/.test(w) && /üst/i.test(w))).toBe(false);
    expect(doc.warnings.length).toBeLessThanOrEqual(6);
  });

  it('reports the parsed feature counts', () => {
    const seats = map.parts.filter((p) => p.isSeat).length;
    const meshes = map.parts.filter((p) => p.mesh).length;
    const meshParts = map.parts.filter((p) => p.mesh?.kind === 'meshpart').length;
    const specialMeshes = map.parts.filter((p) => p.mesh?.kind !== undefined && p.mesh.kind !== 'meshpart').length;
    const decals = map.parts.reduce((sum, p) => sum + (p.decals?.length ?? 0), 0);
    const surfaces = map.parts.filter((p) => p.surface).length;
    const clicks = map.parts.filter((p) => p.clickDistance !== undefined).length;
    const spawns = map.spawns.length;
    console.log(
      `strip_club: parts=${map.parts.length} seats=${seats} meshes=${meshes} meshParts=${meshParts} special=${specialMeshes} decals=${decals} surfaces=${surfaces} clicks=${clicks} lights=${map.lights.length} sounds=${map.sounds.length} spawns=${spawns}`,
    );
    expect(spawns).toBeGreaterThan(0);
  });
});
