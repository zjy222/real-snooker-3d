export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type BallColor =
  | 'cue'
  | 'red'
  | 'yellow'
  | 'green'
  | 'brown'
  | 'blue'
  | 'pink'
  | 'black';

export type BallStatus = 'on_table' | 'potted' | 'off_table';

export type BallMotionState =
  | 'stationary'
  | 'sliding'
  | 'rolling'
  | 'spinning'
  | 'airborne';

export interface BallState {
  id: string;
  color: BallColor;
  points: number;
  pos: Vec3;
  vel: Vec3;
  omega: Vec3;
  status: BallStatus;
  motionState: BallMotionState;
  pocketedIn?: PocketId;
}

export type PocketId =
  | 'baulk_left'
  | 'baulk_right'
  | 'middle_left'
  | 'middle_right'
  | 'top_left'
  | 'top_right';

export interface CushionSegment {
  id: string;
  a: Vec2;
  b: Vec2;
  /** Unit normal pointing inward toward the playing surface */
  normal: Vec2;
}

export interface PocketJawArc {
  id: string;
  pocketId: PocketId;
  center: Vec2;
  radius: number;
}

export interface PocketDefinition {
  id: PocketId;
  /** Center of the drop zone circle where a ball falls into the pocket */
  dropCenter: Vec2;
  dropRadius: number;
  /** Visual cup center for 3D rendering */
  visualCenter: Vec2;
  visualRadius: number;
}

export interface TableGeometry {
  length: number;
  width: number;
  halfLength: number;
  halfWidth: number;
  baulkLineX: number;
  dRadius: number;
  ballRadius: number;
  ballMass: number;
  cushionHeight: number;
  cushions: CushionSegment[];
  jaws: PocketJawArc[];
  pockets: PocketDefinition[];
}

export interface PhysicsConfig {
  gravity: number;
  /** Ball-cloth sliding friction coefficient */
  muSlide: number;
  /** Ball-cloth rolling resistance coefficient */
  muRoll: number;
  /** Spin deceleration rate for vertical spin omega.z (rad/s^2) */
  spinDecayZ: number;
  /** Subtle cloth nap resistance bias along +X (with nap) vs -X (against nap) */
  napBias: number;
  /** Ball-ball restitution */
  eBallBall: number;
  /** Ball-ball tangential friction (drives CIT and SIT) */
  muBallBall: number;
  /** Cushion base restitution */
  eCushion: number;
  /** Cushion tangential friction (drives running/check side) */
  muCushion: number;
  /** Jaw restitution */
  eJaw: number;
  /** Tip-ball friction coefficient (scaled by chalkLevel) */
  muTipMax: number;
  /** Squirt / deflection coefficient (depends on cue shaft end-mass) */
  squirtFactor: number;
  /** Fixed simulation substep (seconds), e.g., 1 / 1000 */
  fixedDt: number;
  /** Max simulation time safeguard (seconds) */
  maxSimTime: number;
  /** Snapshot recording interval for rendering playback (seconds), e.g., 1 / 120 */
  recordInterval: number;
}

export interface ShotInput {
  /** Horizontal aim angle in radians (0 = +X, +PI/2 = +Y) */
  aimAngle: number;
  /** Cue elevation angle in radians (>= 0) */
  elevation: number;
  /** Tip horizontal offset in meters (+ = right English, - = left English) */
  tipOffsetX: number;
  /** Tip vertical offset in meters (+ = topspin/follow, - = backspin/stun/screw) */
  tipOffsetY: number;
  /** Forward cue velocity at impact in m/s */
  cueSpeed: number;
  /** Cue mass in kg (default ~0.51 kg) */
  cueMass: number;
  /** Chalk coverage in [0, 1] */
  chalkLevel: number;
  /** Optional stroke straightness error in radians */
  lateralErrorRad: number;
  /** Peak forward travel commanded past impact (metres). Absent on legacy and simulated strokes. */
  followThrough?: number;
}

export type PhysicsEventType =
  | 'cue_impact'
  | 'miscue'
  | 'double_hit'
  | 'ball_ball'
  | 'ball_cushion'
  | 'ball_jaw'
  | 'ball_pocket'
  | 'ball_off_table';

export interface PhysicsEvent {
  time: number;
  type: PhysicsEventType;
  ballId: string;
  otherBallId?: string;
  cushionId?: string;
  jawId?: string;
  pocketId?: PocketId;
  /** Relative impact speed in m/s (useful for dynamic audio loudness & pitch) */
  impactSpeed: number;
  position: Vec3;
}

export interface FrameBallSnapshot {
  id: string;
  pos: Vec3;
  vel: Vec3;
  omega: Vec3;
  status: BallStatus;
  motionState: BallMotionState;
}

export interface SimulationFrame {
  time: number;
  balls: FrameBallSnapshot[];
}

export interface ShotTelemetry {
  cueBallInitialSpeed: number;
  cueBallInitialOmega: Vec3;
  miscued: boolean;
  /** Time (s) when cue ball first transitioned from sliding to rolling, if any */
  firstRollingTime: number | null;
  /** Distance (m) cue ball traveled before first impact with another ball */
  distanceToFirstHit: number | null;
  /** Separation angle (deg) between cue ball and object ball immediately after first collision */
  firstHitSeparationAngleDeg: number | null;
  firstHitBallId: string | null;
}

export interface ShotSimulationResult {
  shot: ShotInput;
  initialBalls: BallState[];
  finalBalls: BallState[];
  duration: number;
  events: PhysicsEvent[];
  frames: SimulationFrame[];
  telemetry: ShotTelemetry;
}

export interface TouchingBallInfo {
  ballId: string;
  color: BallColor;
  /** Unit vector from cue ball center to touching ball center */
  direction: Vec2;
}

export interface IPhysicsEngine {
  readonly name: string;
  readonly config: PhysicsConfig;
  readonly table: TableGeometry;

  /** Run a full deterministic shot simulation until all balls settle */
  simulateShot(balls: readonly BallState[], shot: ShotInput): ShotSimulationResult;

  /** Compute cue ball initial velocity/spin right after cue impact (for preview & testing) */
  computeCueImpact(shot: ShotInput): {
    vel: Vec3;
    omega: Vec3;
    miscued: boolean;
  };

  /** Check whether a candidate cue ball (x, y) is legally inside the D and non-overlapping */
  isValidDPosition(pos: Vec2, otherBalls: readonly BallState[]): boolean;

  /** Detect any balls currently touching the cue ball (WPBSA Touching Ball rule) */
  detectTouchingBalls(balls: readonly BallState[]): TouchingBallInfo[];
}
