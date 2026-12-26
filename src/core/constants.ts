import type {
  BallColor,
  BallState,
  CushionSegment,
  PhysicsConfig,
  PocketDefinition,
  PocketId,
  PocketJawArc,
  TableGeometry,
  Vec2,
} from './types';

/** Official WPBSA full-size 12ft snooker table dimensions (meters) */
export const TABLE_LENGTH = 3.569;
export const TABLE_WIDTH = 1.778;
export const HALF_LENGTH = TABLE_LENGTH / 2; // 1.7845 m
export const HALF_WIDTH = TABLE_WIDTH / 2; // 0.8890 m

export const BAULK_DIST_FROM_CUSHION = 0.737;
export const BAULK_LINE_X = -HALF_LENGTH + BAULK_DIST_FROM_CUSHION; // -1.0475 m
export const D_RADIUS = 0.292;

export const BALL_DIAMETER = 0.0525;
export const BALL_RADIUS = BALL_DIAMETER / 2; // 0.02625 m
export const BALL_MASS = 0.142; // kg
export const CUSHION_HEIGHT = BALL_DIAMETER * 0.635; // ~0.0333 m

export const DEFAULT_CUE_MASS = 0.51; // ~18 oz snooker cue

/** Curved snooker pocket jaw parameters (tournament tight-realistic) */
export const CORNER_JAW_RADIUS = 0.050; // 50 mm curved shoulder
export const CORNER_RAIL_SETBACK = 0.083; // Clear corner mouth = sqrt(2)*(0.083+0.050) - 0.100 = 88.1 mm

export const MIDDLE_JAW_RADIUS = 0.042; // 42 mm curved middle jaw
export const MIDDLE_RAIL_SETBACK = 0.087; // Clear middle mouth = 2*0.087 - 2*0.042 = 90.0 mm

function buildCushions(): CushionSegment[] {
  const L = HALF_LENGTH;
  const W = HALF_WIDTH;
  const dc = CORNER_RAIL_SETBACK;
  const dm = MIDDLE_RAIL_SETBACK;

  return [
    // Baulk end cushion (x = -L, normal +X)
    {
      id: 'baulk',
      a: { x: -L, y: -W + dc },
      b: { x: -L, y: W - dc },
      normal: { x: 1, y: 0 },
    },
    // Top / Black end cushion (x = +L, normal -X)
    {
      id: 'top',
      a: { x: L, y: -W + dc },
      b: { x: L, y: W - dc },
      normal: { x: -1, y: 0 },
    },
    // Left cushion (+Y, normal -Y): baulk half & top half split by middle pocket
    {
      id: 'left_baulk',
      a: { x: -L + dc, y: W },
      b: { x: -dm, y: W },
      normal: { x: 0, y: -1 },
    },
    {
      id: 'left_top',
      a: { x: dm, y: W },
      b: { x: L - dc, y: W },
      normal: { x: 0, y: -1 },
    },
    // Right cushion (-Y, normal +Y): baulk half & top half split by middle pocket
    {
      id: 'right_baulk',
      a: { x: -L + dc, y: -W },
      b: { x: -dm, y: -W },
      normal: { x: 0, y: 1 },
    },
    {
      id: 'right_top',
      a: { x: dm, y: -W },
      b: { x: L - dc, y: -W },
      normal: { x: 0, y: 1 },
    },
  ];
}

function buildJaws(): PocketJawArc[] {
  const L = HALF_LENGTH;
  const W = HALF_WIDTH;
  const dc = CORNER_RAIL_SETBACK;
  const rc = CORNER_JAW_RADIUS;
  const dm = MIDDLE_RAIL_SETBACK;
  const rm = MIDDLE_JAW_RADIUS;

  const corners: Array<{ id: PocketId; sx: number; sy: number }> = [
    { id: 'baulk_left', sx: -1, sy: 1 },
    { id: 'baulk_right', sx: -1, sy: -1 },
    { id: 'top_left', sx: 1, sy: 1 },
    { id: 'top_right', sx: 1, sy: -1 },
  ];

  const jaws: PocketJawArc[] = [];
  for (const c of corners) {
    // Tangent to long rail (y = sy*W)
    jaws.push({
      id: `${c.id}_long`,
      pocketId: c.id,
      center: { x: c.sx * (L - dc), y: c.sy * (W + rc) },
      radius: rc,
    });
    // Tangent to end rail (x = sx*L)
    jaws.push({
      id: `${c.id}_end`,
      pocketId: c.id,
      center: { x: c.sx * (L + rc), y: c.sy * (W - dc) },
      radius: rc,
    });
  }

  // Middle pockets
  const middles: Array<{ id: PocketId; sy: number }> = [
    { id: 'middle_left', sy: 1 },
    { id: 'middle_right', sy: -1 },
  ];
  for (const m of middles) {
    jaws.push({
      id: `${m.id}_baulk`,
      pocketId: m.id,
      center: { x: -dm, y: m.sy * (W + rm) },
      radius: rm,
    });
    jaws.push({
      id: `${m.id}_top`,
      pocketId: m.id,
      center: { x: dm, y: m.sy * (W + rm) },
      radius: rm,
    });
  }

  return jaws;
}

