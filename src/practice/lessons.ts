import { BALL_DIAMETER, DEFAULT_CUE_MASS, SNOOKER_TABLE, type PracticeDrillId } from '../core/constants';
import type { BallState, PocketId, ShotInput, ShotSimulationResult } from '../core/types';
import { computeCueClearance, NATURAL_ELEVATION } from '../controls/cueClearance';
import { CUE_SPEED_LIMIT, type PowerGear } from '../controls/strokeController';

export interface Lesson {
  name: string;
  aim: string;
  delivery: string;
  observe: string;
  line: PocketId | number;
  tip: [number, number]; // horizontal and vertical offsets in mm
  speed: number;
  pull: number; // peak distance on the player's Ctrl readout, cm
  gear: PowerGear;
  masse?: { elevationDeg: number; around: '左' | '右' };
}

function masseLesson(around: '左' | '右'): Lesson {
  const left = around === '左';
  const spin = left ? '右' : '左';
  return {
    name: `${around}绕 · ${spin}塞`,
    line: ((left ? 20 : -20) * Math.PI) / 180,
    tip: [left ? 9 : -9, 0],
    speed: 2,
    pull: 16,
    gear: 'normal',
    masse: { elevationDeg: 55, around },
    aim: `蓝球挡住了红球。以两球连线为准，向${around}偏 20°，给母球留出绕行空间。`,
    delivery: `按住左键，击点从球心向${spin}移 9 mm，保持同高。${spin}塞会让母球向${spin}弯回来。`,
    observe: `看母球从蓝球${around}侧绕过，向${spin}弯回，直接碰到红球。无需进袋。`,
  };
}

// Fixed, reproducible examples. The competitive AI's random execution error would
// make the illustrated contact point disagree with the shot being demonstrated.
export const lessons: Record<PracticeDrillId, Lesson[]> = {
  masse_escape: [masseLesson('左'), masseLesson('右')],
  stun_straight: [
    {
      name: '定杆',
      line: 'middle_left',
      tip: [0, -6],
      speed: 2,
      pull: 16,
      gear: 'normal',
      aim: '瞄红球正中，让母球、红球和中袋排成直线。',
      delivery: '中等发力，直线送杆。用一点低杆抵消这段距离产生的前滚。',
      observe: '看红球进中袋，母球在接触处附近停下。',
    },
    {
      name: '轻推',
      line: 'middle_left',
      tip: [0, 0],
      speed: 1,
      pull: 10,
      gear: 'soft',
      aim: '沿同一条直线打红球正中。按 X 将击点归中。',
      delivery: '短拉杆，平顺向前轻推。给母球足够时间自然前滚。',
      observe: '红球进中袋后，观察母球向前跟进的距离。',
    },
    {
      name: '低杆',
      line: 'middle_left',
      tip: [0, -12],
      speed: 2,
      pull: 16,
      gear: 'normal',
      aim: '瞄红球正中。与定杆用相同杆速，只把击点再下移 6 毫米。',
      delivery: '保持球杆平稳，直线送出。碰到红球时还要留有反旋。',
      observe: '注意母球先停顿，再沿来路回拉。',
    },
  ],
  stun_cut_30: [
    {
      name: '30° 斯登切球',
      line: 'top_left',
      tip: [0, -6],
      speed: 2,
      pull: 16,
      gear: 'normal',
      aim: '瞄红球右半边，约半球厚，送往黑球端左角袋。',
      delivery: '不加左右塞。中等发力，直线送杆，让低杆反旋在碰球前刚好耗尽。',
      observe: '红球进角袋，母球向右横移。观察两球刚分开时接近直角的路线。',
    },
  ],
  cushion_side_drill: [
    {
      name: '顺塞',
      line: 1.25,
      tip: [7, 0],
      speed: 1.45,
      pull: 13,
      gear: 'normal',
      aim: '斜打左长库，瞄中袋往黑球端约 29 厘米处。这一杆只练吃库。',
      delivery: '这条线路用右塞，击点与球心等高。中轻力出杆，保持球杆走直。',
      observe: '顺塞让反弹线路沿库边展开。对比同一瞄向、同一杆速下的反塞。',
    },
    {
      name: '反塞',
      line: 1.25,
      tip: [-7, 0],
      speed: 1.45,
      pull: 13,
      gear: 'normal',
      aim: '瞄准相同的左长库位置，保持与顺塞相同的角度。',
      delivery: '改用左塞，击点与球心等高。保持中轻力，只换塞的方向。',
      observe: '反塞收窄反弹角，母球近乎垂直离开长库。',
    },
  ],
  blue_spot_drill: [
    {
      name: '打红叫蓝',
      line: 'top_right',
      tip: [0, -9],
      speed: 1.7,
      pull: 14,
      gear: 'normal',
      aim: '厚打偏右的近端红球左侧，送往黑球端右角袋。先看蓝球的下一杆线路。',
      delivery: '中轻力带低杆，限制母球前冲，给蓝球留出角度。',
      observe: '看母球停在蓝球右侧，下一杆尝试将蓝球送入开球端左角袋。',
    },
  ],
  standard_rack: [
    {
      name: '两库回防',
      line: -0.014443,
      tip: [3.2, -2.6],
      speed: 4.3,
      pull: 33,
      gear: 'power',
      aim: '从 D 区左侧出发，薄擦红堆左外角。首要目标是把母球送回开球区。',
      delivery: '稍偏右下，拉长后摆，停稳再向前加速。厚薄比单纯加力更重要。',
      observe: '看母球依次碰黑球端底库和左长库，再回到开球线后。',
    },
  ],
};

