import { describe, expect, it } from 'vitest';
import { createStandardRack, SNOOKER_TABLE } from '../src/core/constants';
import { POOL_TABLE } from '../src/eight/equipment';
import type { PhysicsEvent } from '../src/core/types';
import { findBridge } from '../src/render/bridge';
import { cameraSettings } from '../src/render/cameraSettings';
import { returnsFor } from '../src/render/referee';

describe('球员视角与比赛演出', () => {
  it('默认保留转播视角，尊重减少动态效果和手架选项', () => {
    expect(cameraSettings(null, false)).toMatchObject({ hands: true, immersive: false });
    expect(cameraSettings(null, true)).toMatchObject({ hands: false, immersive: false });
    expect(cameraSettings({ hands: false, immersive: true }, false)).toMatchObject({
      hands: false,
      immersive: true,
    });
    expect(cameraSettings({ hands: 1, immersive: 'yes' }, true).hands).toBe(false);
  });
  for (const table of [SNOOKER_TABLE, POOL_TABLE]) {
    it('手架跟随杆轴且不改动球位，台长 ' + table.length, () => {
      const balls = createStandardRack().slice(0, 1);
      balls[0].pos = { x: 0, y: 0, z: table.ballRadius };
      const before = structuredClone(balls);
      for (const pitch of [0.028, 0.226, 0.58, 1.08, 1.3]) {
        const contact = {
          x: -table.ballRadius * Math.cos(pitch),
          y: 0,
          z: table.ballRadius * (1 + Math.sin(pitch)),
        };
        const pose = findBridge(table, balls, contact, 0, pitch)!;
        expect(pose).not.toBeNull();
        expect(pose.base + pose.lift + 0.035).toBeCloseTo(
          contact.z + (contact.x - pose.x) * Math.tan(pitch),
          7,
        );
        expect(pose.kind).toBe(pitch > 0.52 ? 'masse' : pitch > 0.1 ? 'raised' : 'open');
      }
      expect(balls).toEqual(before);
    });
    it('靠库寻找支撑，避开袋口和被占据的手架位置，台宽 ' + table.width, () => {
      const pos = { x: -table.halfLength + 0.075, y: 0.25, z: 0.037 };
      expect(findBridge(table, [], pos, 0, 0.19)?.kind).toBe('rail');
      const balls = createStandardRack().map((b, i) => ({
        ...b,
        pos: { x: -0.045 - i * 0.026, y: 0, z: table.ballRadius },
      }));
      expect(findBridge(table, balls, { x: 0, y: 0, z: 0.03 }, 0, 0.03)).toBeNull();
      expect(
        findBridge(table, [], { x: -table.halfLength, y: table.halfWidth, z: 0.035 }, 0, 0.03),
      ).toBeNull();
    });
  }
  it('裁判仅复位规则要求回台的彩球，包括原点被占用时的实际位置', () => {
    const initialBalls = createStandardRack();
    const after = structuredClone(initialBalls);
    const black = after.find((b) => b.color === 'black')!;
    black.pos.x = 1.13;
    const pink = after.find((b) => b.color === 'pink')!;
    pink.status = 'potted';
    const events: PhysicsEvent[] = [after[0], pink, after.find((b) => b.color === 'red')!, black, black].map(
      (b, i) => ({
        type: 'ball_pocket',
        time: i,
        ballId: b.id,
        impactSpeed: 0.3,
        position: b.pos,
        pocketId: SNOOKER_TABLE.pockets[0].id,
      }),
    );
    const snapshot = structuredClone(after);
    const jobs = returnsFor({ events, initialBalls }, after);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].spot.x).toBe(1.13);
    expect(jobs[0].pickup.y).toBeLessThan(0);
    expect(after).toEqual(snapshot);
  });
});