function buildPockets(): PocketDefinition[] {
  const L = HALF_LENGTH;
  const W = HALF_WIDTH;

  return [
    {
      id: 'baulk_left',
      dropCenter: { x: -(L + 0.018), y: W + 0.018 },
      dropRadius: 0.052,
      visualCenter: { x: -(L + 0.014), y: W + 0.014 },
      visualRadius: 0.056,
    },
    {
      id: 'baulk_right',
      dropCenter: { x: -(L + 0.018), y: -(W + 0.018) },
      dropRadius: 0.052,
      visualCenter: { x: -(L + 0.014), y: -(W + 0.014) },
      visualRadius: 0.056,
    },
    {
      id: 'top_left',
      dropCenter: { x: L + 0.018, y: W + 0.018 },
      dropRadius: 0.052,
      visualCenter: { x: L + 0.014, y: W + 0.014 },
      visualRadius: 0.056,
    },
    {
      id: 'top_right',
      dropCenter: { x: L + 0.018, y: -(W + 0.018) },
      dropRadius: 0.052,
      visualCenter: { x: L + 0.014, y: -(W + 0.014) },
      visualRadius: 0.056,
    },
    {
      id: 'middle_left',
      dropCenter: { x: 0, y: W + 0.058 },
      dropRadius: 0.052,
      visualCenter: { x: 0, y: W + 0.044 },
      visualRadius: 0.054,
    },
    {
      id: 'middle_right',
      dropCenter: { x: 0, y: -(W + 0.058) },
      dropRadius: 0.052,
      visualCenter: { x: 0, y: -(W + 0.044) },
      visualRadius: 0.054,
    },
  ];
}

export const SNOOKER_TABLE: TableGeometry = {
  length: TABLE_LENGTH,
  width: TABLE_WIDTH,
  halfLength: HALF_LENGTH,
  halfWidth: HALF_WIDTH,
  baulkLineX: BAULK_LINE_X,
  dRadius: D_RADIUS,
  ballRadius: BALL_RADIUS,
  ballMass: BALL_MASS,
  cushionHeight: CUSHION_HEIGHT,
  cushions: buildCushions(),
  jaws: buildJaws(),
  pockets: buildPockets(),
};

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  gravity: 9.81,
  muSlide: 0.20,
  muRoll: 0.0165,
  spinDecayZ: 10.0,
  napBias: 0.0013,
  eBallBall: 0.955,
  muBallBall: 0.042,
  eCushion: 0.62,
  muCushion: 0.115,
  eJaw: 0.68,
  muTipMax: 0.74,
  squirtFactor: 0.0075,
  fixedDt: 1 / 1000,
  maxSimTime: 18,
  recordInterval: 1 / 120,
};

/** Official WPBSA color spots (looking from baulk -X to black +X: Left = +Y, Right = -Y) */
export const SPOTS: Record<Exclude<BallColor, 'cue' | 'red'>, Vec2> = {
  green: { x: BAULK_LINE_X, y: D_RADIUS },
  brown: { x: BAULK_LINE_X, y: 0 },
  yellow: { x: BAULK_LINE_X, y: -D_RADIUS },
  blue: { x: 0, y: 0 },
  pink: { x: HALF_LENGTH / 2, y: 0 }, // +0.89225 m
  black: { x: HALF_LENGTH - 0.324, y: 0 }, // +1.4605 m
};

export const BALL_POINTS: Record<BallColor, number> = {
  cue: 0,
  red: 1,
  yellow: 2,
  green: 3,
  brown: 4,
  blue: 5,
  pink: 6,
  black: 7,
};

export const BALL_HEX_COLORS: Record<BallColor, number> = {
  cue: 0xf7f5ec,
  red: 0xb81414,
  yellow: 0xe6bc17,
  green: 0x0f7a38,
  brown: 0x6b3e1b,
  blue: 0x154db8,
  pink: 0xe87ea1,
  black: 0x161619,
};

function makeBall(id: string, color: BallColor, x: number, y: number): BallState {
  return {
    id,
    color,
    points: BALL_POINTS[color],
    pos: { x, y, z: BALL_RADIUS },
    vel: { x: 0, y: 0, z: 0 },
    omega: { x: 0, y: 0, z: 0 },
    status: 'on_table',
    motionState: 'stationary',
  };
}