export function lessonShot(lesson: Lesson, balls: readonly BallState[]): ShotInput {
  let aimAngle: number;
  if (typeof lesson.line === 'number') {
    aimAngle = lesson.line;
  } else {
    const cue = balls.find((b) => b.id === 'cue')!.pos;
    const red = balls.find((b) => b.id === 'red_1')!.pos;
    const pocket = SNOOKER_TABLE.pockets.find((p) => p.id === lesson.line)!.dropCenter;
    const normal = Math.atan2(pocket.y - red.y, pocket.x - red.x);
    aimAngle = Math.atan2(
      red.y - BALL_DIAMETER * Math.sin(normal) - cue.y,
      red.x - BALL_DIAMETER * Math.cos(normal) - cue.x,
    );
  }
  const tipOffsetY = lesson.tip[1] / 1000;
  return {
    aimAngle,
    tipOffsetX: lesson.tip[0] / 1000,
    tipOffsetY,
    elevation: Math.max(
      lesson.masse ? (lesson.masse.elevationDeg * Math.PI) / 180 : NATURAL_ELEVATION,
      computeCueClearance(balls, aimAngle, tipOffsetY).minElevation,
    ),
    cueMass: DEFAULT_CUE_MASS,
    cueSpeed: lesson.speed,
    chalkLevel: 1,
    lateralErrorRad: 0,
  };
}

