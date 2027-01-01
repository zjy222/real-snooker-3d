import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Mesh } from 'three';
import { createStandardRack, SNOOKER_TABLE } from '../src/core/constants';
import { POOL_TABLE } from '../src/eight/equipment';
import { findBridge } from '../src/render/bridge';
import { backRail } from '../src/render/striker';
import { tournamentHall, venueOf, designs } from '../src/render/arenaDesign';

it('venue indexes remain compatible with old saves', () => {
  expect([0, 1, 2, 3, 4, 5, -1, NaN, 9].map(venueOf)).toEqual([0, 1, 2, 3, 4, 5, 0, 0, 0]);
  expect(designs.length).toBe(6);
  expect(['world', 'uk', 'masters', 'tour'].map((id) => tournamentHall(id, id === 'masters'))).toEqual([
    1, 2, 4, 0,
  ]);
});

it('Blender assets load in Three with independent, bounded contact shapes', async () => {
  for (const name of ['bridgeHD', 'pinchHD', 'atelier', 'theatreLeg', 'caromLeg']) {
    const bytes = readFileSync('src/render/models/' + name + '.glb');
    const glb = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
    expect(glb.scene.children.length).toBeGreaterThan(0);
    if (name === 'bridgeHD') {
      const hand = glb.scene.getObjectByName('Bridge') as Mesh;
      expect(Object.keys(hand.morphTargetDictionary!)).toEqual([
        'Low',
        'Arch',
        'Heel',
        'Pad0',
        'Pad1',
        'Pad2',
        'Pad3',
        'Fan',
        'Cushion',
        'Tripod',
        'Steep',
        'Release',
      ]);
      for (const morph of hand.geometry.morphAttributes.position) {
        for (const delta of morph.array)
          if (!Number.isFinite(delta) || Math.abs(delta) > 0.06) throw Error('invalid corrective delta');
      }
    }
  }
});

for (const table of [SNOOKER_TABLE, POOL_TABLE]) {
  describe('table ' + table.length, () => {
    it('checks the rear clearance along the shaft', () => {
      expect(backRail(0, 0, 0, table)).toBeCloseTo(table.halfLength);
      expect(backRail(0, 0, Math.PI / 2, table)).toBeCloseTo(table.halfWidth);
      expect(backRail(-table.halfLength + 0.18, 0.2, 0, table)).toBeCloseTo(0.18);
    });
    for (const [k, pitch] of [0.03, 0.11, 0.24, 0.36, 0.64, 1.09].entries()) {
      for (const sign of [-1, 1]) {
        it('holds its support point on axis ' + k + '/' + sign, () => {
          const angle = sign * 0.28;
          const p = { x: 0, y: 0, z: table.ballRadius * (1 + Math.sin(pitch)) };
          const pose = findBridge(table, [], p, angle, pitch)!;
          expect(pose).toBeTruthy();
          expect(pose.base + 0.035 + pose.lift).toBeCloseTo(
            p.z + Math.hypot(pose.x, pose.z) * Math.tan(pitch),
            6,
          );
        });
      }
    }
    for (const pitch of [0.02, 0.12, 0.37])
      it('does not invent support in a crowd ' + pitch, () => {
        const blockers = createStandardRack().map((b, i) => ({
          ...b,
          pos: { x: -0.05 - 0.025 * i, y: 0, z: table.ballRadius },
        }));
        expect(findBridge(table, blockers, { x: 0, y: 0, z: 0.032 }, 0, pitch)).toBeNull();
      });
    it('tracks all six slow, oblique and fast drops down the correct runner', async () => {
      vi.resetModules();
      vi.doMock('../src/render/tableProfile', () => ({ BALL_RADIUS: table.ballRadius, TABLE: table }));
      try {
        const { PocketDropAnimator } = await import('../src/render/pocketDropAnimator');
        for (const p of table.pockets)
          for (const [speed, side] of [
            [0.015, 0],
            [0.97, 0.71],
            [3.8, 0.1],
          ]) {
            const anim = new PocketDropAnimator(),
              mesh = new Mesh(),
              m = new Map([['test', mesh]]);
            const a = Math.atan2(p.dropCenter.y, p.dropCenter.x) + side;
            const dx = Math.cos(a),
              dy = Math.sin(a);
            anim.startDrop(
              'test',
              p,
              {
                x: p.dropCenter.x - p.dropRadius * dx,
                y: p.dropCenter.y - p.dropRadius * dy,
                z: table.ballRadius,
              },
              { x: speed * dx, y: speed * dy, z: 0 },
              { x: 0, y: 0, z: 0 },
            );
            const onRunnerEntry = vi.fn(),
              onRunnerStop = vi.fn();
            for (let i = 0; i < 50; i++) anim.update(0.06, m, new Map(), { onRunnerEntry, onRunnerStop });
            expect(onRunnerEntry).toHaveBeenCalledTimes(1);
            expect(onRunnerStop).toHaveBeenCalledTimes(1);
            expect(mesh.position.y).toBeLessThan(-0.1);
            expect(anim.hasActiveDrops()).toBe(false);
          }
      } finally {
        vi.doUnmock('../src/render/tableProfile');
        vi.resetModules();
      }
    });
  });
}