/** Build standard 22-ball WPBSA starting rack */
export function createStandardRack(): BallState[] {
  const balls: BallState[] = [];

  // Cue ball positioned inside D for a classic break-off
  balls.push(makeBall('cue', 'cue', BAULK_LINE_X - 0.14, -0.11));

  // 6 Color balls
  const colors: Array<Exclude<BallColor, 'cue' | 'red'>> = [
    'yellow',
    'green',
    'brown',
    'blue',
    'pink',
    'black',
  ];
  for (const c of colors) {
    balls.push(makeBall(c, c, SPOTS[c].x, SPOTS[c].y));
  }

  // 15 Red balls triangle behind pink spot (30 µm micro-gap: non-overlapping yet engages Hertzian pack wave)
  const gap = 0.00003;
  const apexX = SPOTS.pink.x + BALL_DIAMETER + 0.0025;
  const rowDx = Math.sqrt(3) * BALL_RADIUS + gap;
  const colDy = BALL_DIAMETER + gap;

  let redIdx = 1;
  for (let row = 0; row < 5; row++) {
    const x = apexX + row * rowDx;
    for (let col = 0; col <= row; col++) {
      const y = (col - row / 2) * colDy;
      balls.push(makeBall(`red_${redIdx}`, 'red', x, y));
      redIdx++;
    }
  }

  return balls;
}

/** Practice drills for testing Soft Push, Stun, Screw, Follow, Side Spin */
export type PracticeDrillId =
  | 'standard_rack'
  | 'stun_straight'
  | 'stun_cut_30'
  | 'masse_escape'
  | 'blue_spot_drill'
  | 'cushion_side_drill';

export function createPracticeDrill(drill: PracticeDrillId): BallState[] {
  if (drill === 'masse_escape') {
    // A full-ball obstruction, 34 cm into the one-metre line to the red.
    return [
      makeBall('cue', 'cue', -0.55, 0),
      makeBall('blue', 'blue', -0.21, 0),
      makeBall('red_1', 'red', 0.45, 0),
    ];
  }
  if (drill === 'standard_rack') {
    const rack = createStandardRack();
    // Reproducible D placement for the two-cushion safety lesson.
    Object.assign(rack.find((ball) => ball.id === 'cue')!.pos, { x: -1.14678, y: 0.18104 });
    return rack;
  }
  if (drill === 'stun_straight') {
    // 70 cm of travel to contact, straight into the left middle pocket.
    return [
      makeBall('cue', 'cue', 0, 0.28 - BALL_DIAMETER - 0.7),
      makeBall('red_1', 'red', 0, 0.28),
      makeBall('blue', 'blue', -0.5, 0.45),
      makeBall('pink', 'pink', SPOTS.pink.x, SPOTS.pink.y),
      makeBall('black', 'black', SPOTS.black.x, SPOTS.black.y),
    ];
  }
  if (drill === 'stun_cut_30') {
    // Measure the cut at contact, not between the initial ball centres.
    const red = makeBall('red_1', 'red', 1.25, 0.42);
    const pocket = SNOOKER_TABLE.pockets.find((p) => p.id === 'top_left')!.dropCenter;
    const normal = Math.atan2(pocket.y - red.pos.y, pocket.x - red.pos.x);
    const line = normal - Math.PI / 6;
    return [
      makeBall('cue', 'cue',
        red.pos.x - BALL_DIAMETER * Math.cos(normal) - 0.7 * Math.cos(line),
        red.pos.y - BALL_DIAMETER * Math.sin(normal) - 0.7 * Math.sin(line)),
      red,
      makeBall('black', 'black', SPOTS.black.x, SPOTS.black.y),
    ];
  }
  if (drill === 'blue_spot_drill') {
    // Mid-table positional practice around blue/pink/black
    return [
      makeBall('cue', 'cue', -0.5, -0.2),
      makeBall('red_1', 'red', 0.35, -0.35),
      makeBall('red_2', 'red', 0.62, 0.28),
      makeBall('red_3', 'red', 1.12, -0.18),
      makeBall('blue', 'blue', SPOTS.blue.x, SPOTS.blue.y),
      makeBall('pink', 'pink', SPOTS.pink.x, SPOTS.pink.y),
      makeBall('black', 'black', SPOTS.black.x, SPOTS.black.y),
    ];
  }
  // cushion_side_drill: straight at left cushion to clearly see Running vs Check Side
  return [
    makeBall('cue', 'cue', 0.0, 0.0),
    makeBall('red_1', 'red', 0.9, 0.55),
    makeBall('blue', 'blue', -0.8, 0.4),
  ];
}