export function feedback(lesson: Lesson, result: ShotSimulationResult): string {
  const { shot, events, telemetry } = result;
  if (telemetry.miscued) return '滑杆了，先按 C 擦粉，击点向球心收一点。';
  if (events.some((e) => e.type === 'double_hit')) return '连击了。缩短送杆，触球时停住鼠标或立刻回拉。';
  const scratch = events.some((e) => e.ballId === 'cue' && e.type === 'ball_pocket');
  if (lesson.masse) {
    const first = events.find(
      (e) => e.type === 'ball_ball' || e.type === 'ball_cushion' || e.type === 'ball_jaw',
    );
    const angle = (shot.elevation * 180) / Math.PI;
    const speed = shot.cueSpeed.toFixed(2);
    if (events.some((e) => e.type === 'ball_off_table')) return '球跳出台面了。按 2 选标准档，减慢送杆速度。';
    if (first?.type === 'ball_ball' && telemetry.firstHitBallId === 'red_1') {
      if (scratch) return '已绕蓝碰红，但母球落袋了。再检查击点和送杆速度。';
      const blue = result.initialBalls.find((b) => b.id === 'blue')?.pos;
      if (blue) {
        for (const frame of result.frames) {
          if (frame.time >= first.time) break;
          const white = frame.balls.find((b) => b.id === 'cue');
          if (!white || white.pos.x < blue.x) continue;
          if (Math.abs(white.pos.y - blue.y) < BALL_DIAMETER - 0.001)
            return '母球越过了蓝球。试着放慢送杆，让母球沿台面绕行。';
          const side = white.pos.y > blue.y ? '左' : '右';
          return `成功！从${side}侧绕蓝，先碰红球。抬杆 ${angle.toFixed(1)}°，杆速 ${speed} m/s。`;
        }
      }
    }
    const reason = scratch
      ? '母球落袋。'
      : telemetry.firstHitBallId === 'blue' && first?.type === 'ball_ball'
        ? '先碰到蓝球。'
        : first && first.type !== 'ball_ball'
          ? '先碰库了。'
          : '没碰到红球。';
    const delta = shot.aimAngle + (shot.lateralErrorRad ?? 0) - Number(lesson.line);
    const miss = (Math.atan2(Math.sin(delta), Math.cos(delta)) * 180) / Math.PI;
    if (Math.abs(miss) > 1)
      return reason + `向${miss > 0 ? '右' : '左'}调 ${Math.abs(miss).toFixed(1)}°，或点「跟练」自动对准。`;
    if (Math.abs(angle - lesson.masse.elevationDeg) > 1)
      return (
        reason +
        `本杆 ${angle.toFixed(1)}°，按住 E ${angle < lesson.masse.elevationDeg ? '抬高' : '压低'}杆尾到 ${lesson.masse.elevationDeg}°。`
      );
    if (Math.abs(shot.tipOffsetX * 1000 - lesson.tip[0]) > 0.6 || Math.abs(shot.tipOffsetY * 1000) > 0.6)
      return (
        reason +
        `按 X 归中，按住左键向${lesson.tip[0] > 0 ? '右' : '左'}移 ${Math.abs(lesson.tip[0])} mm，对准金圈。`
      );
    if (Math.abs(shot.cueSpeed - lesson.speed) > 0.08)
      return (
        reason +
        `实测 ${speed} m/s，向前送杆再${shot.cueSpeed > lesson.speed ? '慢' : '快'}一点，目标 ${lesson.speed.toFixed(2)} m/s。`
      );
    return reason + '按 R 重打，配合 Shift 微调击点和杆角。';
  }
  if (scratch) return '母球落袋，先检查击球厚薄和出杆速度。';
  const difference = shot.cueSpeed - lesson.speed;
  if (Math.abs(difference) > 0.15) {
    return `实测 ${shot.cueSpeed.toFixed(2)} m/s，下次${difference > 0 ? '放慢' : '加快'}向前送杆的速度。`;
  }
  const dx = shot.tipOffsetX * 1000 - lesson.tip[0];
  const dy = shot.tipOffsetY * 1000 - lesson.tip[1];
  if (Math.max(Math.abs(dx), Math.abs(dy)) > 1.2) {
    const horizontal = Math.abs(dx) > Math.abs(dy);
    const direction = horizontal ? (dx > 0 ? '左' : '右') : dy > 0 ? '下' : '上';
    return `杆速接近示范。击点再向${direction}移约 ${Math.abs(horizontal ? dx : dy).toFixed(1)} 毫米。`;
  }
  if (typeof lesson.line === 'string') {
    if (!events.some((e) => e.type === 'ball_pocket' && e.ballId === 'red_1' && e.pocketId === lesson.line))
      return '杆速和击点接近了。按住 Shift 微调瞄向，再试一次。';
    const angle = telemetry.firstHitSeparationAngleDeg;
    if (lesson.line === 'top_left' && angle != null)
      return `红球进袋，两球分离角 ${angle.toFixed(1)}°。注意母球的横移方向。`;
    return '红球进袋，杆速和击点接近示范。再比较母球停在哪里。';
  }
  return '杆速和击点接近示范，再观察碰库位置和反弹方向。';
}

export const gearNames: Record<PowerGear, string> = { soft: '1 轻推', normal: '2 标准', power: '3 大力' };
export function speedPercent(lesson: Lesson) {
  return (100 * lesson.speed) / CUE_SPEED_LIMIT[lesson.gear];
}
