// Run via tsx in each worktree. Compare the complete deterministic event and result streams.
import { AdvancedPhysicsEngine } from '../../src/physics/advancedEngine';
import { DEFAULT_CUE_MASS, SNOOKER_TABLE, createStandardRack } from '../../src/core/constants';
import { POOL_TABLE, poolRack } from '../../src/eight/equipment';
const rows: unknown[] = [];
for (const eight of [false, true]) {
  const engine = new AdvancedPhysicsEngine({}, eight ? POOL_TABLE : SNOOKER_TABLE);
  for (const [a, speed, x, y, pitch] of [
    [0, 6, 0, 0, 0.03],
    [0.063, 3.2, 0, 0.008, 0.035],
    [0.47, 1.7, 0, -0.009, 0.026],
    [0.4, 2.6, 0.009, -0.005, 0.041],
    [-0.36, 1.94, -0.008, 0.005, 0.038],
    [0.02, 0.4, 0, 0, 0.04],
    [0.188, 2.7, 0.008, -0.01, 0.92],
    [0.135, 1.1, 0, 0, 0.034],
  ]) {
    const input = eight ? poolRack() : createStandardRack();
    const { events, finalBalls, duration, telemetry } = engine.simulateShot(
      input,
      {
        aimAngle: a,
        elevation: pitch,
        cueSpeed: speed,
        cueMass: DEFAULT_CUE_MASS,
        tipOffsetX: x,
        tipOffsetY: y,
        lateralErrorRad: 0,
        chalkLevel: 1,
      },
      false,
    );
    rows.push({ events, finalBalls, duration, telemetry });
  }
}
process.stdout.write(JSON.stringify(rows));
