import { cameraPanel, bindCameraPanel } from './render/cameraPanel';
import { previewKey } from './audio/referee';
import * as cup from './match/competition';
import { checkpoint, type Recovery } from './match/recovery';
import { deskMarkup, MatchDesk, stats, board, formatsHtml, options } from './match/desk';
import { styles, playingProfile, type PlayerTraits } from './ai/tacticalAI';
import { aiBlackChoice, showBlackToss } from './match/blackToss';
import { Solver } from './simulation/solver';
import { concede } from './simulation/jobs';
import { previewSpeed, tableEngine, type Pace } from './physics/cloth';
import { closeDelivery } from './physics/tipTravel';
import { reaction, type Reaction } from './audio/audience';
import { Studio, decode, encode, type Layout } from './practice/studio';
import { Review } from './render/review';
import { walkKey } from './render/walkCamera';
import { PracticeCoach } from './practice/coach';
import { lessons, lessonShot } from './practice/lessons';
import { seal } from './identity';
import './style.css';
import { isEight, TABLE, BALL_RADIUS, BAULK_LINE_X, D_RADIUS } from './render/tableProfile';
import * as eight from './eight/rules';
import { poolPhysics } from './eight/ai';
import { OpeningRotation } from './ai/openings';
import { numberOf } from './eight/equipment';
import { objective, remaining, groupName, breakDialog } from './eight/hud';
import {
  DEFAULT_CONCEDE_MARGIN,
  finalColourOn,
  type AIAction,
  type AIDifficulty,
} from './ai';
import { SnookerSoundEngine } from './audio/soundEngine';
import { computeCueClearance, NATURAL_ELEVATION } from './controls/cueClearance';
import { MouseStrokeController, type PowerGear } from './controls/strokeController';
import { BALL_HEX_COLORS, createPracticeDrill, type PracticeDrillId } from './core/constants';
import type {
  BallColor,
  BallState,
  ShotInput,
  ShotSimulationResult,
  Vec2,
} from './core/types';
import {
  SnookerOnlineClient,
  type OnlineConnectionStatus,
  type OnlinePlayerSummary,
} from './net/onlineClient';
import type { LiveAimPayload } from './net/protocol';
import { defaultPhysicsEngine as snookerPhysics } from './physics';
import { SnookerSceneManager, type AimAidLevel, type CameraMode } from './render/sceneManager';
import {
  applyFoulDecision as snookerApplyFoulDecision,
  chooseBlackOrder,
  concedeFrame,
  createNewFrame as snookerCreateNewFrame,
  declareFreeBall,
  nominateColor,
  placeCueBallInD as snookerPlaceCueBallInD,
} from './rules/snookerRules';
import type {
  ColorBall,
  FoulDetail,
  FoulReason,
  PlayerIndex,
  ShotEvaluation,
  SnookerMatchState,
} from './rules/types';

const defaultPhysicsEngine = isEight ? poolPhysics : snookerPhysics;
const createNewFrame = isEight ? eight.newRack : snookerCreateNewFrame;
const evaluateShot = isEight ? eight.judge : cup.judge;
const placeCueBallInD = (s: SnookerMatchState, p: Vec2) =>
  isEight ? eight.place(s, p) : s.tour?.anywhere ? cup.placeAnywhere(s, p) : snookerPlaceCueBallInD(s, p);
const applyFoulDecision = isEight ? eight.decide : snookerApplyFoulDecision;

type AppMode = 'ai' | 'local_1v1' | 'online_1v1' | 'practice';

const COLOR_LABELS: Record<BallColor, string> = {
  cue: '白球',
  red: '红球',
  yellow: '黄球(2)',
  green: '绿球(3)',
  brown: '棕球(4)',
  blue: '蓝球(5)',
  pink: '粉球(6)',
  black: '黑球(7)',
};

const FOUL_LABELS: Record<FoulReason, string> = {
  uncalled_combination: '组合球未正确报球',
  short_break: '不足四颗目标球碰库',
  no_rail: '碰球后未进球也未碰库',
  behind_string: '线后自由球违规',
  no_ball_hit: '白球未碰到目标球',
  wrong_ball_first: '先碰错球',
  wrong_ball_potted: '非目标球入袋',
  in_off: '白球入袋',
  off_table: '球跳出台面',
  double_hit: '连击（杆头二次触球）',
  push_shot: '推杆犯规',
  snookered_by_free_ball: '用自由球做成斯诺克',
};

function foulReasons(foul: FoulDetail): string {
  return foul.reasons.map((reason) => FOUL_LABELS[reason]).join('、');
}

const DIFFICULTY_LABELS: Record<AIDifficulty, string> = {
  amateur: '业余',
  club: '俱乐部',
  pro: '职业',
  master: '大师',
};

const COLOR_ORDER: ColorBall[] = ['yellow', 'green', 'brown', 'blue', 'pink', 'black'];

function cloneBalls(balls: readonly BallState[]): BallState[] {
  return balls.map((b) => ({
    ...b,
    pos: { ...b.pos },
    vel: { ...b.vel },
    omega: { ...b.omega },
  }));
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function normalizeAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export interface Launch {
  career?: {
    traits?: PlayerTraits;
    names: [string, string];
    stage: string;
    simulate: (state: SnookerMatchState) => SnookerMatchState | null;
    fastForward: (state: SnookerMatchState, commit: (state: SnookerMatchState) => string) =>
      Promise<import('./career/fastForward').Exit>;
    save: (state: Exclude<Recovery, { mode: 'practice' }>) => void;
  };
  desk: MatchDesk;
  sound: SnookerSoundEngine;
  mode: AppMode;
  difficulty: AIDifficulty;
  saved?: SnookerMatchState;
  pace?: Pace;
  nextBreaker?: PlayerIndex;
  plannedShot?: AIAction;
  layout?: Layout;
  room?: string;
  studio?: boolean;
  drill?: PracticeDrillId;
}

class SnookerApp {
  private readonly career: Launch['career'];
  private careerError = '';
  private forwarding = false;
  private sceneMgr: SnookerSceneManager;
  private strokeCtrl: MouseStrokeController;
  private sound: SnookerSoundEngine;
  private onlineClient: SnookerOnlineClient;

  private appMode: AppMode = 'ai';
  private aiDifficulty: AIDifficulty = 'club';
  private aiConcedeMargin = DEFAULT_CONCEDE_MARGIN;
  // Toss once per page load. Only starting an AI frame advances the rotation.
  private nextAIBreaker: PlayerIndex = Math.random() < 0.5 ? 0 : 1;
  private matchState: SnookerMatchState = createNewFrame(0);

  // Online 1v1 room state
  private onlineStatus: OnlineConnectionStatus = 'disconnected';
  private onlineStatusDetail = '';
  private onlineRoomCode: string | null = null;
  private onlineSeat: PlayerIndex | null = null;
  private onlinePlayers: [OnlinePlayerSummary | null, OnlinePlayerSummary | null] = [null, null];
  private onlinePendingAuthoritative: {
    state: SnookerMatchState;
    announcement: string;
    prevActive: PlayerIndex;
    prevBreak: number;
  } | null = null;
  private onlineWaitingShotAck = false;
  private remoteAim: LiveAimPayload = {
    aimAngle: 0,
    elevation: 0.04,
    tipOffsetX: 0,
    tipOffsetY: 0,
    cuePullback: 0.025,
  };
  private remoteAimTarget: LiveAimPayload = { ...this.remoteAim };

  // Animated AI turn state
  private readonly aiOpenings = new OpeningRotation();
  private aiPendingAction: AIAction | null = null;
  private aiAnimPhase: 'idle' | 'aiming' | 'backswing' | 'strike' = 'idle';
  private aiAnimTimer = 0;
  private aiCuePullback = 0.025;
  private aiStartAngle = 0;

  private coach!: PracticeCoach;
  private desk: MatchDesk;
  private previewCall = 0;
  private studio!: Studio;
  private review!: Review;
  private previousView: CameraMode = 'aim';
  private studioShot: ShotInput | null = null;
  private lastClockCheck = 0;
  private lastSalute = 0;
  private pendingLoad: { saved: SnookerMatchState; nextBreaker?: PlayerIndex; plannedShot?: AIAction } | null = null;
  private currentDrill: PracticeDrillId = 'stun_straight';
  private balls: BallState[] = [];
  private preShotBalls: BallState[] = [];
  private preShotAimAngle = 0;

  private crowd: Reaction | undefined;
  private activeResult: ShotSimulationResult | null = null;
  private localEvaluation: ShotEvaluation | null = null;
  private playbackTime = 0;
  private playbackFrameIdx = 0;
  private playedEventIdx = 0;
  private isPlayingShot = false;
  private isPlacingCueBall = false;
  private placementPos: Vec2 = { x: BAULK_LINE_X - 0.14, y: -0.11 };
  private placementValid = true;
  private showTrace = false;
  private showTelemetry = false;
  private lastRafTime = performance.now();
  private fpsStart = 0;
  private fpsFrames = 0;
  private fpsReadout?: HTMLElement;
  private localPace: Pace = 'standard';

  // HUD Elements
  private elPracticeControls!: HTMLElement;
  private elMatchControls!: HTMLElement;
  private elOnlineControls!: HTMLElement;
  private elOnlineRoomBadge!: HTMLElement;
  private elAiDiffSelect!: HTMLSelectElement;
  private elScoreboardWrap!: HTMLElement;
  private elP0Box!: HTMLElement;
  private elP1Box!: HTMLElement;
  private elP0Name!: HTMLElement;
  private elP1Name!: HTMLElement;
  private elP0Score!: HTMLElement;
  private elP1Score!: HTMLElement;
  private elMatchMid!: HTMLElement;
  private elSubStrip!: HTMLElement;
  private elModalBackdrop!: HTMLElement;
  private elModalCard!: HTMLElement;
  private elLockPrompt!: HTMLElement;
  private elElevation!: HTMLElement;
  private elElevationValue!: HTMLElement;
  private elElevationHint!: HTMLElement;

  private elTipOverlay!: HTMLElement;
  private elOverlayDot!: HTMLElement;
  private elOverlayLabel!: HTMLElement;
  private elStrokeFilament!: HTMLElement;
  private elMeterFill!: HTMLElement;
  private elFilamentText!: HTMLElement;
  private elTelemetryPanel!: HTMLElement;
  private elTelemetryBody!: HTMLElement;
  private elLastRuling!: HTMLElement;
  private elToast!: HTMLElement;
  private toastTimer = 0;
  private elTurnBanner!: HTMLElement;
  private elTurnTitle!: HTMLElement;
  private elTurnSub!: HTMLElement;
  private turnBannerTimer = 0;

  constructor(root: HTMLElement, launch?: Launch) {
    this.career = launch?.career;
    this.desk = launch?.desk ?? new MatchDesk();
    this.sound = launch?.sound ?? new SnookerSoundEngine();
    root.innerHTML = this.buildMarkup();
    const viewport = root.querySelector('#viewport') as HTMLElement;

    this.sceneMgr = new SnookerSceneManager(viewport);
    this.sceneMgr.hands.foley=(event)=>this.sound.playTouch(event,undefined,this.desk.venue);
    this.sceneMgr.events=(event,p)=>this.sound.playTouch(event,{x:p.x,y:-p.z,z:p.y},this.desk.venue);
    this.strokeCtrl = new MouseStrokeController(
      this.sceneMgr.renderer.domElement,
      (shot, struckAt) => this.handlePlayerShotSubmit(shot, struckAt),
      (dx, dy) => {
        if (this.sceneMgr.getCameraMode() === 'orbit') {
          this.sceneMgr.adjustOrbit(dx * 0.005, dy * 0.004);
        }
      },
      (zoomDelta) => {
        if (this.sceneMgr.getCameraMode() === 'orbit') {
          this.sceneMgr.adjustOrbit(0, 0, zoomDelta);
        }
      },
      () => {
        this.sound.unlock();
        this.sceneMgr.skipIntroFlyover();
      },
      BALL_RADIUS,
      () => isEight && this.matchState.phase === 'break_off',
      shot => closeDelivery(this.balls, {
        ...shot, elevation: Math.max(shot.elevation, this.strokeCtrl.minElevation),
      }, BALL_RADIUS),
    );

    this.onlineClient = new SnookerOnlineClient(
      {
        onSalute: (kind, seat) => {
          this.desk.salute(this.getPlayerLabel(seat), kind);
          if (kind === 'tap') this.sound.knock();
        },
        onStatusChange: (status, detail) => {
          this.onlineStatus = status;
          this.onlineStatusDetail = detail?.replace(/[<>]/g, '') ?? '';
          if (this.appMode === 'online_1v1' && (!this.onlineRoomCode || status === 'error')) {
            this.renderOnlineLobbyModal();
          } else if (this.appMode === 'online_1v1' && this.onlineRoomCode) {
            this.elOnlineRoomBadge.textContent = status === 'connected' ? `房间 ${this.onlineRoomCode}`
              : status === 'connecting' ? '正在重连…' : '连接已断开';
            if (status !== 'connected') this.strokeCtrl.releaseCursor();
            this.strokeCtrl.setEnabled(this.canLocalPlayerAct() && !this.isPlacingCueBall && !this.review.active);
          }
        },
        onRoomJoined: (msg) => {
          const restoring = this.onlineRoomCode === msg.roomCode && this.onlineSeat === msg.seat;
          this.onlineWaitingShotAck = false;
          this.onlinePendingAuthoritative = null;
          if (restoring) {
            // A snapshot supersedes any animation and pending ruling from the old connection.
            this.review.stop();
            this.isPlayingShot = false;
            this.activeResult = null;
            this.localEvaluation = null;
            this.isPlacingCueBall = false;
            this.strokeCtrl.setEnabled(false);
            this.strokeCtrl.releaseCursor();
            this.sound.cancelShot();
            this.sceneMgr.clearPocketAnimations();
            this.sceneMgr.skipIntroFlyover();
            this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
            this.elTurnBanner.classList.remove('show');
          }
          this.onlineRoomCode = msg.roomCode;
          this.onlineSeat = msg.seat;
          this.onlinePlayers = msg.players;
          this.matchState = msg.matchState;
          this.elLastRuling.textContent = '';
          this.balls = cloneBalls(msg.matchState.balls);
          if (restoring) this.sceneMgr.applyBallStates(this.balls);
          else this.sceneMgr.syncBallsInitial(this.balls);
          this.sceneMgr.renderShotTrace(null);
          this.updateUrlRoomCode(msg.roomCode);
          this.elOnlineRoomBadge.textContent = `房间 ${msg.roomCode}`;

          const bothReady = Boolean(msg.players[0] && msg.players[1]);
          if (bothReady) {
            this.elModalBackdrop.classList.add('hidden');
            if (restoring) this.showToast('球局已同步');
            if (this.matchState.phase === 'awaiting_black_choice') {
              this.syncMatchHud();
              return;
            }
            if (this.canLocalPlayerAct() && this.matchState.cueBallInHand) {
              this.enterCueBallPlacement();
            } else {
              this.isPlacingCueBall = false;
              this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
              this.autoPreAimAtTarget();
              this.strokeCtrl.setEnabled(this.canLocalPlayerAct());
            }
            if (!restoring) {
              this.sceneMgr.playIntroFlyover();
              this.intro();
            }
            this.syncMatchHud();
            if (!restoring) this.showTurnBanner('好友 1v1 对局开始', `房间 ${msg.roomCode} · 祝你好运！`);
          } else {
            this.isPlacingCueBall = false;
            this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
            this.syncMatchHud();
            this.renderOnlineLobbyModal();
          }
        },
        onRoomUpdated: (msg) => {
          if (msg.announcement) {
            this.review.stop();
            if (msg.matchState.tour?.format === 0) this.onlineWaitingShotAck = false;
          }
          const hadBoth = Boolean(this.onlinePlayers[0] && this.onlinePlayers[1]);
          const prevPhase = this.matchState.phase;
          if (!this.isPlayingShot && msg.matchState.tour && msg.announcement) {
            const next = msg.matchState;
            if (next.phase === 'frame_over' && prevPhase !== 'frame_over')
              this.sound.referee(cup.complete(next) ? 'match' : 'frame');
            else if (next.tour?.blue && !this.matchState.tour?.blue) this.sound.referee('blue');
            else if (next.tour?.format === 0 && next.activePlayer !== this.matchState.activePlayer)
              this.sound.referee(
                'foul' + (next.scores[next.activePlayer] - this.matchState.scores[next.activePlayer]),
              );
          }
          this.onlinePlayers = msg.players;
          if (msg.matchState.activePlayer !== this.onlineSeat || msg.matchState.phase === 'frame_over') {
            this.isPlacingCueBall = false;
            this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
          }
          const nowBoth = Boolean(msg.players[0] && msg.players[1]);

          if (this.isPlayingShot && this.onlinePendingAuthoritative) {
            // A quicker peer can resolve a foul before our replay has ended.
            this.onlinePendingAuthoritative.state = msg.matchState;
          } else if (!this.isPlayingShot) {
            this.matchState = msg.matchState;
            this.balls = cloneBalls(msg.matchState.balls);
            this.sceneMgr.applyBallStates(this.balls);
          }

          if (!hadBoth && nowBoth) {
            this.elModalBackdrop.classList.add('hidden');
            this.sceneMgr.playIntroFlyover();
            this.intro();
            if (this.canLocalPlayerAct() && this.matchState.cueBallInHand) {
              this.enterCueBallPlacement();
            } else {
              this.autoPreAimAtTarget();
            }
            this.showTurnBanner('好友已加入，开局！', `房间 ${msg.roomCode}`);
          } else if (
            nowBoth &&
            (prevPhase === 'awaiting_black_choice' ||
              prevPhase === 'awaiting_foul_decision' ||
              prevPhase === 'frame_over' ||
              (msg.matchState.tour?.format === 0 && !!msg.announcement)) &&
            this.matchState.phase !== 'awaiting_foul_decision' &&
            this.canLocalPlayerAct() &&
            this.matchState.cueBallInHand &&
            !this.isPlayingShot
          ) {
            this.enterCueBallPlacement();
          }

          if (msg.announcement) {
            this.showToast(msg.announcement);
          }

          this.syncMatchHud();
          if (nowBoth && !this.isPlayingShot) {
            this.strokeCtrl.setEnabled(this.canLocalPlayerAct() && !this.isPlacingCueBall);
          } else if (!nowBoth) {
            this.isPlacingCueBall = false;
            this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
            this.strokeCtrl.setEnabled(false);
            this.renderOnlineLobbyModal();
          }
        },
        onOpponentAim: (msg) => {
          if (msg.seat === this.onlineSeat) return;
          this.remoteAimTarget = {
            aimAngle: msg.aimAngle,
            elevation: msg.elevation,
            tipOffsetX: msg.tipOffsetX,
            tipOffsetY: msg.tipOffsetY,
            cuePullback: msg.cuePullback,
          };
        },
        onShotCommitted: (msg) => {
          this.review.stop();
          this.onlineWaitingShotAck = false;
          this.elOnlineRoomBadge.textContent = `房间 ${this.onlineRoomCode}`;
          const before = msg.authoritativeState.preShotSnapshot;
          // A peer can still be finishing the previous animation. Replay from
          // the same positions and cue input used by the room's referee.
          if (before) this.balls = cloneBalls(before.balls);
          this.onlinePendingAuthoritative = {
            state: msg.authoritativeState,
            announcement: msg.refereeAnnouncement,
            prevActive: msg.strikerSeat,
            prevBreak: before?.currentBreak ?? this.matchState.currentBreak,
          };
          this.executeShotLocal(msg.shot);
        },
        onServerError: (_code, message) => {
          this.onlineWaitingShotAck = false;
          if (this.onlineRoomCode) this.elOnlineRoomBadge.textContent = `房间 ${this.onlineRoomCode}`;
          this.showToast(`联机提示：${message}`);
          if (this.appMode === 'online_1v1' && !this.onlineRoomCode) {
            this.onlineStatusDetail = message.replace(/[<>]/g, '');
            this.renderOnlineLobbyModal();
          } else if (this.appMode === 'online_1v1' && !this.isPlayingShot) {
            this.strokeCtrl.setEnabled(this.canLocalPlayerAct());
          }
        },
      },
      isEight ? 'eight' : 'snooker',
    );

    this.bindHud(root);
    this.sound.setReferee(!isEight && !!this.desk.voice, this.desk.voice);
    this.bindExtras(root);
    if (this.career) {
      const bar = root.querySelector<HTMLElement>('.top-left-bar')!;
      bar.querySelectorAll('button').forEach(b => b.classList.add('hidden'));
      const link = bar.querySelector('a')!;
      link.href = location.href;
      link.title = '返回生涯主页，保存当前比赛';
      link.textContent = '← 保存并离场';
      const stage = document.createElement('span');
      stage.textContent = this.career.stage;
      stage.style.cssText = 'font-size:13px;color:#edc68c;max-width:30vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      bar.append(stage);
      root.querySelectorAll('#cup,#btnNewFrame').forEach(b => b.classList.add('hidden'));
      root.querySelector('#btnConcede')!.textContent = '认输本局';
    }

    // Auto-detect invite link (?room=XXXXXX) on startup!
    const params = new URLSearchParams(window.location.search);
    const drill = params.get('drill');
    const urlRoom = params
      .get('room')
      ?.replace(/[^a-z0-9]/gi, '')
      .slice(0, 8);
    if (launch) {
      if (launch.pace === 'slow' || launch.pace === 'fast') this.localPace = launch.pace;
      this.aiDifficulty = launch.difficulty;
      this.elAiDiffSelect.value = launch.difficulty;
      if (launch.saved) {
        this.pendingLoad = { saved: launch.saved, nextBreaker: launch.nextBreaker, plannedShot: launch.plannedShot };
      }
      if (launch.drill) {
        this.currentDrill = launch.drill;
        root.querySelector<HTMLSelectElement>('#drillSelect')!.value = launch.drill;
      }
      this.switchMode(launch.mode, launch.room);
      if (launch.mode === 'online_1v1' && !launch.room) this.onlineClient.createRoom('房主');
      if (launch.studio) this.editStudio(launch.layout);
      if (launch.nextBreaker !== undefined) this.showToast('已恢复本页对局');
    } else if (urlRoom && urlRoom.trim().length >= 4) {
      this.switchMode('online_1v1', urlRoom.trim().toUpperCase());
    } else if (!isEight && params.has('rack')) {
      this.switchMode('practice');
      try {
        this.editStudio(decode(params.get('rack')!));
      } catch {
        this.showToast('球型链接无效');
      }
    } else if (!isEight && params.get('mode') === 'studio') {
      this.switchMode('practice');
      this.editStudio();
    } else if (!isEight && drill && Object.hasOwn(lessons, drill)) {
      this.currentDrill = drill as PracticeDrillId;
      root.querySelector<HTMLSelectElement>('#drillSelect')!.value = drill;
      this.switchMode('practice');
    } else {
      this.startNewMatch();
    }

    window.addEventListener('beforeunload', (e) => {
      if (this.career) {
        this.saveProgress();
        if (this.careerError) {
          e.preventDefault();
          e.returnValue = true;
        }
        return;
      }
      if (this.appMode === 'practice') {
        if (!this.studio.editing && !this.studio.playing) return;
      } else if (this.appMode === 'online_1v1') {
        if (!this.onlineRoomCode) return;
      } else if (cup.complete(this.matchState)) return;
      this.saveProgress();
      e.preventDefault();
      e.returnValue = true;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.saveProgress();
    });

    window.addEventListener('resize', () => {
      this.sceneMgr.resize(window.innerWidth, window.innerHeight);
    });

    const domEl = this.sceneMgr.renderer.domElement;
    domEl.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.appMode === 'online_1v1' && !this.isPlacingCueBall &&
          !this.review.active && this.elModalBackdrop.classList.contains('hidden') && this.canLocalPlayerAct()) {
        this.strokeCtrl.setEnabled(true);
      }
    }, true);
    if (isEight) {
      // Process a released cursor before the stroke controller requests pointer lock.
      domEl.addEventListener(
        'mousedown',
        (e) => {
          if (e.button !== 0 || this.review.active || document.pointerLockElement || !this.canCallBall())
            return;
          const id = this.sceneMgr.pickBall(e.clientX, e.clientY);
          if (!id || id === 'cue') return;
          e.stopImmediatePropagation();
          this.toggleCallBall(id);
        },
        true,
      );
      this.elMatchMid.addEventListener('click', (e) => {
        const btn = (e.target as Element).closest<HTMLButtonElement>('[data-call]');
        if (!btn?.dataset.call) return;
        btn.blur();
        this.toggleCallBall(btn.dataset.call);
      });
    }
    domEl.addEventListener('mousemove', (e) => {
      if (!this.isPlacingCueBall || this.review.active || (e.buttons & 2)) return;
      this.sceneMgr.skipIntroFlyover();
      const pt = this.sceneMgr.screenToTableXY(e.clientX, e.clientY);
      if (!pt) return;
      this.placementPos = this.clampToBaulkD(pt);
      this.placementValid = this.legalPosition(this.placementPos);
      const hintEl = document.querySelector('#placementHint') as HTMLElement | null;
      if (hintEl) {
        hintEl.style.color = this.placementValid ? '#4ade80' : '#fca5a5';
        hintEl.textContent = this.placementValid
          ? this.placementArea + '摆球 · 移动选位 · 左键放置'
          : '⚠ 与其他球重叠：请选择空位';
      }
    });

    domEl.addEventListener('mousedown', (e) => {
      if (!this.isPlacingCueBall || this.review.active || e.button !== 0) return;
      e.stopPropagation();
      this.sound.unlock();
      this.sceneMgr.skipIntroFlyover();
      this.confirmCueBallPlacement();
    });

    window.addEventListener('keydown', (e) => {
      if (
        e.defaultPrevented ||
        (this.isMatchMode() && this.matchState.phase === 'awaiting_black_choice') ||
        this.strokeCtrl.measuringFollowThrough ||
        this.review.active ||
        this.studio.editing ||
        document.querySelector('dialog[open]') ||
        document.activeElement?.closest('textarea,[contenteditable=true],input:not([type=range],[type=checkbox],[type=radio])')
      )
        return;
      const key = walkKey(e);
      const directStep = (key === 'KeyA' || key === 'KeyD') && !e.shiftKey && !document.pointerLockElement &&
        !this.strokeCtrl.getReadout().isStroking && !document.activeElement?.closest('select,input,.camera-panel');
      if (!e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && (key === 'KeyQ' || directStep)) {
        e.preventDefault();
        this.inspect(false);
        if (directStep) this.review.startStep(key);
        return;
      }
      if (document.activeElement?.closest('input,.camera-panel')) return;
      if (!e.repeat && (e.code === 'KeyG' || e.code === 'KeyT')) {
        this.gesture(e.code === 'KeyT' ? 'tap' : 'sorry');
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this.sceneMgr.skipIntroFlyover();
        const mode = this.sceneMgr.toggleOverheadQuick();
        this.showToast(mode === 'overhead' ? '俯视全局视角 (空格返回)' : '返回瞄准视角');
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        if (this.appMode === 'practice') {
          this.retryPreviousShot();
        }
      } else if (e.key === 'v' || e.key === 'V') {
        if (this.isOpponentTurn() && !this.isPlayingShot) {
          const spec = this.sceneMgr.cycleSpectatorMode();
          this.showToast(spec === 'tv_baulk' ? '对手观战视角：球台全景' : '对手观战视角：演播室跟拍');
        } else {
          this.cycleCameraMode();
        }
      } else if (e.key === 'c' || e.key === 'C') {
        if (!e.repeat && this.canLocalPlayerAct() && this.sceneMgr.cameraOptions.hands)
          this.sceneMgr.hands.chalk();
        this.strokeCtrl.chalkLevel = 1.0;
        this.showToast('已擦巧粉 (100%)');
      } else if (e.key === 'b' || e.key === 'B') {
        if (
          this.isMatchMode() &&
          this.canLocalPlayerAct() &&
          this.matchState.cueBallInHand &&
          !this.isPlayingShot &&
          !this.isPlacingCueBall
        ) {
          this.enterCueBallPlacement();
        }
      } else if (
        this.isMatchMode() &&
        this.canLocalPlayerAct() &&
        this.matchState.cueBallInHand &&
        !this.isPlayingShot &&
        !this.isPlacingCueBall
      ) {
        const step = e.shiftKey ? 0.006 : 0.022;
        let dx = 0;
        let dy = 0;
        if (e.key === 'i' || e.key === 'I') dx = step;
        else if (e.key === 'k' || e.key === 'K') dx = -step;
        else if (e.key === 'j' || e.key === 'J') dy = step;
        else if (e.key === 'l' || e.key === 'L') dy = -step;
        if (dx !== 0 || dy !== 0) {
          this.nudgeCueBallInD(dx, dy);
        }
      }
    });

    this.loop(performance.now());
  }

  private canCallBall(): boolean {
    return (
      isEight &&
      this.matchState.phase === 'playing' &&
      this.canLocalPlayerAct() &&
      !this.isPlacingCueBall &&
      !this.strokeCtrl.getReadout().isStroking &&
      eight.targets(this.matchState).some((b) => b.id !== 'p8')
    );
  }

  private toggleCallBall(id: string): void {
    if (!this.canCallBall()) return;
    const called = this.matchState.pool?.calledBallId === id ? null : id;
    const next = eight.callBall(this.matchState, called);
    if (next === this.matchState) {
      this.showToast('请选择自己可以打进的目标球');
      return;
    }
    if (this.appMode === 'online_1v1') {
      this.onlineClient.sendCallBall(called);
    } else {
      this.matchState = next;
      this.syncMatchHud();
    }
  }

  private isMatchMode(): boolean {
    return this.appMode === 'ai' || this.appMode === 'local_1v1' || this.appMode === 'online_1v1';
  }

  private isAITurn(): boolean {
    return this.appMode === 'ai' && this.matchState.activePlayer === 1;
  }

  private isOpponentTurn(): boolean {
    if (this.appMode === 'ai') return this.matchState.activePlayer === 1;
    if (this.appMode === 'online_1v1') {
      return this.onlineSeat !== null && this.matchState.activePlayer !== this.onlineSeat;
    }
    return false;
  }

  private canLocalPlayerAct(): boolean {
    if (this.isPlayingShot || this.onlineWaitingShotAck) return false;
    if (this.appMode === 'practice') return !this.coach.demonstrating;
    if (this.matchState.phase === 'awaiting_black_choice' ||
        this.matchState.phase === 'awaiting_foul_decision' || this.matchState.phase === 'frame_over') {
      return false;
    }
    if (this.appMode === 'ai') return this.matchState.activePlayer === 0;
    if (this.appMode === 'online_1v1') {
      return (
        this.onlineStatus === 'connected' &&
        this.onlineSeat !== null &&
        Boolean(this.onlinePlayers[0] && this.onlinePlayers[1]) &&
        this.matchState.activePlayer === this.onlineSeat
      );
    }
    return true;
  }

  private buildMarkup(): string {
    return `
      <div id="viewport"></div>
      <div class="hud ${isEight ? 'eight' : 'snooker'}">
        <div class="panel top-left-bar">
          <a class="btn lobby-back" href="?game=${isEight ? 'eight' : 'snooker'}" title="返回模式选择">${seal} 模式</a>
          <button id="btnModeAI" class="btn active">人机 1v1</button>
          <button id="btnModeLocal" class="btn">本地双人</button>
          <button id="btnModeOnline" class="btn">好友联机</button>
          <button id="btnModePractice" class="btn ${isEight ? 'hidden' : ''}">练球房</button>
        </div>
        <div class="panel action-bar">
          <span id="matchControls" style="display:flex;gap:6px;align-items:center">
            <select id="aiDiffSelect" class="select" title="AI 难度">
              <option value="amateur">AI: 业余</option>
              <option value="club" selected>AI: 俱乐部</option>
              <option value="pro">AI: 职业</option>
              <option value="master">AI: 大师</option>
            </select>
            <button id="btnNewFrame" class="btn">新开一局</button>
            ${this.career ? '<button id="simulateFrame" class="btn">模拟本局</button>' : ''}
            ${this.career && this.desk.format > 1 ? '<button id="simulateRest" class="btn">模拟余赛</button>' : ''}
            <button id="btnConcede" class="btn">认输</button>
          </span>
          <span id="onlineControls" class="hidden" style="display:flex;gap:6px;align-items:center">
            <span class="online-pill"><i class="online-dot"></i><span id="onlineRoomBadge">未入房</span></span>
            <button id="btnCopyInvite" class="btn">复制链接</button>
            <button id="btnOnlineSync" class="btn" title="从房间重新获取球局，不会重复出杆">同步</button>
            <button id="btnOnlineConcede" class="btn">认输</button>
            <button id="btnLeaveRoom" class="btn">退房</button>
          </span>
          <span id="practiceControls" class="hidden" style="display:flex;gap:6px">
            <select id="drillSelect" class="select" title="切换练球阵型">
              <option value="stun_straight" selected>直线斯登 / 轻推 / 低杆</option>
              <option value="stun_cut_30">30° 斯登切球</option>
              <option value="cushion_side_drill">顺塞 / 反塞吃库</option>
              <option value="masse_escape">扎杆解球 · 绕蓝打红</option>
              <option value="blue_spot_drill">中台围球走位</option>
              <option value="standard_rack">标准 22 球</option>
            </select>
            <button id="btnCoach" class="btn" aria-controls="coach" title="展开或收起随台教学">教学</button>
            <button id="btnRetry" class="btn" title="快捷键 R">↺ 重打 (R)</button>
          </span>
          <button id="cup" class="btn ${isEight ? 'hidden' : ''}">职业赛</button>
          <button id="btnMenu" class="btn"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 7h4m6 0h10M2 17h10m6 0h4"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>设置</button>
        </div>

        ${deskMarkup}
        <aside id="coach" class="panel coach hidden"></aside>
        <div id="scoreboardWrap" class="scoreboard-wrap">
          <div class="panel scoreboard">
            <div id="p0Box" class="player-box active">
              <span id="p0Name" class="player-name">你</span>
              <span id="p0Score" class="player-score">0</span>
            </div>
            <div id="matchMid" class="match-mid"></div>
            <div id="p1Box" class="player-box">
              <span id="p1Score" class="player-score">0</span>
              <span id="p1Name" class="player-name">AI (俱乐部)</span>
            </div>
          </div>
          <div id="subStrip" class="panel sub-strip hidden"></div>
        </div>

        <div id="settingsDrawer" class="panel settings-drawer hidden">
          <div class="drawer-heading">球台设置 <small>${isEight ? '中式八球' : '斯诺克'}</small></div>
          <label class="setting-row">台速
            <select class="select" id="clothPace">
              <option value="slow">慢台</option><option value="standard" selected>标准台</option><option value="fast">快台</option>
            </select>
          </label>
          <label class="setting-row">画质
            <select class="select" id="graphics">
              <option value="0">流畅</option><option value="1">均衡</option><option value="2" selected>高清</option><option value="3">极致</option>
            </select>
          </label>
          <label class="setting-row">显示帧率 <input id="showFps" type="checkbox"></label>
          ${cameraPanel}
          <label class="setting-row" id="aiConcedeRow" style="${isEight ? 'display:none' : ''}" title="通常按超分值认输。剩蓝粉黑或粉黑时，AI 会根据所需罚分和防守机会提前认输。只剩黑球时，落后超过 7 分就认输。限时赛除外。">
            <span>AI 自动认输</span>
            <select id="aiConcedeSelect" class="select">
              <option value="16">超分 16 分</option>
              <option value="20">超分 20 分</option>
              <option value="24">超分 24 分</option>
              <option value="0">关闭</option>
            </select>
          </label>
          <div class="setting-row">
            <span>视角模式 (V)</span>
            <button id="btnCam" class="btn">固定母球瞄准</button>
          </div>
          <div class="setting-row">
            <span>瞄准辅助线</span>
            <button id="btnAid" class="btn">新手全辅助</button>
          </div>
          <div class="setting-row">
            <span>出杆直度</span>
            <button id="btnProStr" class="btn">辅助锁定</button>
          </div>
          <div class="setting-row">
            <span>力度档位 (1/2/3)</span>
            <button id="btnGear" class="btn">标准 (2)</button>
          </div>
          <div class="setting-row">
            <span>发力灵敏度 <b id="powerSensVal">1.00x</b></span>
            <input id="powerSensSlider" type="range" min="0.6" max="1.6" step="0.05" value="1.0" style="width:108px;cursor:pointer" />
          </div>
          <div class="setting-row">
            <span>击球轨迹复盘</span>
            <button id="btnTrace" class="btn">关闭</button>
          </div>
          <div class="setting-row">
            <span>物理遥测数据</span>
            <button id="btnTelemetry" class="btn">关闭</button>
          </div>
          <div class="setting-row">
            <span>赛场氛围 / 掌声</span>
            <button id="btnAmbience" class="btn active">开启</button>
          </div>
          <div class="setting-row">
            <label for="crowdVolume">观众音量</label>
            <input type="range" min="0" max="150" value="100" step="5" id="crowdVolume"/>
            <button class="btn" id="hearCrowd">试听</button>
          </div>
          <div class="setting-row ${isEight ? 'hidden' : ''}">
            <label for="refVolume">裁判音量</label>
            <input type="range" min="0" max="150" value="100" step="5" id="refVolume"/>
            <button class="btn" id="hearRef">试听</button>
          </div>
          <div class="setting-row">
            <span id="sampleStatus" role="status"></span>
            <button id="btnSample" class="btn">试听</button>
          </div>
          <div class="setting-row">
            <span>巧粉 / 音效</span>
            <div style="display:flex;gap:4px">
              <button id="btnChalk" class="btn" style="min-width:52px">擦粉</button>
              <button id="btnMute" class="btn" style="min-width:52px">有声</button>
            </div>
          </div>
        </div>

        <div id="toast" class="status-toast"></div>
        <div id="turnBanner" class="turn-banner">
          <div id="turnTitle" class="turn-banner-title"></div>
          <div id="turnSub" class="turn-banner-sub"></div>
        </div>

        <div id="telemetryPanel" class="panel telemetry-panel hidden">
          <div id="telemetryBody">
            <div class="stat-row"><span>状态</span><span>等待出杆</span></div>
          </div>
          <div id="lastRuling"></div>
        </div>

        <div id="tipOverlay" class="tip-overlay">
          <div class="tip-reticle">
            <span class="north">高杆</span><span class="south">低杆</span>
            <span class="west">左塞</span><span class="east">右塞</span>
            <div class="tip-reticle-h"></div>
            <div class="tip-reticle-v"></div>
            <div class="tip-reticle-miscue"></div>
            <div id="overlayDot" class="tip-reticle-dot" style="left:50%;top:50%"></div>
          </div>
          <div class="tip-data">
            <div id="overlayLabel"></div>
            <small>松开左键确认　·　X 归中　·　Shift + 左键微调</small>
          </div>
        </div>

        <div id="lockPrompt" class="lock-prompt">
          <b>点击球台瞄准</b><small id="callHint"></small>
          <span><kbd>Shift</kbd>精瞄</span><span><kbd>左键</kbd>选点</span><span><kbd>E</kbd>扎杆 ↕</span><span><kbd>Ctrl</kbd>出杆</span><span><kbd>空格</kbd>俯视</span>
        </div>
        <div id="elevation" class="cue-elevation hidden">
          <div><kbd>E</kbd>杆尾仰角 <strong></strong></div>
          <section>
            <svg viewBox="0 0 82 78" aria-hidden="true">
              <path d="M5 63A61 61 0 0 1 66 2" fill="none" stroke="currentColor" stroke-dasharray="1 7" stroke-width="4"/>
              <path d="M2 63H66V2M2 73H80" fill="none" stroke="currentColor" opacity=".4"/>
              <path class="shaft" d="M3 60L56 62V64L3 66Z" fill="currentColor"/>
              <circle cx="66" cy="63" r="9" fill="#f7f4e9"/>
            </svg>
            <div>上移抬杆 · 下移压低<br>Shift 微调 · 左键复位</div>
          </section>
          <small></small>
        </div>

        <!-- Whisper-thin stroke filament shown ONLY while holding Ctrl -->
        <div id="strokeFilament" class="stroke-filament">
          <span id="filamentText" class="stroke-filament-text">0.00 m/s</span>
          <div class="meter-track">
            <div id="meterFill" class="meter-fill"></div>
          </div>
        </div>

        <!-- Foul / Miss / Frame Over / Online Lobby Modal -->
        <div id="modalBackdrop" class="modal-backdrop hidden">
          <div class="panel modal-frame">
            <div class="modal-brand">${seal} 方寸台球 <i></i> ${isEight ? '中式八球' : '斯诺克'}</div>
            <div id="modalCard" class="modal-card"></div>
          </div>
        </div>
      </div>
    `;
  }

  private bindHud(root: HTMLElement): void {
    this.elPracticeControls = root.querySelector('#practiceControls')!;
    this.elMatchControls = root.querySelector('#matchControls')!;
    this.elOnlineControls = root.querySelector('#onlineControls')!;
    this.elOnlineRoomBadge = root.querySelector('#onlineRoomBadge')!;
    this.elAiDiffSelect = root.querySelector('#aiDiffSelect') as HTMLSelectElement;
    this.elScoreboardWrap = root.querySelector('#scoreboardWrap')!;
    this.elP0Box = root.querySelector('#p0Box')!;
    this.elP1Box = root.querySelector('#p1Box')!;
    this.elP0Name = root.querySelector('#p0Name')!;
    this.elP1Name = root.querySelector('#p1Name')!;
    this.elP0Score = root.querySelector('#p0Score')!;
    this.elP1Score = root.querySelector('#p1Score')!;
    this.elMatchMid = root.querySelector('#matchMid')!;
    this.elSubStrip = root.querySelector('#subStrip')!;
    this.elModalBackdrop = root.querySelector('#modalBackdrop')!;
    this.elModalCard = root.querySelector('#modalCard')!;
    this.elLockPrompt = root.querySelector('#lockPrompt')!;
    this.elElevation = root.querySelector('#elevation')!;
    this.elElevationValue = this.elElevation.querySelector('strong')!;
    this.elElevationHint = this.elElevation.querySelector('small')!;

    this.elTipOverlay = root.querySelector('#tipOverlay')!;
    this.elOverlayDot = root.querySelector('#overlayDot')!;
    this.elOverlayLabel = root.querySelector('#overlayLabel')!;
    this.elStrokeFilament = root.querySelector('#strokeFilament')!;
    this.elMeterFill = root.querySelector('#meterFill')!;
    this.elFilamentText = root.querySelector('#filamentText')!;
    this.elTelemetryPanel = root.querySelector('#telemetryPanel')!;
    this.elTelemetryBody = root.querySelector('#telemetryBody')!;
    this.elLastRuling = root.querySelector('#lastRuling')!;
    this.elToast = root.querySelector('#toast')!;
    this.elTurnBanner = root.querySelector('#turnBanner')!;
    this.elTurnTitle = root.querySelector('#turnTitle')!;
    this.elTurnSub = root.querySelector('#turnSub')!;

    root.querySelector('#btnModeAI')!.addEventListener('click', () => this.switchMode('ai'));
    root.querySelector('#btnModeLocal')!.addEventListener('click', () => this.switchMode('local_1v1'));
    root.querySelector('#btnModeOnline')!.addEventListener('click', () => this.switchMode('online_1v1'));
    root.querySelector('#btnModePractice')!.addEventListener('click', () => this.switchMode('practice'));

    this.elAiDiffSelect.addEventListener('change', () => {
      this.aiDifficulty = this.elAiDiffSelect.value as AIDifficulty;
      this.syncMatchHud();
      this.showToast(`AI 难度已切换：${DIFFICULTY_LABELS[this.aiDifficulty]}`);
    });

    const concedeSelect = root.querySelector<HTMLSelectElement>('#aiConcedeSelect')!;
    const marginKey = 'snooker.aiConcedeMargin';
    try {
      const saved = localStorage.getItem(marginKey);
      if (saved && Array.from(concedeSelect.options).some((option) => option.value === saved)) {
        this.aiConcedeMargin = Number(saved);
      }
    } catch {
      /* Storage can be disabled in private browsing. */
    }
    concedeSelect.value = String(this.aiConcedeMargin);
    concedeSelect.addEventListener('change', () => {
      this.aiConcedeMargin = Number(concedeSelect.value);
      try {
        localStorage.setItem(marginKey, concedeSelect.value);
      } catch {
        /* Session only. */
      }
      this.showToast(
        this.aiConcedeMargin
          ? `通常超分 ${this.aiConcedeMargin} 分时 AI 认输。从蓝球开始，AI 会根据球形和所需罚分判断追分机会。`
          : '已关闭 AI 自动认输',
      );
    });

    root.querySelector('#btnNewFrame')!.addEventListener('click', () => {
      if ((this.matchState.tour?.format ?? 1) > 1 && !confirm('重开整场比赛？当前局分将清零。')) return;
      this.startNewMatch();
    });
    root.querySelector('#simulateFrame')?.addEventListener('click', () => this.simulateCareerFrame(false));
    root.querySelector('#simulateRest')?.addEventListener('click', () => void this.openFastForward());
    root.querySelector('#btnConcede')!.addEventListener('click', () => {
      if (!this.isMatchMode() || this.isPlayingShot) return;
      if (this.career && (this.matchState.phase === 'frame_over' || !confirm('确认认输本局？比分将写入职业生涯。'))) return;
      this.cancelAITurn();
      const conceder = this.appMode === 'ai' ? 0 : this.matchState.activePlayer;
      this.matchState = concedeFrame(this.matchState, conceder);
      if (!isEight) this.sound.referee(cup.complete(this.matchState) ? 'match' : 'frame');
      this.syncMatchHud();
    });

    root.querySelector('#btnCopyInvite')!.addEventListener('click', () => this.copyInviteLink());
    root.querySelector('#btnOnlineSync')!.addEventListener('click', () => {
      if (!this.onlineRoomCode) return;
      if (this.onlineClient.requestSync()) this.showToast('正在同步球局…');
      else if (this.onlineStatus !== 'connected') this.showToast(this.onlineStatusDetail || '等待恢复连接');
    });
    root.querySelector('#btnOnlineConcede')!.addEventListener('click', () => {
      if (this.appMode === 'online_1v1' && this.onlineRoomCode && !this.isPlayingShot) {
        this.onlineClient.sendConcede();
      }
    });
    root.querySelector('#btnLeaveRoom')!.addEventListener('click', () => {
      this.isPlacingCueBall = false;
      this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
      this.onlineClient.disconnect();
      this.onlineRoomCode = null;
      this.onlineSeat = null;
      this.onlinePlayers = [null, null];
      this.elOnlineRoomBadge.textContent = '未入房';
      this.updateUrlRoomCode(null);
      this.renderOnlineLobbyModal();
    });

    this.coach = new PracticeCoach(
      root.querySelector('#coach')!,
      root.querySelector('#btnCoach')!,
      () => this.loadDrill(this.currentDrill, 'follow'),
      () => this.loadDrill(this.currentDrill, 'demo'),
    );
    const drillSelect = root.querySelector('#drillSelect') as HTMLSelectElement;
    drillSelect.addEventListener('change', () => {
      this.currentDrill = drillSelect.value as PracticeDrillId;
      this.loadDrill(this.currentDrill);
      this.updateUrlRoomCode(null);
    });

    root.querySelector('#btnRetry')!.addEventListener('click', () => this.retryPreviousShot());

    const pace = root.querySelector<HTMLSelectElement>('#clothPace')!;
    const graphics = root.querySelector<HTMLSelectElement>('#graphics')!;
    const fps = root.querySelector<HTMLInputElement>('#showFps')!;
    const counter = document.createElement('small');
    counter.style.cssText = 'position:absolute;right:14px;bottom:10px;color:#c6ead6;pointer-events:none;font:12px monospace';
    root.appendChild(counter);
    const remember = (key: string, value: string) => {
      try { localStorage.setItem('fc.' + key, value); } catch { /* session only */ }
    };
    try {
      const quality = localStorage.getItem('fc.quality');
      if (quality && /^[0-3]$/.test(quality)) graphics.value = quality;
      fps.checked = localStorage.getItem('fc.fps') === '1';
    } catch { /* defaults */ }
    const configure = () => {
      this.sceneMgr.setQuality(Number(graphics.value));
      counter.hidden = !fps.checked;
      this.fpsReadout = fps.checked ? counter : undefined;
      this.fpsStart = this.fpsFrames = 0;
    };
    configure();
    graphics.onchange = () => { configure(); remember('quality', graphics.value); };
    fps.onchange = () => { configure(); remember('fps', fps.checked ? '1' : '0'); };
    pace.onchange = () => {
      if (this.appMode === 'online_1v1' || this.isPlayingShot || this.isOpponentTurn() ||
          this.coach.demonstrating || this.review.active || this.strokeCtrl.getReadout().isStroking) {
        pace.value = this.sceneMgr.pace;
        this.showToast('请在自己瞄准时切换台速');
        return;
      }
      this.localPace = this.sceneMgr.pace = pace.value as Pace;
      if (this.appMode === 'practice' && !this.studio.playing && !this.studio.editing && this.coach.lesson.masse) {
        const layout = createPracticeDrill(this.currentDrill);
        const shot = lessonShot(this.coach.lesson, layout);
        this.coach.drawRoute(tableEngine(false, this.localPace).simulateShot(layout, shot));
      }
      this.saveProgress();
      this.showToast(pace.value === 'standard' ? '已恢复标准台速' : '已调整台速，教学参考力度按标准台标定');
    };
    bindCameraPanel(root, this.sceneMgr.cameraOptions, (options) => {
      this.sceneMgr.configureCamera(options);
      this.strokeCtrl.lookSensitivity = options.sensitivity;
    });

    const drawer = root.querySelector('#settingsDrawer')!;
    const btnMenu = root.querySelector('#btnMenu')!;
    btnMenu.addEventListener('click', () => {
      const hidden = drawer.classList.toggle('hidden');
      btnMenu.classList.toggle('active', !hidden);
    });

    root.querySelector('#btnCam')!.addEventListener('click', () => this.cycleCameraMode());

    const btnAid = root.querySelector('#btnAid') as HTMLButtonElement;
    const aidOrder: AimAidLevel[] = ['novice', 'amateur', 'pro'];
    btnAid.addEventListener('click', () => {
      if (this.appMode === 'online_1v1') return;
      const idx = aidOrder.indexOf(this.sceneMgr.getAimAidLevel());
      const next = aidOrder[(idx + 1) % aidOrder.length];
      this.sceneMgr.setAimAidLevel(next);
      this.syncAimSettings();
    });

    const btnProStr = root.querySelector('#btnProStr') as HTMLButtonElement;
    btnProStr.addEventListener('click', () => {
      this.strokeCtrl.proStraightness = !this.strokeCtrl.proStraightness;
      btnProStr.classList.toggle('active', this.strokeCtrl.proStraightness);
      btnProStr.textContent = this.strokeCtrl.proStraightness ? '职业手抖' : '辅助锁定';
    });

    const btnGear = root.querySelector('#btnGear') as HTMLButtonElement;
    const gearOrder: PowerGear[] = ['soft', 'normal', 'power'];
    btnGear.addEventListener('click', () => {
      const next = gearOrder[(gearOrder.indexOf(this.strokeCtrl.powerGear) + 1) % gearOrder.length];
      this.strokeCtrl.powerGear = next;
      this.syncGearButton();
    });

    const powerSensSlider = root.querySelector('#powerSensSlider') as HTMLInputElement;
    const powerSensVal = root.querySelector('#powerSensVal')!;
    powerSensSlider.addEventListener('input', () => {
      const val = Number(powerSensSlider.value);
      this.strokeCtrl.powerSensitivity = val;
      powerSensVal.textContent = `${val.toFixed(2)}x`;
    });

    const btnTrace = root.querySelector('#btnTrace') as HTMLButtonElement;
    btnTrace.addEventListener('click', () => {
      if (this.appMode === 'online_1v1') return;
      this.showTrace = !this.showTrace;
      this.syncAimSettings();
      this.sceneMgr.renderShotTrace(this.showTrace ? this.activeResult : null);
    });

    const btnTelemetry = root.querySelector('#btnTelemetry') as HTMLButtonElement;
    btnTelemetry.addEventListener('click', () => {
      this.showTelemetry = !this.showTelemetry;
      btnTelemetry.classList.toggle('active', this.showTelemetry);
      btnTelemetry.textContent = this.showTelemetry ? '开启' : '关闭';
      this.elTelemetryPanel.classList.toggle('hidden', !this.showTelemetry);
    });

    const refLevel = root.querySelector<HTMLInputElement>('#refVolume')!;
    const crowdLevel = root.querySelector<HTMLInputElement>('#crowdVolume')!;
    const changeMix = () => this.sound.mix(+refLevel.value / 100, +crowdLevel.value / 100);
    for (const slider of [refLevel, crowdLevel]) {
      const key = 'fc.' + slider.id;
      try {
        slider.value = localStorage.getItem(key) ?? '100';
      } catch {}
      slider.oninput = () => {
        changeMix();
        try {
          localStorage.setItem(key, slider.value);
        } catch {}
      };
    }
    changeMix();
    root.querySelector<HTMLButtonElement>('#hearCrowd')!.onclick = () => {
      this.sound.unlock();
      if (this.sound.isMuted() || !this.sound.isAmbienceEnabled())
        return this.showToast('请开启声音和赛场氛围');
      this.sound.playApplause('long', true);
    };
    root.querySelector<HTMLButtonElement>('#hearRef')!.onclick = () => {
      this.sound.unlock();
      if (this.sound.isMuted() || !this.desk.voice) return this.showToast('请开启声音和裁判报分');
      this.sound.referee(previewKey(this.desk.voice, this.previewCall++), true);
    };
    const btnAmbience = root.querySelector('#btnAmbience') as HTMLButtonElement;
    btnAmbience.addEventListener('click', () => {
      this.sound.unlock();
      const next = !this.sound.isAmbienceEnabled();
      this.sound.setAmbienceEnabled(next);
      btnAmbience.classList.toggle('active', next);
      btnAmbience.textContent = next ? '开启' : '关闭';
    });

    root.querySelector('#btnChalk')!.addEventListener('click', () => {
      this.strokeCtrl.chalkLevel = 1.0;
      if (this.canLocalPlayerAct() && this.sceneMgr.cameraOptions.hands) this.sceneMgr.hands.chalk();
      this.showToast('已擦巧粉 (100%)');
    });

    const sampleStatus = root.querySelector('#sampleStatus')!;
    const sampleButton = root.querySelector('#btnSample') as HTMLButtonElement;
    const refreshSamples = () => {
      const status = this.sound.sampleStatus;
      sampleStatus.textContent = { loading: '音效加载中', recorded: '实录混音 v2.1', fallback: '合成音效' }[
        status
      ];
      sampleButton.disabled = status === 'loading';
      sampleButton.textContent = status === 'fallback' ? '重新加载实录' : '试听';
    };
    this.sound.onSampleStatusChange = refreshSamples;
    refreshSamples();
    sampleButton.addEventListener('click', () => {
      if (this.sound.sampleStatus === 'fallback') {
        this.sound.retrySamples();
      } else if (this.sound.isMuted()) {
        this.showToast('请先取消游戏静音');
      } else if (this.isPlayingShot) {
        this.showToast('请等球停稳后再试听');
      } else {
        void this.sound.previewSounds().catch(() => this.showToast('浏览器暂时无法播放音频'));
      }
    });

    const btnMute = root.querySelector('#btnMute') as HTMLButtonElement;
    btnMute.addEventListener('click', () => {
      this.sound.unlock();
      this.sound.setMuted(!this.sound.isMuted());
      btnMute.textContent = this.sound.isMuted() ? '静音' : '有声';
    });
  }

  private syncAimSettings(): void {
    const online = this.appMode === 'online_1v1';
    const aid = document.querySelector<HTMLButtonElement>('#btnAid')!;
    const trace = document.querySelector<HTMLButtonElement>('#btnTrace')!;
    const labels: Record<AimAidLevel, string> = {
      novice: '新手全辅助',
      amateur: '进阶短线',
      pro: '职业无辅助',
    };
    aid.disabled = trace.disabled = online;
    aid.textContent = online ? '联机禁用' : labels[this.sceneMgr.getAimAidLevel()];
    trace.textContent = online ? '联机禁用' : this.showTrace ? '开启' : '关闭';
    trace.classList.toggle('active', !online && this.showTrace);
  }

  private switchMode(mode: AppMode, autoJoinRoomCode?: string): void {
    this.leaveExtras();
    this.review.clear();
    this.coach.leave();
    this.appMode = mode;
    document.querySelector('.hud')!.classList.toggle('training', mode === 'practice');
    document.querySelector('#studio')!.classList.toggle('hidden', mode !== 'practice');
    this.onlineClient.music = this.desk.entries[0];
    this.onlineClient.format = this.desk.format;
    this.sceneMgr.setOnlineMatch(mode === 'online_1v1');
    const pace = document.querySelector<HTMLSelectElement>('#clothPace')!;
    pace.disabled = mode === 'online_1v1';
    pace.value = this.sceneMgr.pace = pace.disabled ? 'standard' : this.localPace;
    this.syncAimSettings();
    this.elLastRuling.textContent = '';
    this.cancelAITurn();
    this.isPlacingCueBall = false;
    this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
    if (mode !== 'online_1v1') {
      this.onlineClient.disconnect();
      this.onlineRoomCode = null;
      this.onlineSeat = null;
      this.onlinePlayers = [null, null];
      this.onlinePendingAuthoritative = null;
      this.onlineWaitingShotAck = false;
      this.updateUrlRoomCode(null);
    }

    document.querySelector('#btnModeAI')?.classList.toggle('active', mode === 'ai');
    document.querySelector('#btnModeLocal')?.classList.toggle('active', mode === 'local_1v1');
    document.querySelector('#btnModeOnline')?.classList.toggle('active', mode === 'online_1v1');
    document.querySelector('#btnModePractice')?.classList.toggle('active', mode === 'practice');

    this.elMatchControls.classList.toggle('hidden', mode === 'practice' || mode === 'online_1v1');
    this.elOnlineControls.classList.toggle('hidden', mode !== 'online_1v1');
    this.elAiDiffSelect.classList.toggle('hidden', mode !== 'ai' || !!this.career);
    document.querySelector('#aiConcedeRow')?.classList.toggle('hidden', mode !== 'ai');
    this.elPracticeControls.classList.toggle('hidden', mode !== 'practice');
    this.elScoreboardWrap.classList.toggle('hidden', mode === 'practice');
    this.elModalBackdrop.classList.add('hidden');

    if (mode === 'practice') {
      this.loadDrill(this.currentDrill);
    } else if (mode === 'online_1v1') {
      this.updateUrlRoomCode(autoJoinRoomCode ?? null);
      this.onlineWaitingShotAck = false;
      this.onlinePendingAuthoritative = null;
      this.sound.cancelShot();
      this.sceneMgr.clearPocketAnimations();
      this.activeResult = null;
      this.localEvaluation = null;
      this.isPlayingShot = false;
      this.matchState = createNewFrame(0);
      this.balls = cloneBalls(this.matchState.balls);
      this.sceneMgr.syncBallsInitial(this.balls);
      this.strokeCtrl.setEnabled(false);
      this.strokeCtrl.releaseCursor();
      this.renderOnlineLobbyModal(autoJoinRoomCode);
      if (autoJoinRoomCode) {
        this.onlineClient.joinRoom(autoJoinRoomCode, '朋友');
      }
    } else {
      this.startNewMatch();
    }
  }

  private updateUrlRoomCode(code: string | null): void {
    if (this.career) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('mode');
    url.searchParams.delete('rack');
    if (this.appMode === 'practice') url.searchParams.set('drill', this.currentDrill);
    else url.searchParams.delete('drill');
    if (code) url.searchParams.set('room', code);
    else url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
  }

  private copyInviteLink(): void {
    if (!this.onlineRoomCode) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', this.onlineRoomCode);
    const link = url.toString();
    navigator.clipboard?.writeText(link).then(
      () => this.showToast(`已复制邀请链接（房间 ${this.onlineRoomCode}），直接发给朋友即可！`),
      () => this.showToast(`邀请链接：${link}`),
    );
  }

  private renderOnlineLobbyModal(prefillCode = ''): void {
    this.strokeCtrl.setEnabled(false);
    this.strokeCtrl.releaseCursor();

    if (this.onlineRoomCode && !(this.onlinePlayers[0] && this.onlinePlayers[1])) {
      // Waiting for friend to join!
      const inviteUrl = new URL(window.location.href);
      inviteUrl.searchParams.set('room', this.onlineRoomCode);
      this.elModalCard.innerHTML = `
        <h2>等待朋友加入房间</h2>
        <div class="room-code-box">${this.onlineRoomCode}</div>
        <p>把链接或房间号发给好友，对方加入后自动开局。</p>
        <div class="input-row">
          <input class="text-input" id="inviteUrlInput" aria-label="邀请链接" readonly value="${inviteUrl.toString()}" />
        </div>
        <div class="modal-actions">
          <button class="btn primary" id="btnModalCopy">复制邀请链接</button>
          <button class="btn" id="btnCancelWait">返回单机模式</button>
        </div>
      `;
      this.elModalBackdrop.classList.remove('hidden');
      this.elModalCard.querySelector('#btnModalCopy')!.addEventListener('click', () => {
        this.copyInviteLink();
      });
      this.elModalCard.querySelector('#btnCancelWait')!.addEventListener('click', () => {
        this.switchMode('ai');
      });
      return;
    }

    const statusLine =
      this.onlineStatus === 'connecting'
        ? `<p style="color:#7dd3fc">${this.onlineStatusDetail || '正在连接联机房间服务...'}</p>`
        : this.onlineStatus === 'error'
          ? `<p style="color:#fca5a5">⚠ ${this.onlineStatusDetail}</p>`
          : `<p>建房后将邀请链接发给好友，或输入好友的房间号。</p>`;

    this.elModalCard.innerHTML = `
      <h2>好友对战</h2>
      ${isEight ? '' : `<div class="input-row"><label>建房赛制 <select class="select" id="netFormat">${formatsHtml(this.desk.format)}</select></label><label>入场曲 <select class="select" id="netMusic">${options(cup.music, this.desk.entries[0])}</select></label></div>`}
      ${statusLine}
      <div class="input-row">
        <label for="nickInput">昵称</label><input class="text-input" id="nickInput" maxlength="12" placeholder="你的昵称（默认：我）" value="我" />
      </div>
      <div class="modal-actions">
        <button class="btn primary" id="btnCreateRoom">创建房间并生成邀请链接</button>
      </div>
      <div class="input-row" style="margin-top:4px">
        <input class="text-input" id="joinCodeInput" aria-label="房间号" maxlength="8" placeholder="输入 6 位房间号" value="${prefillCode}" />
        <button class="btn" id="btnJoinRoom">加入房间</button>
      </div>
      <div class="modal-actions">
        <button class="btn" id="btnBackOffline">返回人机 1v1</button>
      </div>
    `;
    this.elModalBackdrop.classList.remove('hidden');

    const netMusic = this.elModalCard.querySelector<HTMLSelectElement>('#netMusic');
    if (netMusic)
      netMusic.onchange = () => {
        this.onlineClient.music = Number(netMusic.value);
        this.desk.entries[0] = this.onlineClient.music;
        this.sound.unlock();
        this.sound.entrance(this.onlineClient.music);
      };
    const nickInput = this.elModalCard.querySelector('#nickInput') as HTMLInputElement;
    const codeInput = this.elModalCard.querySelector('#joinCodeInput') as HTMLInputElement;

    this.elModalCard.querySelector('#btnCreateRoom')!.addEventListener('click', () => {
      if (!isEight)
        this.onlineClient.format = Number(
          this.elModalCard.querySelector<HTMLSelectElement>('#netFormat')!.value,
        );
      this.sound.unlock();
      this.onlineClient.createRoom(nickInput.value || '房主');
    });
    this.elModalCard.querySelector('#btnJoinRoom')!.addEventListener('click', () => {
      const code = codeInput.value.trim().toUpperCase();
      if (code.length < 4) {
        this.showToast('请输入有效的房间号');
        return;
      }
      this.onlineClient.joinRoom(code, nickInput.value || '挑战者');
    });
    this.elModalCard.querySelector('#btnBackOffline')!.addEventListener('click', () => {
      this.switchMode('ai');
    });
  }

  private readonly thinking = new Solver();
  private turnVersion = 0;
  private cancelAITurn(): void {
    this.turnVersion++;
    this.aiPendingAction = null;
    this.aiAnimPhase = 'idle';
    this.aiAnimTimer = 0;
    this.aiCuePullback = 0.025;
  }

  private async openFastForward(): Promise<void> {
    const initial = this.matchState;
    if (!this.career || this.forwarding || cup.complete(initial) || !initial.tour || initial.tour.format <= 1) return;
    if (this.isPlayingShot || this.strokeCtrl.measuringFollowThrough || this.review.active ||
        initial.phase === 'awaiting_foul_decision' || initial.phase === 'awaiting_black_choice') {
      this.showToast('请等本杆、判罚或回放结束后再模拟');
      return;
    }
    // Freeze an existing AI delivery. A worker still computing a shot must
    // not change the score or concede while the player chooses an option.
    const restartSolver = initial.phase !== 'frame_over' && this.isAITurn() && !this.aiPendingAction;
    if (restartSolver) this.turnVersion++;
    this.forwarding = true;
    try {
      const exit = await this.career.fastForward(initial, state => {
        this.cancelAITurn();
        this.matchState = state;
        this.nextAIBreaker = state.tour!.starter === 0 ? 1 : 0;
        this.saveProgress();
        return this.careerError;
      });
      if (this.matchState === initial) return;
      if (exit === 'settle' && cup.complete(this.matchState) && !this.careerError) {
        location.reload();
      } else if (exit === 'play' && !cup.complete(this.matchState) && !this.careerError) {
        this.elModalBackdrop.classList.add('hidden');
        this.startNewMatch(true);
      } else {
        this.showSimulatedFrame(this.matchState);
      }
    } finally {
      this.forwarding = false;
      if (restartSolver && this.matchState === initial) this.beginAIShot();
    }
  }

  private simulateCareerFrame(interval: boolean): void {
    if (!this.career || cup.complete(this.matchState) || interval !== (this.matchState.phase === 'frame_over')) return;
    if (this.isPlayingShot || this.strokeCtrl.measuringFollowThrough || this.review.active) {
      this.showToast('请等本杆或回放结束后再模拟');
      return;
    }
    const result = this.career.simulate(this.matchState);
    if (!result) return;
    this.showSimulatedFrame(result);
  }

  private showSimulatedFrame(result: SnookerMatchState): void {
    this.cancelAITurn();
    this.isPlacingCueBall = false;
    this.elTurnBanner.classList.remove('show');
    this.matchState = result;
    this.nextAIBreaker = result.tour!.starter === 0 ? 1 : 0;
    this.balls = cloneBalls(result.balls);
    this.sceneMgr.applyBallStates(this.balls);
    this.syncMatchHud();
    this.sound.referee(cup.complete(result) ? 'match' : 'frame');
  }

  private startNewMatch(advance = false): void {
    this.leaveExtras();
    const load = this.pendingLoad;
    this.pendingLoad = null;
    if (!advance || cup.complete(this.matchState)) this.review.clear();
    this.cancelAITurn();
    this.sceneMgr.clearPocketAnimations();
    this.sound.cancelShot();
    this.isPlayingShot = false;
    this.isPlacingCueBall = false;
    this.activeResult = null;
    this.localEvaluation = null;
    this.elLastRuling.textContent = '';
    const starter = this.appMode === 'ai' ? this.nextAIBreaker : 0;
    this.matchState =
      load?.saved ??
      (isEight
        ? createNewFrame(starter)
        : advance && this.matchState.tour
          ? cup.nextFrame(this.matchState)
          : cup.startTour(this.desk.format, starter, [...this.desk.entries]));
    if (this.appMode === 'ai') {
      this.nextAIBreaker = load?.nextBreaker ?? ((this.matchState.tour?.starter ?? starter) === 0 ? 1 : 0);
    }
    this.balls = cloneBalls(this.matchState.balls);
    this.sceneMgr.syncBallsInitial(this.balls);
    this.sceneMgr.renderShotTrace(null);
    this.strokeCtrl.resetTipCenter();
    this.strokeCtrl.elevation = NATURAL_ELEVATION;
    this.strokeCtrl.setAimAngleImmediate(0);
    if (load) {
      this.sceneMgr.skipIntroFlyover();
      this.resumeTurn(load.plannedShot);
      return;
    }
    this.sceneMgr.playIntroFlyover();
    this.syncMatchHud();
    this.intro();
    if (this.isAITurn()) {
      this.strokeCtrl.releaseCursor();
      this.beginAIShot();
      return;
    }
    this.enterCueBallPlacement();
    this.showTurnBanner(
      this.appMode === 'ai'
        ? '本局由你开球'
        : isEight
          ? '中式八球 · 本地双人'
          : this.getPlayerLabel(this.matchState.activePlayer) + ' 开球',
      '在' + this.placementArea + '选择开球位 · 左键放置 · 空格俯视全局',
    );
  }

  private showTurnBanner(title: string, subtitle: string): void {
    this.elTurnTitle.textContent = title;
    this.elTurnSub.textContent = subtitle;
    this.elTurnBanner.classList.add('show');
    window.clearTimeout(this.turnBannerTimer);
    this.turnBannerTimer = window.setTimeout(() => {
      this.elTurnBanner.classList.remove('show');
    }, 1850);
  }

  private bindExtras(root: HTMLElement) {
    const bind = (id: string, fn: () => void) =>
      (root.querySelector<HTMLButtonElement>('#' + id)!.onclick = fn);
    this.review = new Review(
      this.sceneMgr,
      defaultPhysicsEngine,
      () => {
        this.strokeCtrl.setAimAngleImmediate(this.review.returnAngle);
        this.strokeCtrl.setEnabled(this.canLocalPlayerAct() && !this.isPlacingCueBall);
        if (this.matchState.phase === 'frame_over' && this.isMatchMode()) this.syncMatchHud();
      },
      (text) => this.showToast(text),
    );
    this.studio = new Studio(
      this.sceneMgr,
      (l, shot) => this.runStudio(l, shot),
      () => this.loadDrill(this.currentDrill),
      () => this.saveProgress(),
    );
    if (this.desk.venue) this.sceneMgr.venue.set(this.desk.venue);
    if (isEight) root.querySelector('#btnMenu')!.before(root.querySelector('#walk')!);
    bind('walk', () => this.inspect(false));
    bind('replay', () => this.inspect(true));
    bind('tap', () => this.gesture('tap'));
    bind('sorry', () => this.gesture('sorry'));
    bind('studio', () => this.editStudio());
    bind('showStats', () => {
      if (this.matchState.tour)
        this.desk.showStats(this.matchState.tour, [this.getPlayerLabel(0), this.getPlayerLabel(1)]);
    });
    bind('cup', () => {
      this.strokeCtrl.releaseCursor();
      this.desk.settings(
        (mode) => {
          if (mode === 'save') return this.saveMatch();
          if (mode === 'load') {
            try {
              const saved = JSON.parse(localStorage.getItem('fc.match') || '');
              if (!saved.state.tour || !['ai', 'local_1v1'].includes(saved.mode) || !saved.state.tour.format)
                throw Error();
              this.desk.format = saved.state.tour.format;
              this.desk.style = saved.style;
              this.aiDifficulty = this.elAiDiffSelect.value = saved.difficulty;
              saved.state.tour.ready = Date.now();
              this.localPace = saved.pace === 'slow' || saved.pace === 'fast' ? saved.pace : 'standard';
              this.pendingLoad = { saved: saved.state };
              this.switchMode(saved.mode);
            } catch {
              this.pendingLoad = null;
              this.showToast('没有可恢复的本地存档');
            }
          } else this.switchMode(mode as AppMode);
        },
        (i) => {
          this.sound.unlock();
          this.sound.entrance(i);
        },
        () => {
          if (this.sound.isMuted()) {
            this.showToast('请先取消静音');
            return;
          }
          this.sound.unlock();
          const voice = root.querySelector<HTMLSelectElement>('#voice')!.value;
          if (!voice) return;
          this.sound.referee(previewKey(voice, this.previewCall++), true, voice);
        },
        () => {
          this.sound.unlock();
          this.sceneMgr.venue.set(this.desk.venue);
          this.sound.setReferee(!!this.desk.voice, this.desk.voice);
          this.saveProgress();
        },
        this.canSave(),
        this.appMode,
      );
    });
  }

  private saveProgress() {
    if (this.appMode === 'online_1v1') return; // Only the room can restore a network game.
    if (this.appMode === 'practice') {
      if (this.studio.editing || this.studio.playing) {
        checkpoint({ mode: 'practice', pace: this.localPace, layout: this.studio.layout });
      }
      return;
    }
    // The solver finishes before playback. During playback use the settled
    // ruling, never a mid-roll position or the previous player's turn.
    const snapshot = {
      mode: this.appMode,
      pace: this.localPace,
      saved: this.localEvaluation?.nextState ?? this.matchState,
      difficulty: this.aiDifficulty,
      style: this.desk.style,
      nextBreaker: this.nextAIBreaker,
      plannedShot: this.isAITurn() && !this.localEvaluation ? this.aiPendingAction ?? undefined : undefined,
    } satisfies Exclude<Recovery, { mode: 'practice' }>;
    if (this.career) {
      try {
        this.career.save(snapshot);
        this.careerError = '';
      } catch (error) {
        this.careerError = error instanceof Error ? error.message : '浏览器存储不可用';
        this.showToast('生涯保存失败 · ' + this.careerError);
      }
    } else checkpoint(snapshot);
  }

  private canSave() {
    return (
      !this.career && !!this.matchState.tour?.format && ['ai', 'local_1v1'].includes(this.appMode) && !this.isPlayingShot
    );
  }
  private saveMatch() {
    if (!this.canSave()) {
      this.showToast('请在本地普通比赛球停后存档');
      return;
    }
    try {
      localStorage.setItem(
        'fc.match',
        JSON.stringify({
          state: this.matchState,
          pace: this.localPace,
          mode: this.appMode,
          difficulty: this.aiDifficulty,
          style: this.desk.style,
        }),
      );
      this.showToast('比赛已保存到本机');
      return true;
    } catch {
      this.showToast('本机存储不可用');
      return false;
    }
  }
  private intro() {
    const t = this.matchState.tour;
    if (!t || t.frames[0] + t.frames[1]) return;
    this.sound.entrance(t.entries[0]);
    this.sound.entrance(t.entries[1], t.entries[0] ? 2.25 : 0);
  }
  private leaveExtras() {
    this.review.stop();
    if (this.studio.editing || this.studio.playing) this.sceneMgr.setCameraMode(this.previousView);
    this.studio.close();
    this.studioShot = null;
    document.querySelector('.hud')!.classList.remove('editing');
    this.desk.clear();
  }
  private resumeTurn(plannedShot?: AIAction) {
    this.cancelAITurn();
    this.isPlacingCueBall = false;
    this.strokeCtrl.setEnabled(false);
    this.balls = cloneBalls(this.matchState.balls);
    this.sceneMgr.applyBallStates(this.balls);
    if (plannedShot && this.isAITurn() && this.matchState.phase !== 'awaiting_black_choice') {
      this.beginAIShot(plannedShot);
      return;
    }
    this.syncMatchHud();
    if (!this.canLocalPlayerAct()) {
      this.scheduleAITurnIfNeeded();
      return;
    }
    if (this.matchState.cueBallInHand) this.enterCueBallPlacement();
    else {
      this.autoPreAimAtTarget();
      this.strokeCtrl.setEnabled(true);
    }
  }

  private gesture(kind: 'tap' | 'sorry') {
    if (!this.isMatchMode() || Date.now() - this.lastSalute < 1400) return;
    this.lastSalute = Date.now();
    this.sound.unlock();
    const { isStroking, isSelectingTip } = this.strokeCtrl.getReadout();
    const animated = !isStroking && !isSelectingTip && !this.review.active &&
      this.sceneMgr.acknowledge(kind, () => this.sound.knock());
    if (kind === 'tap' && !animated) this.sound.knock();
    if (this.appMode === 'online_1v1') this.onlineClient.salute(kind);
    if(animated)return;
    this.desk.salute(
      this.appMode === 'local_1v1'
        ? this.getPlayerLabel(
            kind === 'tap'
              ? this.matchState.activePlayer
              : ((1 - this.matchState.activePlayer) as PlayerIndex),
          )
        : '你',
      kind,
    );
  }
  private inspect(replay: boolean) {
    if (this.appMode === 'online_1v1' && !(this.onlinePlayers[0] && this.onlinePlayers[1])) {
      this.showToast('等待双方入座后可走台');
      return;
    }
    if (
      this.review.active ||
      this.studio.editing ||
      this.coach.demonstrating ||
      this.isPlayingShot ||
      (this.isOpponentTurn() && this.matchState.phase !== 'frame_over') ||
      (this.matchState.phase === 'awaiting_foul_decision' && this.isMatchMode()) ||
      this.aiPendingAction ||
      this.onlineWaitingShotAck
    ) {
      this.showToast('请在自己出杆前使用');
      return;
    }
    if (replay && this.isMatchMode() && this.matchState.tour?.format === 0 && this.matchState.phase !== 'frame_over') {
      this.showToast('限时赛结束后可回放');
      return;
    }
    this.strokeCtrl.setEnabled(false);
    this.strokeCtrl.releaseCursor();
    this.sceneMgr.skipIntroFlyover();
    this.elModalBackdrop.classList.add('hidden');
    this.sceneMgr.renderShotTrace(null);
    this.sceneMgr.hideEquipment();
    this.review.start(
      replay,
      this.balls,
      this.strokeCtrl.aimAngle,
      isEight || (this.appMode === 'online_1v1' && this.matchState.phase !== 'frame_over')
        ? undefined
        : (result) => {
            const balls = result.initialBalls.filter((b) => b.status === 'on_table');
            const rack = encode({
              balls,
              target: result.telemetry.firstHitBallId ?? '',
              zone: null,
              radius: 0.15,
            });
            try {
              decode(rack);
            } catch {
              this.showToast('球贴近袋口，无法完整还原球型');
              return;
            }
            const url = new URL(location.href);
            url.search = new URLSearchParams({ game: 'snooker', rack }).toString();
            window.open(url, '_blank', 'noopener');
          },
      this.appMode !== 'online_1v1',
    );
  }
  private editStudio(layout?: Layout) {
    if (this.appMode !== 'practice' || isEight) return;
    this.cancelAITurn();
    this.coach.leave();
    this.sound.cancelShot();
    this.isPlayingShot = false;
    this.studioShot = null;
    this.sceneMgr.clearPocketAnimations();
    this.sceneMgr.renderShotTrace(null);
    this.strokeCtrl.setEnabled(false);
    this.strokeCtrl.releaseCursor();
    if (!this.studio.playing && !this.studio.editing) this.previousView = this.sceneMgr.getCameraMode();
    this.sceneMgr.setCameraMode('overhead');
    this.sceneMgr.skipIntroFlyover();
    const balls = cloneBalls(this.preShotBalls).filter((b) => b.status === 'on_table');
    this.studio.open(
      layout ??
        (this.studio.playing
          ? this.studio.layout
          : { balls, target: balls.find((b) => b.id !== 'cue')?.id ?? '', zone: null, radius: 0.15 }),
    );
    document.querySelector('.hud')!.classList.add('editing');
  }
  private runStudio(l: Layout, shot?: ShotInput) {
    this.cancelAITurn();
    this.sound.cancelShot();
    this.isPlayingShot = false;
    this.activeResult = null;
    this.sceneMgr.clearPocketAnimations();
    this.sceneMgr.renderShotTrace(null);
    this.balls = cloneBalls(l.balls);
    this.preShotBalls = cloneBalls(this.balls);
    this.sceneMgr.applyBallStates(this.balls);
    document.querySelector('.hud')!.classList.remove('editing');
    this.sceneMgr.setCameraMode(this.previousView);
    const cue = this.balls.find((b) => b.id === 'cue')!,
      target = this.balls.find((b) => b.id === l.target);
    if (shot) this.studioShot = shot;
    const line =
      this.studioShot?.aimAngle ??
      (target ? Math.atan2(target.pos.y - cue.pos.y, target.pos.x - cue.pos.x) : 0);
    this.strokeCtrl.setAimAngleImmediate(line);
    this.strokeCtrl.resetTipCenter();
    this.strokeCtrl.setEnabled(!shot);
    if (shot) {
      this.sound.unlock();
      this.aiPendingAction = { shot, thoughtSummary: '工坊试打', intent: 'pot' };
      this.aiStartAngle = line;
      this.aiAnimPhase = 'aiming';
    }
  }
  private updateClock(at = Date.now()) {
    const s = this.matchState,
      t = s.tour;
    if (this.appMode === 'practice' || !t || t.format !== 0 || s.phase === 'frame_over') return;
    // A local shot beat the clock at contact, even if we are still sampling
    // its follow-through. Online deadlines remain server-authoritative.
    if (this.strokeCtrl.measuringFollowThrough && this.appMode !== 'online_1v1') return;
    const now = this.appMode === 'online_1v1' ? Date.now() + this.onlineClient.clockOffset : at;
    if(t.end && !t.blue)this.sceneMgr.venue.countdown(t.end-now,t.due-now,this.isPlayingShot);
    const next = this.localEvaluation?.nextState.tour ?? this.onlinePendingAuthoritative?.state.tour;
    this.desk.clock(this.isPlayingShot && next && !t.end ? next : t, now, this.isPlayingShot, (last) =>
      this.sound.tick(last),
    );
    if (!t.end || this.isPlayingShot || t.blue || now < Math.min(t.end, t.due)) return;
    if (this.appMode === 'online_1v1') {
      if (now - this.lastClockCheck > 450) {
        this.lastClockCheck = now;
        this.onlineClient.checkClock();
      }
      return;
    }
    const updated = cup.expired(s, now);
    if (updated === s) return;
    this.review.stop();
    this.matchState = updated;
    this.resumeTurn();
    this.sound.referee(
      updated.tour?.blue
        ? 'blue'
        : updated.winner !== null
          ? 'match'
          : 'foul' + (updated.scores[updated.activePlayer] - s.scores[updated.activePlayer]),
    );
    this.showToast(
      updated.tour?.blue
        ? '时间到 · 蓝球决胜'
        : updated.winner !== null
          ? '时间到'
          : '出杆超时 · 对手全台自由球',
    );
  }
  private announce(prev: PlayerIndex, preBreak: number, foul?: FoulDetail) {
    const s = this.matchState,
      t = s.tour;
    if (!t) return;
    if (t.blue && s.phase !== 'frame_over') {
      if (!t.attempts) this.sound.referee('blue');
      return;
    }
    if (s.phase === 'awaiting_black_choice') return;
    const points =
      foul?.penaltyPoints ??
      (s.preShotSnapshot ? s.scores[1 - prev] - s.preShotSnapshot.scores[1 - prev] : 0);
    const made = s.currentBreak > preBreak && s.activePlayer === prev;
    const call =
      s.phase === 'frame_over'
        ? cup.complete(s)
          ? 'match'
          : 'frame'
        : points > 0
          ? (foul?.isMiss ? 'miss' : 'foul') + points
          : made
            ? String(s.currentBreak)
            : '';
    this.sound.referee(
      s.phase === 'frame_over' && made && this.desk.voice === 'en-GB' ? String(s.currentBreak) : call,
    );
    if (s.phase !== 'frame_over') this.desk.flash(t, s.currentBreak);
  }

  private autoPreAimAtTarget(): void {
    if (
      !isEight &&
      (this.desk.auto === 'manual' || (this.appMode === 'online_1v1' && this.desk.auto === 'recommended'))
    )
      return;
    const cue = this.balls.find((b) => b.id === 'cue' && b.status === 'on_table');
    if (!cue) return;
    const live = this.balls.filter((b) => b.status === 'on_table' && b.color !== 'cue');
    let candidates: BallState[] = [];
    if (isEight) {
      candidates = eight.targets(this.matchState);
    } else if (this.matchState.targetMode === 'red') {
      candidates = live.filter((b) => b.color === 'red');
    } else if (this.matchState.targetMode === 'color') {
      candidates = live.filter((b) => b.color !== 'red');
    } else {
      const nextColor = COLOR_ORDER.find((c) => live.some((b) => b.color === c));
      candidates = nextColor ? live.filter((b) => b.color === nextColor) : [];
    }
    if (candidates.length === 0) return;

    let nearest = candidates[0];
    let bestD = Infinity;
    for (const c of candidates) {
      let d = Math.hypot(c.pos.x - cue.pos.x, c.pos.y - cue.pos.y);
      if (!isEight && this.desk.auto === 'recommended') {
        const blocked = (a: Vec2, b: Vec2) =>
          live.some((o) => {
            if (o === c) return false;
            const x = b.x - a.x,
              y = b.y - a.y;
            const t = Math.max(0, Math.min(1, ((o.pos.x - a.x) * x + (o.pos.y - a.y) * y) / (x * x + y * y)));
            return Math.hypot(o.pos.x - a.x - t * x, o.pos.y - a.y - t * y) < 2 * BALL_RADIUS;
          });
        const base = Math.atan2(c.pos.y - cue.pos.y, c.pos.x - cue.pos.x);
        d +=
          Math.min(
            ...TABLE.pockets.map((p) => {
              const x = p.dropCenter.x - c.pos.x,
                y = p.dropCenter.y - c.pos.y;
              return (
                Math.hypot(x, y) +
                2 * (1 - Math.cos(Math.atan2(y, x) - base)) +
                (blocked(c.pos, p.dropCenter) ? 6 : 0)
              );
            }),
          ) + (blocked(cue.pos, c.pos) ? 12 : 0);
      }
      if (d < bestD) {
        bestD = d;
        nearest = c;
      }
    }
    this.strokeCtrl.setAimAngleImmediate(Math.atan2(nearest.pos.y - cue.pos.y, nearest.pos.x - cue.pos.x));
  }

  private scheduleAITurnIfNeeded(): void {
    if (this.appMode !== 'ai' || this.isPlayingShot || this.matchState.phase === 'frame_over' ||
        this.matchState.phase === 'awaiting_black_choice') {
      return;
    }

    if (
      this.matchState.phase === 'awaiting_foul_decision' &&
      this.matchState.pendingFoul?.beneficiary === 1
    ) {
      this.strokeCtrl.setEnabled(false);
      const version = ++this.turnVersion;
      const state = this.matchState;
      this.thinking.submit('foul', {
        eight: isEight, pace: this.sceneMgr.pace, state, style: this.desk.style, difficulty: this.aiDifficulty, traits: this.career?.traits,
      }, dec => {
        if (version !== this.turnVersion || this.matchState !== state || !state.pendingFoul) return;
        const decLabel =
          dec === 'reset_and_replay'
            ? 'AI 决定：要求你复位重打 (Miss)！'
            : dec === 'force_opponent_play'
              ? 'AI 决定：让你原地继续击球'
              : 'AI 决定：自己接手击球';
        const foul = state.pendingFoul;
        this.showToast(`${this.foulMessage(foul)} · ${decLabel}`, 4600);
        window.setTimeout(() => {
          if (this.appMode !== 'ai' || this.matchState.pendingFoul !== foul) return;
          this.matchState = applyFoulDecision(this.matchState, dec);
          this.ensureCueBallPlacedInD();
          this.balls = cloneBalls(this.matchState.balls);
          this.sceneMgr.applyBallStates(this.balls);
          this.syncMatchHud();
          if (this.isAITurn()) {
            this.beginAIShot();
          } else {
            this.strokeCtrl.setEnabled(true);
          }
        }, 1150);
      });
      return;
    }

    if (this.isAITurn() && this.matchState.phase !== 'awaiting_foul_decision') {
      this.beginAIShot();
    }
  }

  private beginAIShot(plannedShot?: AIAction): void {
    this.strokeCtrl.setEnabled(false);
    if (plannedShot) {
      this.acceptPlan(concede(this.matchState, this.aiConcedeMargin, plannedShot) ? null : plannedShot, true);
      return;
    }
    this.ensureCueBallPlacedInD();
    const state = this.matchState;
    const version = ++this.turnVersion;
    this.thinking.submit('plan', {
      state, eight: isEight, pace: this.sceneMgr.pace, difficulty: this.aiDifficulty, style: this.desk.style, traits: this.career?.traits,
      seed: state.phase === 'break_off' ? this.aiOpenings.next() : Date.now() & 0xffffff,
      margin: this.aiConcedeMargin,
    }, action => {
      if (version === this.turnVersion && this.matchState === state && this.isAITurn())
        this.acceptPlan(action, false);
    });
  }

  private acceptPlan(action: AIAction | null, restored: boolean) {
    if (!action) {
      this.cancelAITurn();
      this.matchState = concedeFrame(this.matchState, 1);
      this.syncMatchHud();
      return;
    }
    if (restored) {
      this.animateAIShot(action);
      return;
    }
    if (action.cueBallPlacement && this.matchState.cueBallInHand) {
      const placed = placeCueBallInD(this.matchState, action.cueBallPlacement);
      if (placed !== this.matchState) {
        this.matchState = placed;
      }
    }
    if (action.calledBallId) this.matchState = eight.callBall(this.matchState, action.calledBallId);
    if (action.freeBallId && this.matchState.freeBallAvailable) {
      this.matchState = declareFreeBall(this.matchState, action.freeBallId);
    }
    if (action.nominatedColor && this.matchState.targetMode === 'color') {
      this.matchState = nominateColor(this.matchState, action.nominatedColor);
    }

    this.balls = cloneBalls(this.matchState.balls);
    this.sceneMgr.applyBallStates(this.balls);
    this.animateAIShot(action);
  }

  private animateAIShot(action: AIAction): void {
    this.aiPendingAction = action;
    this.syncMatchHud();
    this.aiAnimPhase = 'aiming';
    this.aiAnimTimer = 0;
    this.aiCuePullback = 0.025;
    this.aiStartAngle = this.strokeCtrl.aimAngle;
    this.sceneMgr.triggerCameraTransition(0.75);
  }

  private legalPosition(pos: Vec2): boolean {
    if (this.matchState.tour?.anywhere) return cup.validAnywhere(this.matchState, pos);
    return isEight
      ? eight.validPlacement(this.matchState, pos)
      : defaultPhysicsEngine.isValidDPosition(pos, this.matchState.balls);
  }

  private get placementArea(): string {
    if (this.matchState.tour?.anywhere) return '全台';
    return isEight ? (this.matchState.pool?.hand === 'head' ? '开球线后' : '全台') : 'D 区';
  }

  private ensureCueBallPlacedInD(): void {
    if (isEight) return;
    if (!this.matchState.cueBallInHand) return;
    const cue = this.matchState.balls.find((b) => b.id === 'cue');
    if (cue && cue.status === 'on_table' && this.legalPosition(cue.pos)) {
      if (this.matchState.phase === 'ball_in_hand_d') {
        this.matchState = placeCueBallInD(this.matchState, { x: cue.pos.x, y: cue.pos.y });
      }
      return;
    }

    const candidates = [
      { x: BAULK_LINE_X - 0.14, y: -0.11 },
      { x: BAULK_LINE_X - 0.14, y: 0.11 },
      { x: BAULK_LINE_X - 0.16, y: 0 },
      { x: BAULK_LINE_X - 0.08, y: -0.18 },
      { x: BAULK_LINE_X - 0.08, y: 0.18 },
    ];
    for (const pos of candidates) {
      const next = placeCueBallInD(this.matchState, pos);
      if (next !== this.matchState) {
        this.matchState = next;
        return;
      }
    }
    for (let r = 0.04; r <= D_RADIUS - 0.01; r += 0.03) {
      for (let a = Math.PI * 0.55; a <= Math.PI * 1.45; a += 0.25) {
        const pos = { x: BAULK_LINE_X + Math.cos(a) * r, y: Math.sin(a) * r };
        const next = placeCueBallInD(this.matchState, pos);
        if (next !== this.matchState) {
          this.matchState = next;
          return;
        }
      }
    }
  }

  private clampToBaulkD(pos: Vec2): Vec2 {
    if (isEight || this.matchState.tour?.anywhere) {
      const xMax =
        this.matchState.pool?.hand === 'head' ? BAULK_LINE_X - 0.0001 : TABLE.halfLength - BALL_RADIUS;
      return {
        x: Math.max(-TABLE.halfLength + BALL_RADIUS, Math.min(xMax, pos.x)),
        y: Math.max(-TABLE.halfWidth + BALL_RADIUS, Math.min(TABLE.halfWidth - BALL_RADIUS, pos.y)),
      };
    }
    const x = Math.min(BAULK_LINE_X, pos.x);
    let y = pos.y;
    const dx = x - BAULK_LINE_X;
    const dist = Math.hypot(dx, y);
    const maxR = D_RADIUS - 0.001;
    if (dist > maxR && dist > 1e-6) {
      const scale = maxR / dist;
      return { x: BAULK_LINE_X + dx * scale, y: y * scale };
    }
    return { x, y };
  }

  private findDefaultValidDPos(): Vec2 {
    if (isEight) return eight.defaultPosition(this.matchState);
    const candidates: Vec2[] = [
      { x: BAULK_LINE_X - 0.14, y: -0.11 },
      { x: BAULK_LINE_X - 0.14, y: 0.11 },
      { x: BAULK_LINE_X - 0.16, y: 0 },
      { x: BAULK_LINE_X - 0.08, y: -0.18 },
      { x: BAULK_LINE_X - 0.08, y: 0.18 },
    ];
    for (const c of candidates) {
      if (this.legalPosition(c)) {
        return c;
      }
    }
    for (let r = 0.04; r <= D_RADIUS - 0.01; r += 0.03) {
      for (let a = Math.PI * 0.55; a <= Math.PI * 1.45; a += 0.25) {
        const pos = { x: BAULK_LINE_X + Math.cos(a) * r, y: Math.sin(a) * r };
        if (this.legalPosition(pos)) {
          return pos;
        }
      }
    }
    return { x: BAULK_LINE_X - 0.14, y: 0 };
  }

  private enterCueBallPlacement(): void {
    if (
      !this.isMatchMode() ||
      !this.canLocalPlayerAct() ||
      !this.matchState.cueBallInHand ||
      this.isPlayingShot
    ) {
      return;
    }
    const cue = this.matchState.balls.find((b) => b.id === 'cue');
    if (cue && cue.status === 'on_table' && this.legalPosition(cue.pos)) {
      this.placementPos = { x: cue.pos.x, y: cue.pos.y };
    } else {
      this.placementPos = this.findDefaultValidDPos();
    }
    this.placementValid = this.legalPosition(this.placementPos);
    this.isPlacingCueBall = true;
    this.strokeCtrl.setEnabled(false);
    this.strokeCtrl.releaseCursor();
    this.syncMatchHud();
  }

  private confirmCueBallPlacement(): void {
    if (!this.isPlacingCueBall) return;
    if (!this.legalPosition(this.placementPos)) {
      this.placementValid = false;
      this.showToast('该位置与其他球重叠，请选择空位');
      return;
    }
    const next = placeCueBallInD(this.matchState, this.placementPos);
    if (next === this.matchState) return;

    this.matchState = next;
    this.balls = cloneBalls(this.matchState.balls);
    this.isPlacingCueBall = false;
    this.elTurnBanner.classList.remove('show');
    this.sceneMgr.triggerCueBallDrop(this.placementPos);
    this.sound.playBallPlace({ x: this.placementPos.x, y: this.placementPos.y, z: BALL_RADIUS });

    if (this.appMode === 'online_1v1') {
      this.onlineClient.sendPlaceCueBall(this.placementPos);
    }

    if (this.matchState.phase === 'break_off' && !isEight) {
      this.strokeCtrl.setAimAngleImmediate(0);
    } else {
      this.autoPreAimAtTarget();
    }
    this.sceneMgr.triggerCameraTransition(0.42);
    this.strokeCtrl.setEnabled(true);
    this.syncMatchHud();
  }

  private nudgeCueBallInD(dx: number, dy: number): void {
    const cue = this.matchState.balls.find((b) => b.id === 'cue');
    if (!cue) return;
    const target = { x: cue.pos.x + dx, y: cue.pos.y + dy };
    const next = placeCueBallInD(this.matchState, target);
    if (next !== this.matchState) {
      this.matchState = next;
      this.balls = cloneBalls(this.matchState.balls);
      this.sceneMgr.applyBallStates(this.balls);
      if (this.appMode === 'online_1v1') {
        this.onlineClient.sendPlaceCueBall(target);
      }
    }
  }

  private getPlayerLabel(seat: PlayerIndex): string {
    if (this.career) return this.career.names[seat];
    if (this.appMode === 'ai') return seat === 0 ? '你' : `AI (${DIFFICULTY_LABELS[this.aiDifficulty]})`;
    if (this.appMode === 'online_1v1') {
      const p = this.onlinePlayers[seat];
      const base = p ? p.name.replace(/[<>]/g, '') : `等待中`;
      return seat === this.onlineSeat ? `${base} (你)` : base;
    }
    return `P${seat + 1}`;
  }

  private getCurrentTargetDisplay(): { label: string; colorHex: number } {
    if (this.matchState.endReason === 'simulation') return { label: '本局模拟结束', colorHex: 0xf4c26e };
    if (this.matchState.phase === 'awaiting_black_choice' || this.matchState.phase === 'respot_black')
      return { label: '争黑决胜', colorHex: BALL_HEX_COLORS.black };
    if (isEight) return { label: objective(this.matchState), colorHex: 0xf4c26e };
    if (this.matchState.freeBallId) {
      const fb = this.matchState.balls.find((b) => b.id === this.matchState.freeBallId);
      if (fb) {
        return { label: `自由球:${COLOR_LABELS[fb.color]}`, colorHex: BALL_HEX_COLORS[fb.color] };
      }
    }
    if (this.matchState.targetMode === 'red') {
      return { label: '目标: 红球', colorHex: BALL_HEX_COLORS.red };
    }
    if (this.matchState.targetMode === 'color') {
      if (this.matchState.nominatedColor) {
        return {
          label: `报球: ${COLOR_LABELS[this.matchState.nominatedColor]}`,
          colorHex: BALL_HEX_COLORS[this.matchState.nominatedColor],
        };
      }
      return { label: '目标: 任选彩球', colorHex: BALL_HEX_COLORS.blue };
    }
    const nextColor = COLOR_ORDER.find((c) =>
      this.matchState.balls.some((b) => b.color === c && b.status === 'on_table'),
    );
    if (nextColor) {
      return { label: `清彩: ${COLOR_LABELS[nextColor]}`, colorHex: BALL_HEX_COLORS[nextColor] };
    }
    return { label: '单局结束', colorHex: BALL_HEX_COLORS.black };
  }

  private presentBlackToss(): void {
    const state = this.matchState;
    const winner = state.activePlayer;
    this.strokeCtrl.setEnabled(false);
    this.strokeCtrl.releaseCursor();
    this.elSubStrip.classList.add('hidden');
    if (!this.elModalBackdrop.classList.contains('hidden') && this.elModalCard.querySelector('.black-toss')) return;
    const owner = this.isAITurn() ? 'ai' : this.isOpponentTurn() ? 'remote' : 'local';
    const decide = (choice: 'play' | 'pass') => {
      if (!this.isMatchMode() || this.matchState.phase !== 'awaiting_black_choice' ||
          this.matchState.activePlayer !== winner) return;
      if (this.appMode === 'online_1v1') {
        this.onlineClient.sendBlackChoice(choice);
        return;
      }
      if (state !== this.matchState) return;
      this.matchState = chooseBlackOrder(state, winner, choice);
      this.resumeTurn();
      this.showTurnBanner('争黑 · ' + this.getPlayerLabel(this.matchState.activePlayer) + ' 先打',
        '母球在 D 区内自由摆放');
    };
    this.elModalBackdrop.classList.remove('hidden');
    showBlackToss(this.elModalCard, winner, state.scores[0],
      [this.getPlayerLabel(0), this.getPlayerLabel(1)], owner, decide);
    this.sound.referee('respot');
    if (owner === 'ai') {
      const choice = aiBlackChoice(this.desk.style, this.aiDifficulty);
      window.setTimeout(() => decide(choice), 3000);
    }
  }

  private syncMatchHud(): void {
    document.getElementById('btnNewFrame')!.textContent =
      (this.matchState.tour?.format ?? 1) > 1 ? '重开比赛' : '新开一局';
    if (!this.isMatchMode()) return;

    this.saveProgress();
    const st = this.matchState;
    // Conceding before placing the cue ball can leave the former breaker in
    // placement mode across an online rematch. Only the current owner may place.
    if (this.isPlacingCueBall && (!st.cueBallInHand || !this.canLocalPlayerAct())) {
      this.isPlacingCueBall = false;
      this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
    }
    this.elP0Name.title = this.elP0Name.textContent = this.getPlayerLabel(0);
    this.elP1Name.title = this.elP1Name.textContent = this.getPlayerLabel(1);
    this.elP0Score.textContent = String(st.scores[0]);
    this.elP1Score.textContent = String(st.scores[1]);
    const showTurn = st.phase !== 'frame_over' && st.phase !== 'awaiting_black_choice';
    this.elLockPrompt.classList.toggle('compact', st.phase !== 'break_off');
    this.elP0Box.classList.toggle('active', st.activePlayer === 0 && showTurn);
    this.elP1Box.classList.toggle('active', st.activePlayer === 1 && showTurn);

    if (st.pool) {
      for (const seat of [0, 1] as const) {
        const label = seat === 0 ? this.elP0Name : this.elP1Name;
        const score = seat === 0 ? this.elP0Score : this.elP1Score;
        const group = document.createElement('small');
        group.textContent = groupName(st, seat);
        label.append(group);
        score.textContent = st.pool.groups[seat] ? String(7 - st.scores[seat]) : '–';
        score.title = '本组剩余球数';
      }
    }
    const target = this.getCurrentTargetDisplay();
    const canCall = this.canCallBall();
    const called = st.phase === 'playing' && st.pool?.calledBallId;
    const callLabel = called ? `<strong class="pool-call">已报 ${Number(called.slice(1))} 号</strong>` : '';
    this.elMatchMid.innerHTML = st.pool
      ? `<span>${target.label} ${callLabel}</span><span class="pool-strip">${remaining(st, canCall)}</span>`
      : `
      <span><i class="target-dot" style="background:${hexToCss(target.colorHex)}"></i>${target.label}</span>
      <span>单杆 <b>${st.currentBreak}</b></span>
      <span>余分 <b>${st.remainingPointsOnTable}</b></span>
    `;

    if (st.tour) {
      this.elMatchMid.innerHTML = board(st, target.label);
      const w = cup.wins(st);
      this.sceneMgr.venue.score(
        ` ${st.scores[0]}　 ${w[0]}　 ${cup.labelOf(st.tour.format)}　 ${w[1]}　 ${st.scores[1]}`,
      );
      if (st.phase === 'frame_over') this.desk.clear();
    }
    if (st.phase === 'awaiting_black_choice') {
      this.presentBlackToss();
      return;
    }
    const touching = defaultPhysicsEngine.detectTouchingBalls(this.balls);
    const subParts: string[] = [];
    if (isEight) {
      this.elLockPrompt.querySelector('#callHint')!.textContent = !canCall ? ''
        : called ? '再点球号取消报球' : '组合球先报球 · Esc 后点目标球或球号';
    }

    if (this.isOpponentTurn() && st.phase !== 'frame_over' && st.phase !== 'awaiting_foul_decision') {
      subParts.push('<span class="spectator-note"></span>');
    } else {
      if (!isEight && touching.length > 0 && st.phase === 'playing') {
        subParts.push(
          `<span style="color:#fde047">⚠ 贴球 (${touching.map((t) => COLOR_LABELS[t.color]).join(',')})：请向远离方向击球</span>`,
        );
      }

      if (st.cueBallInHand && st.phase !== 'awaiting_foul_decision' && st.phase !== 'frame_over') {
        if (this.isPlacingCueBall) {
          subParts.push(
            `<span id="placementHint" style="color:${this.placementValid ? '#4ade80' : '#fca5a5'}">${this.placementValid ? this.placementArea + '摆球 · 移动选位 · 左键放置' : '⚠ 与其他球重叠：请选择空位'}</span>`,
          );
        } else {
          subParts.push(
            `<button class="btn" id="btnRepickCue" style="padding:2px 9px;font-size:12px">重摆母球 (B)</button><span style="color:#7dd3fc">I/J/K/L 微调</span>`,
          );
        }
      }

      if (st.phase === 'playing' && st.targetMode === 'color') {
        const chips = COLOR_ORDER.filter((c) =>
          st.balls.some((b) => b.color === c && b.status === 'on_table'),
        )
          .map(
            (c) =>
              `<button class="color-chip ${st.nominatedColor === c ? 'selected' : ''}" data-nom="${c}" title="报球: ${COLOR_LABELS[c]}" style="background:${hexToCss(BALL_HEX_COLORS[c])}"></button>`,
          )
          .join('');
        subParts.push(`<span>报球:</span>${chips}`);
      }

      if (st.phase === 'playing' && st.freeBallAvailable && !st.freeBallId) {
        const candidates = st.balls.filter(
          (b) =>
            b.status === 'on_table' &&
            b.color !== 'cue' &&
            (st.targetMode === 'red' ? b.color !== 'red' : true),
        );
        const fbBtns = candidates
          .slice(0, 6)
          .map(
            (b) =>
              `<button class="color-chip" data-fb="${b.id}" title="指定自由球: ${COLOR_LABELS[b.color]}" style="background:${hexToCss(BALL_HEX_COLORS[b.color])}"></button>`,
          )
          .join('');
        subParts.push(`<span style="color:#4ade80">自由球可选:</span>${fbBtns}`);
      }
    }

    if (subParts.length > 0) {
      this.elSubStrip.innerHTML = subParts.join('<span style="opacity:0.3">|</span>');
      this.elSubStrip.classList.remove('hidden');
      const spectator = this.elSubStrip.querySelector('.spectator-note');
      if (spectator) {
        const unlock = st.phase === 'break_off' && !navigator.userActivation?.hasBeenActive && !this.sound.isMuted();
        const plan = this.appMode === 'ai' ? this.aiPendingAction?.thoughtSummary || 'AI 思考中' : '对手瞄球中';
        spectator.textContent = `${unlock ? '点击球台开启声音' : plan} · V 切换视角`;
      }

      this.elSubStrip.querySelector('#btnRepickCue')?.addEventListener('click', () => {
        this.enterCueBallPlacement();
      });

      this.elSubStrip.querySelectorAll<HTMLButtonElement>('[data-nom]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!this.canLocalPlayerAct()) return;
          const color = btn.dataset.nom as ColorBall;
          if (this.appMode === 'online_1v1') {
            this.onlineClient.sendNominateColor(color);
          } else {
            this.matchState = nominateColor(this.matchState, color);
            this.syncMatchHud();
          }
          this.showToast(`已报球：${COLOR_LABELS[color]}`);
        });
      });

      this.elSubStrip.querySelectorAll<HTMLButtonElement>('[data-fb]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!this.canLocalPlayerAct()) return;
          const id = btn.dataset.fb!;
          if (this.appMode === 'online_1v1') {
            this.onlineClient.sendDeclareFreeBall(id);
          } else {
            this.matchState = declareFreeBall(this.matchState, id);
            this.syncMatchHud();
          }
          this.showToast('已声明自由球');
        });
      });
    } else {
      this.elSubStrip.classList.add('hidden');
    }

    // Decide whether local player should see the Foul Decision modal
    const isLocalFoulDecider =
      st.phase === 'awaiting_foul_decision' &&
      st.pendingFoul !== null &&
      (this.appMode === 'local_1v1' ||
        (this.appMode === 'ai' && st.pendingFoul.beneficiary === 0) ||
        (this.appMode === 'online_1v1' && st.pendingFoul.beneficiary === this.onlineSeat));

    if (isLocalFoulDecider && st.pendingFoul) {
      this.strokeCtrl.setEnabled(false);
      this.strokeCtrl.releaseCursor();
      const f = st.pendingFoul;
      const offenderName = this.getPlayerLabel(f.offender);
      const benName = this.getPlayerLabel(f.beneficiary);
      const freeHint = st.freeBallAvailable ? '（已形成斯诺克，选自己打可声明自由球）' : '';

      this.elModalCard.innerHTML = st.pool
        ? breakDialog(st)
        : `
        <h2>${f.isMiss ? '犯规并判未击中 (Foul & a Miss)' : '犯规判定 (Foul)'}</h2>
        <p>${offenderName} 犯规（${foulReasons(f)}），${benName} 获得 <b>+${f.penaltyPoints} 分</b>。<br/>请决定下一杆处理方式：${freeHint}</p>
        <div class="modal-actions">
          <button class="btn primary" data-dec="play_on">${benName} 自己继续打${st.freeBallAvailable ? ' (含自由球)' : ''}</button>
          <button class="btn" data-dec="force_opponent_play">让 ${offenderName} 原地继续打</button>
          ${f.isMiss ? `<button class="btn warn" data-dec="reset_and_replay">↺ 复位重打（恢复至犯规前球位）</button>` : ''}
        </div>
      `;
      this.elModalBackdrop.classList.remove('hidden');

      // Keep the backdrop intercepting input while the player checks the layout.
      const peek = document.createElement('button');
      peek.className = 'btn peek-table';
      peek.textContent = '查看台面';
      peek.setAttribute('aria-expanded', 'true');
      peek.addEventListener('click', () => {
        const viewing = peek.getAttribute('aria-expanded') === 'true';
        peek.setAttribute('aria-expanded', String(!viewing));
        peek.textContent = viewing ? '返回判罚' : '查看台面';
      });
      this.elModalCard.prepend(peek);

      this.elModalCard.querySelectorAll<HTMLButtonElement>('[data-dec]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const dec = btn.dataset.dec as 'play_on' | 'force_opponent_play' | 'reset_and_replay';
          this.elModalBackdrop.classList.add('hidden');
          if (this.appMode === 'online_1v1') {
            this.onlineClient.sendFoulDecision(dec);
            return;
          }
          this.matchState = applyFoulDecision(this.matchState, dec);
          if (this.isAITurn()) {
            this.ensureCueBallPlacedInD();
            this.balls = cloneBalls(this.matchState.balls);
            this.sceneMgr.applyBallStates(this.balls);
            this.syncMatchHud();
            if (!isEight && dec === 'reset_and_replay') {
              this.showToast('已复位至犯规前球位，请重打');
            }
            this.beginAIShot();
          } else {
            if (this.matchState.cueBallInHand && this.canLocalPlayerAct()) {
              this.balls = cloneBalls(this.matchState.balls);
              this.sceneMgr.applyBallStates(this.balls);
              this.enterCueBallPlacement();
            } else {
              this.ensureCueBallPlacedInD();
              this.balls = cloneBalls(this.matchState.balls);
              this.sceneMgr.applyBallStates(this.balls);
              this.syncMatchHud();
              this.strokeCtrl.setEnabled(true);
            }
            if (!isEight && dec === 'reset_and_replay') {
              this.showToast('已复位至犯规前球位，请重打');
            }
          }
        });
      });
    } else if (st.phase === 'frame_over') {
      this.strokeCtrl.setEnabled(false);
      this.strokeCtrl.releaseCursor();
      const winnerLabel = st.winner === null ? '本局结束' : `${this.getPlayerLabel(st.winner)} 获胜！`;
      const simulated = st.endReason === 'simulation';
      const p0L = this.getPlayerLabel(0);
      const p1L = this.getPlayerLabel(1);
      const aiConceded = this.appMode === 'ai' && st.endReason === 'concession' && st.winner === 0;
      const on = finalColourOn(st);
      const lastBalls = on && { blue: '蓝球、粉球和黑球', pink: '粉球和黑球', black: '黑球' }[on];
      const concession = lastBalls
        ? `只剩${lastBalls}，落后 ${st.scores[0] - st.scores[1]} 分，AI 已认输。`
        : 'AI 已认输';
      this.elModalCard.innerHTML = `
        <h2>${simulated ? '第 ' + (cup.wins(st)[0] + cup.wins(st)[1]) + ' 局模拟 · ' : ''}${winnerLabel}</h2>
        ${st.tour ? `<div class="series-result">${cup.complete(st) ? '比赛结束' : '局间休息'}　${cup.wins(st).join('　−　')}　${cup.labelOf(st.tour.format)}${st.tour.blue ? '　点蓝 ' + st.tour.blue.join('−') : ''}</div>${simulated ? '' : stats(st.tour)}` : ''}
        ${aiConceded ? `<p>${concession}</p>` : ''}
        ${simulated ? `<p>本局比分　<b>${p0L} ${st.scores[0]} – ${st.scores[1]} ${p1L}</b><br>模拟部分不计入技术统计和单杆纪录。</p>`
          : st.pool ? '<p>' + (st.pool.ending ?? '认输结束') + '</p>' : `<p>最终比分：<b>${p0L} ${st.scores[0]} : ${st.scores[1]} ${p1L}</b><br/>单局最高杆：${p0L} (${st.highestBreak[0]}) / ${p1L} (${st.highestBreak[1]})</p>`}
        <div class="modal-actions">
          <button class="btn primary" id="btnRematch">${st.tour && !cup.complete(st) ? '下一局' : this.career ? '结算并返回生涯' : '再来一场'}</button>
          ${this.career && !cup.complete(st) ? '<button class="btn" id="simulateNext">模拟下一局</button>' : ''}
          ${this.career && !cup.complete(st) ? '<button class="btn" id="simulateRemaining">模拟余赛</button>' : ''}
          ${this.review.count ? '<button class="btn" id="finalReplay">回看比赛</button>' : ''}
          ${this.canSave() ? '<button class="btn" id="intervalSave">局间存档</button>' : ''}
          ${this.career ? (cup.complete(st) ? '' : '<a class="btn" href="">保存并离场</a>') : '<a class="btn" href="./">返回大厅</a>'}
        </div>
      `;
      this.elModalBackdrop.classList.remove('hidden');
      this.elModalCard.querySelector('#finalReplay')?.addEventListener('click', () => this.inspect(true));
      this.elModalCard.querySelector('#simulateNext')?.addEventListener('click', () => this.simulateCareerFrame(true));
      this.elModalCard.querySelector('#simulateRemaining')?.addEventListener('click', () => void this.openFastForward());
      this.elModalCard.querySelector('#intervalSave')?.addEventListener('click', (event) => {
        (event.target as HTMLElement).textContent = this.saveMatch() ? '已存至本机' : '本机存储不可用';
      });
      this.elModalCard.querySelector('#btnRematch')!.addEventListener('click', () => {
        if (this.career && cup.complete(this.matchState)) {
          this.saveProgress();
          if (!this.careerError) location.reload();
          return;
        }
        this.elModalBackdrop.classList.add('hidden');
        if (this.appMode === 'online_1v1') {
          this.onlineClient.sendRematch();
        } else {
          this.startNewMatch(true);
        }
      });
    } else if (!(this.appMode === 'online_1v1' && !(this.onlinePlayers[0] && this.onlinePlayers[1]))) {
      this.elModalBackdrop.classList.add('hidden');
    }
  }

  private syncGearButton(): void {
    const btn = document.querySelector('#btnGear');
    if (!btn) return;
    const labels: Record<PowerGear, string> = {
      soft: '轻推 (1)',
      normal: '标准 (2)',
      power: '大力 (3)',
    };
    const opening = isEight && this.matchState.phase === 'break_off';
    btn.textContent = (opening ? '开球 · ' : '') + labels[this.strokeCtrl.powerGear];
  }

  private describeSpin(nx: number, ny: number): string {
    const parts: string[] = [];
    if (ny > 0.42) parts.push('强高杆');
    else if (ny > 0.14) parts.push('高杆');
    else if (ny < -0.46) parts.push('强低杆');
    else if (ny < -0.28) parts.push('低杆');
    else if (ny < -0.1) parts.push('中低/蹬杆');
    if (nx > 0.14) parts.push('右塞');
    else if (nx < -0.14) parts.push('左塞');
    else if (Math.abs(nx) >= 0.002) parts.push(nx > 0 ? '微右塞' : '微左塞');
    return parts.length > 0 ? parts.join('+') : '中杆';
  }

  private loadDrill(
    drill: PracticeDrillId,
    mode: 'free' | 'demo' | 'follow' = drill === 'masse_escape' ? 'demo' : 'free',
  ): void {
    if (this.appMode !== 'practice') return;
    if (this.studio.editing || this.studio.playing) checkpoint(null);
    this.leaveExtras();
    this.coach.reset(drill, mode === 'follow');
    this.elLockPrompt.classList.remove('compact');
    this.sceneMgr.skipIntroFlyover();
    this.elTurnBanner.classList.remove('show');
    this.elToast.classList.remove('show');
    this.cancelAITurn();
    this.sceneMgr.clearPocketAnimations();
    this.sound.cancelShot();
    this.isPlayingShot = false;
    this.isPlacingCueBall = false;
    this.activeResult = null;
    this.localEvaluation = null;
    const layout = createPracticeDrill(drill);
    const sameSet = this.balls.length === layout.length && this.balls.every((b, i) => b.id === layout[i].id);
    this.balls = layout;
    this.preShotBalls = cloneBalls(layout);
    if (sameSet) this.sceneMgr.applyBallStates(layout);
    else this.sceneMgr.syncBallsInitial(layout);
    this.sceneMgr.updateCueBallPlacementVisual(false, this.placementPos, true, 0);
    this.sceneMgr.renderShotTrace(null);
    this.strokeCtrl.resetTipCenter();
    this.strokeCtrl.elevation = NATURAL_ELEVATION;

    const cue = this.balls.find((b) => b.id === 'cue');
    const target = this.balls.find((b) => b.id === 'red_1') ?? this.balls.find((b) => b.id !== 'cue');
    if (cue && target) {
      this.strokeCtrl.setAimAngleImmediate(Math.atan2(target.pos.y - cue.pos.y, target.pos.x - cue.pos.x));
    } else {
      this.strokeCtrl.setAimAngleImmediate(0);
    }
    const lesson = this.coach.lesson;
    const shot = lessonShot(lesson, this.balls);
    if (lesson.masse) this.coach.drawRoute(tableEngine(isEight, this.sceneMgr.pace).simulateShot(this.balls, shot));
    if (mode === 'follow') this.strokeCtrl.setAimAngleImmediate(shot.aimAngle);
    this.preShotAimAngle = this.strokeCtrl.aimAngle;
    this.strokeCtrl.setEnabled(mode !== 'demo');
    if (mode === 'demo') {
      this.sound.unlock();
      this.strokeCtrl.releaseCursor();
      this.coach.begin();
      this.aiPendingAction = {
        shot,
        thoughtSummary: lesson.name,
        intent: lesson.masse ? 'snooker_escape' : drill === 'standard_rack' ? 'break_off' : drill === 'cushion_side_drill' ? 'safety' : 'pot',
      };
      this.aiAnimPhase = 'aiming';
      this.aiStartAngle = this.strokeCtrl.aimAngle;
    }
  }

  private retryPreviousShot(): void {
    if (this.studio.playing) {
      this.studio.start();
      return;
    }
    if (this.coach.demonstrating) {
      this.loadDrill(this.currentDrill, 'follow');
      return;
    }
    this.coach.retry();
    if (this.preShotBalls.length === 0) return;
    this.sceneMgr.clearPocketAnimations();
    this.sound.cancelShot();
    this.isPlayingShot = false;
    this.activeResult = null;
    this.sceneMgr.renderShotTrace(null);
    this.balls = cloneBalls(this.preShotBalls);
    this.strokeCtrl.setAimAngleImmediate(this.preShotAimAngle);
    this.sceneMgr.applyBallStates(this.balls);
    this.strokeCtrl.setEnabled(true);
    this.showToast('已复位至上一杆');
  }

  private cycleCameraMode(): void {
    const modes: CameraMode[] = ['aim', 'orbit', 'overhead', 'object_inspect'];
    const labels: Record<CameraMode, string> = {
      aim: '固定母球瞄准',
      orbit: '自由环视',
      overhead: '俯视走位',
      object_inspect: '目标球线路',
    };
    const next = modes[(modes.indexOf(this.sceneMgr.getCameraMode()) + 1) % modes.length];
    this.sceneMgr.setCameraMode(next);
    const btn = document.querySelector('#btnCam');
    if (btn) btn.textContent = labels[next];
    this.showToast(`视角：${labels[next]}`);
  }

  private handlePlayerShotSubmit(rawShot: ShotInput, struckAt: number): void {
    if (this.review.active || this.studio.editing || document.querySelector('dialog[open]')) return;
    const was = this.matchState;
    this.updateClock(struckAt);
    if (was !== this.matchState || !this.canLocalPlayerAct() || this.isPlacingCueBall) return;
    if (this.appMode === 'online_1v1') {
      const clearance = computeCueClearance(this.balls, rawShot.aimAngle, rawShot.tipOffsetY, TABLE);
      const shot: ShotInput = {
        ...rawShot,
        elevation: Math.max(rawShot.elevation, clearance.minElevation),
      };
      this.onlineWaitingShotAck = true;
      this.elOnlineRoomBadge.textContent = '等待判球…';
      this.strokeCtrl.setEnabled(false);
      this.onlineClient.sendShot(shot);
      return;
    }

    this.executeShotLocal(rawShot);
  }

  private executeShotLocal(rawShot: ShotInput): void {
    if (this.isMatchMode() && this.appMode !== 'online_1v1') {
      this.ensureCueBallPlacedInD();
      this.balls = cloneBalls(this.matchState.balls);
    }

    let shot = rawShot;
    if (this.appMode !== 'online_1v1') {
      const clearance = computeCueClearance(this.balls, rawShot.aimAngle, rawShot.tipOffsetY, TABLE);
      shot = { ...rawShot, elevation: Math.max(rawShot.elevation, clearance.minElevation) };
    }

    this.preShotBalls = cloneBalls(this.balls);
    this.preShotAimAngle = this.strokeCtrl.aimAngle;
    this.strokeCtrl.setEnabled(false);

    const result = tableEngine(isEight, this.sceneMgr.pace).simulateShot(this.balls, shot);
    // Lock the referee's decision to the target and free ball at impact. Only
    // publish it after the very last drop animation, even on a long slow roll.
    this.localEvaluation =
      this.appMode === 'ai' || this.appMode === 'local_1v1' ? evaluateShot(this.matchState, result) : null;
    if (this.localEvaluation) this.saveProgress();
    const after = this.localEvaluation?.nextState ?? this.onlinePendingAuthoritative?.state;
    this.sceneMgr.prepareReturn(result, this.localEvaluation && after?.tour?.format !== 0 ? after?.balls : undefined);
    this.crowd =
      this.isMatchMode() && after && (isEight || this.desk.venue !== 3)
        ? reaction(this.matchState, after, result)
        : undefined;
    this.activeResult = result;
    this.playbackTime = 0;
    this.playbackFrameIdx = 0;
    this.playedEventIdx = 0;
    this.isPlayingShot = true;
    if (this.elSubStrip.querySelector('.spectator-note')) this.elSubStrip.classList.add('hidden');
    this.elSubStrip.querySelectorAll<HTMLButtonElement>('[data-nom], [data-fb]').forEach((button) => {
      button.disabled = true;
    });
    this.elMatchMid.querySelectorAll<HTMLButtonElement>('[data-call]').forEach((b) => {
      b.disabled = true;
    });
    this.sound.beginShot(result.events, result.shot);
    this.review.record(
      result,
      this.isMatchMode() ? this.getPlayerLabel(this.matchState.activePlayer) : '训练',
    );
    if (this.appMode === 'practice' && !this.studio.playing) this.coach.fired();

    this.sceneMgr.renderShotTrace(
      (this.showTrace || this.coach.demonstrating) && this.appMode !== 'online_1v1' ? result : null,
    );
    this.renderTelemetry(result);

    if (result.telemetry.miscued) {
      this.showToast('滑杆 (Miscue)! 请减小打点偏心或按 C 擦巧粉');
    }
  }

  private renderTelemetry(res: ShotSimulationResult): void {
    const t = res.telemetry;
    const potted = res.events.filter((e) => e.type === 'ball_pocket').map((e) => e.ballId);
    const sepStr =
      t.firstHitSeparationAngleDeg !== null ? `${t.firstHitSeparationAngleDeg.toFixed(1)}°` : '—';
    const rollStr = t.firstRollingTime !== null ? `${(t.firstRollingTime * 1000).toFixed(0)} ms` : '—';

    this.elTelemetryBody.innerHTML = `
      <div class="stat-row"><span>出杆速度</span><span>${res.shot.cueSpeed.toFixed(2)} m/s</span></div>
      <div class="stat-row"><span>白球初速</span><span>${t.cueBallInitialSpeed.toFixed(2)} m/s</span></div>
      <div class="stat-row"><span>侧旋 ωz</span><span>${t.cueBallInitialOmega.z.toFixed(1)} rad/s</span></div>
      <div class="stat-row"><span>转纯滚</span><span>${rollStr}</span></div>
      <div class="stat-row"><span>首撞分离角</span><span>${sepStr}</span></div>
      <div class="stat-row"><span>进球</span><span>${potted.length > 0 ? potted.join(', ') : '无'}</span></div>
    `;
  }

  private foulMessage(foul: FoulDetail): string {
    if (isEight)
      return (
        '犯规 · ' +
        foulReasons(foul) +
        ' · ' +
        (this.matchState.pool?.choice ? '等待选择' : this.placementArea + '自由球')
      );
    return `犯规：${foulReasons(foul)} · ${this.getPlayerLabel(foul.beneficiary)} +${foul.penaltyPoints} 分`;
  }

  private showRuling(
    result: ShotSimulationResult,
    striker: PlayerIndex,
    announcement: string,
    foul?: FoulDetail,
  ): void {
    const message = foul ? this.foulMessage(foul) : announcement;
    // Retain the player's last call while the AI/opponent plays the next shot.
    if (!this.isRemoteStriker(striker)) {
      const name = (id: string | null): string => {
        const ball = result.initialBalls.find((b) => b.id === id);
        return ball
          ? isEight && ball.id !== 'cue'
            ? numberOf(ball) + ' 号'
            : COLOR_LABELS[ball.color]
          : '无';
      };
      const pots = result.events.filter((e) => e.type === 'ball_pocket').map((e) => name(e.ballId));
      const label = this.appMode === 'local_1v1' ? this.getPlayerLabel(striker) : '你';
      const { firstHitBallId, distanceToFirstHit } = result.telemetry;
      const distance =
        distanceToFirstHit === null ? '' : `，白球走行 ${(distanceToFirstHit * 1000).toFixed(1)} mm`;
      this.elLastRuling.textContent = `${label}的上一杆 · 首碰 ${name(firstHitBallId)}${distance} · 入袋 ${pots.join('、') || '无'} · ${message}`;
    }
    // Only skip routine calls. Online pool fouls can arrive as announcements alone.
    if (!foul && (announcement === '换手' || /^Player [12] to play$/.test(announcement))) return;
    if (!(this.appMode === 'ai' && this.matchState.pendingFoul?.beneficiary === 1)) {
      this.showToast(message, foul ? 4600 : 2400);
    }
  }

  private isRemoteStriker(striker: PlayerIndex): boolean {
    return (
      (this.appMode === 'ai' && striker === 1) ||
      (this.appMode === 'online_1v1' && striker !== this.onlineSeat)
    );
  }

  private showToast(msg: string, duration = 2400): void {
    this.elToast.textContent = msg;
    this.elToast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.elToast.classList.remove('show');
    }, duration);
  }

  private stepAIAnimation(dt: number): void {
    if (!this.aiPendingAction || this.aiAnimPhase === 'idle') return;
    if (this.sceneMgr.isIntroPlaying()) return;
    this.aiAnimTimer += dt;
    const target = this.aiPendingAction.shot;
    const teaching = this.coach.demonstrating;
    if (!teaching && !isEight && this.appMode === 'ai')
      this.aiAnimTimer += dt * (1 / playingProfile(this.desk.style, this.career?.traits).tempo - 1);
    const checked = !teaching && !isEight && this.appMode === 'ai' && target.followThrough !== undefined;
    const flowing = !checked && !teaching && !isEight && this.appMode === 'ai' && this.desk.style === 'flow';
    const peak = teaching
      ? this.coach.lesson.pull / 100
      : checked
        ? Math.min(0.15, 0.045 + target.cueSpeed * 0.031)
        : flowing
          ? Math.min(0.28, 0.095 + 0.049 * target.cueSpeed)
          : 0.268;

    if (this.aiAnimPhase === 'aiming') {
      const dur = teaching ? this.coach.aimDuration : 0.72;
      const p = Math.min(1, this.aiAnimTimer / dur);
      if (teaching) this.coach.animate('aiming', p);
      const ease = 1 - Math.pow(1 - (teaching ? Math.min(1, p / this.coach.aimEnd) : p), 3);
      const delta = normalizeAngleDelta(this.aiStartAngle, target.aimAngle);
      this.strokeCtrl.setAimAngleImmediate(this.aiStartAngle + delta * ease);
      this.aiCuePullback = 0.028 + (flowing ? 0.06 * Math.sin(p * Math.PI * 2) ** 2 : 0);
      if (p >= 1) {
        this.aiAnimPhase = 'backswing';
        this.aiAnimTimer = 0;
      }
    } else if (this.aiAnimPhase === 'backswing') {
      const dur = teaching ? 2.1 : 0.42;
      const p = Math.min(1, this.aiAnimTimer / dur);
      const pull = Math.sin((teaching ? Math.min(1, p / 0.76) : p) * Math.PI * 0.5);
      this.aiCuePullback = 0.028 + (peak - 0.028) * pull;
      if (teaching) this.coach.animate('backswing', pull);
      if (p >= 1) {
        this.aiAnimPhase = 'strike';
        this.aiAnimTimer = 0;
      }
    } else if (this.aiAnimPhase === 'strike') {
      // Slow down the demonstration only. A quadratic delivery reaches the
      // lesson's impact speed at the ball when played back at normal speed.
      const dur = teaching ? 4 * ((2 * peak) / target.cueSpeed) : 0.11;
      const p = Math.min(1, this.aiAnimTimer / dur);
      this.aiCuePullback = peak * (1 - (teaching || flowing ? p * p : p));
      if (teaching) this.coach.animate('strike', p);
      if (p >= 1) {
        const shotToFire = this.aiPendingAction.shot;
        this.cancelAITurn();
        this.executeShotLocal(shotToFire);
      }
    }
  }

  private milestones(prevBreak: number, next: SnookerMatchState) {
    if (next.currentBreak >= 147 && prevBreak < 147) this.showTurnBanner('单杆 147', '满分杆');
    else if (next.currentBreak >= 100 && prevBreak < 100)
      this.showTurnBanner('单杆破百 (Century Break)!', '单杆 ' + next.currentBreak + ' 分');
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const elapsed = Math.max(0, Math.min(0.25, (now - this.lastRafTime) / 1000));
    const dt = Math.min(0.05, elapsed);
    if (this.fpsReadout) {
      if (!this.fpsStart) this.fpsStart = now;
      this.fpsFrames++;
      if (now - this.fpsStart >= 750) {
        this.fpsReadout.textContent = Math.round(1000 * this.fpsFrames / (now - this.fpsStart)) + ' FPS';
        this.fpsStart = now;
        this.fpsFrames = 0;
      }
    }
    this.lastRafTime = now;

    if (this.forwarding) return;
    this.updateClock();
    if (this.review.active) {
      this.review.render(elapsed);
      return;
    }
    this.strokeCtrl.update(dt);
    if (this.coach.readyToReset(dt)) this.loadDrill(this.currentDrill, 'follow');
    this.stepAIAnimation(dt);

    // Smoothly interpolate live remote opponent aiming in online 1v1
    if (this.appMode === 'online_1v1' && this.isOpponentTurn()) {
      const a = 1 - Math.exp(-dt * 14);
      const dAng = normalizeAngleDelta(this.remoteAim.aimAngle, this.remoteAimTarget.aimAngle);
      this.remoteAim.aimAngle += dAng * a;
      this.remoteAim.elevation += (this.remoteAimTarget.elevation - this.remoteAim.elevation) * a;
      this.remoteAim.tipOffsetX += (this.remoteAimTarget.tipOffsetX - this.remoteAim.tipOffsetX) * a;
      this.remoteAim.tipOffsetY += (this.remoteAimTarget.tipOffsetY - this.remoteAim.tipOffsetY) * a;
      this.remoteAim.cuePullback += (this.remoteAimTarget.cuePullback - this.remoteAim.cuePullback) * a;
    }

    if (this.isPlayingShot && this.activeResult) {
      const res = this.activeResult;
      const prevSimTime = Math.min(res.duration, this.playbackTime);
      this.playbackTime += elapsed;
      this.sound.scheduleShot(this.playbackTime, res.shot);
      if (this.crowd && this.playbackTime >= this.crowd.at) {
        this.sceneMgr.venue.react(['frame','maximum','century'].includes(this.crowd.moment));
        this.sound.playApplause(this.crowd.moment);
        this.crowd = undefined;
      }
      const clampedSimTime = Math.min(res.duration, this.playbackTime);
      const simDt = Math.max(0, clampedSimTime - prevSimTime);

      // Advance existing drops up to each pocket event. A ball entering at
      // the end of a long frame should not be half way down the chute yet.
      let pocketCursor = this.playbackTime - elapsed;
      const advanceDrops = (until: number) => {
        if (until <= pocketCursor) return;
        this.sceneMgr.updateAnimations(until - pocketCursor, {
          onLeatherWallHit: (pos, speed) => this.sound.playPocketLeatherHit(pos, speed),
          onRunnerEntry: (pos, speed) => this.sound.playRunnerEntry(pos, speed),
          onRunnerStop: (pos, againstBall) => this.sound.playRunnerStop(pos, againstBall),
        });
        pocketCursor = until;
      };
      while (
        this.playedEventIdx < res.events.length &&
        res.events[this.playedEventIdx].time <= this.playbackTime
      ) {
        const ev = res.events[this.playedEventIdx];
        if (ev.type === 'ball_pocket') {
          advanceDrops(ev.time);
          this.sceneMgr.triggerPocketVisualForEvent(ev, res);
        }
        this.playedEventIdx++;
      }

      while (
        this.playbackFrameIdx + 1 < res.frames.length &&
        res.frames[this.playbackFrameIdx + 1].time <= clampedSimTime
      ) {
        this.playbackFrameIdx++;
      }

      const f0 = res.frames[this.playbackFrameIdx];
      if (this.coach.demonstrating && this.coach.lesson.masse) {
        const white = f0.balls.find(b => b.id === 'cue');
        if (white) this.coach.track(f0.time, white.pos);
      }
      const f1 = res.frames[Math.min(this.playbackFrameIdx + 1, res.frames.length - 1)];
      const span = f1.time - f0.time;
      const alpha = span > 1e-6 ? Math.max(0, Math.min(1, (clampedSimTime - f0.time) / span)) : 0;
      this.sceneMgr.applyInterpolatedFrames(f0, f1, alpha, simDt);

      for (let i = 0; i < f0.balls.length; i++) {
        const snap0 = f0.balls[i];
        const snap1 =
          f1.balls[i]?.id === snap0.id ? f1.balls[i] : (f1.balls.find((x) => x.id === snap0.id) ?? snap0);
        const b = this.balls.find((x) => x.id === snap0.id);
        if (b) {
          if (alpha > 0 && snap0.status === 'on_table' && snap1.status === 'on_table') {
            b.pos = {
              x: snap0.pos.x + (snap1.pos.x - snap0.pos.x) * alpha,
              y: snap0.pos.y + (snap1.pos.y - snap0.pos.y) * alpha,
              z: snap0.pos.z + (snap1.pos.z - snap0.pos.z) * alpha,
            };
            b.vel = {
              x: snap0.vel.x + (snap1.vel.x - snap0.vel.x) * alpha,
              y: snap0.vel.y + (snap1.vel.y - snap0.vel.y) * alpha,
              z: snap0.vel.z + (snap1.vel.z - snap0.vel.z) * alpha,
            };
          } else {
            b.pos = { ...snap0.pos };
            b.vel = { ...snap0.vel };
          }
          b.status = alpha > 0.5 ? snap1.status : snap0.status;
          b.motionState = snap0.motionState;
        }
      }

      advanceDrops(this.playbackTime);

      const settled=this.playbackTime >= res.duration && !this.sceneMgr.hasActivePocketAnimations();
      const returning=this.sceneMgr.returning(this.playbackTime,settled);
      if (settled && !returning) {
        this.isPlayingShot = false;
        this.sound.updateRollingSound(this.balls, false);
        if (this.appMode === 'online_1v1' && this.onlinePendingAuthoritative) {
          const auth = this.onlinePendingAuthoritative;
          this.onlinePendingAuthoritative = null;
          this.matchState = auth.state;
          this.balls = cloneBalls(this.matchState.balls);
          this.sceneMgr.applyBallStates(this.balls);
          this.showRuling(res, auth.prevActive, auth.announcement, auth.state.pendingFoul ?? undefined);
          this.syncMatchHud();
          this.announce(auth.prevActive, auth.prevBreak, auth.state.pendingFoul ?? undefined);
          this.milestones(auth.prevBreak, this.matchState);

          const turnChanged = this.matchState.activePlayer !== auth.prevActive;
          if (this.canLocalPlayerAct()) {
            if (this.matchState.cueBallInHand && this.matchState.phase !== 'awaiting_foul_decision') {
              this.enterCueBallPlacement();
            } else {
              if (turnChanged || this.matchState.currentBreak > 0) {
                this.autoPreAimAtTarget();
                this.sceneMgr.triggerCameraTransition(turnChanged ? 0.8 : 0.55);
              }
              this.strokeCtrl.setEnabled(true);
            }
          } else if (turnChanged && this.isOpponentTurn() && this.matchState.phase !== 'awaiting_black_choice') {
            this.sceneMgr.triggerCameraTransition(0.75);
          }
        } else if (this.localEvaluation && this.appMode !== 'online_1v1') {
          const prevActive = this.matchState.activePlayer;
          const prevBreak = this.matchState.currentBreak;
          const evalRes = this.localEvaluation;
          this.localEvaluation = null;
          this.matchState = evalRes.nextState;
          // Do not charge the next striker for dropped animation frames or a late pocket drop.
          const clock = this.matchState.tour;
          if (clock?.format === 0 && !clock.blue && this.matchState.phase !== 'frame_over') {
            clock.ready = Date.now();
            clock.due = clock.ready + (clock.end - clock.ready > 300000 ? 15000 : 10000);
          }
          if (this.matchState.phase !== 'awaiting_foul_decision' && this.matchState.phase !== 'frame_over') {
            this.ensureCueBallPlacedInD();
          }
          this.balls = cloneBalls(this.matchState.balls);
          this.sceneMgr.applyBallStates(this.balls);
          const call =
            evalRes.pointsAwarded > 0 && this.matchState.phase === 'playing'
              ? `${this.getPlayerLabel(prevActive)} +${evalRes.pointsAwarded} 分 · 单杆 ${this.matchState.currentBreak} 分`
              : evalRes.refereeAnnouncement;
          this.showRuling(res, prevActive, call, evalRes.foul);
          this.syncMatchHud();
          this.announce(prevActive, prevBreak, evalRes.foul);
          this.milestones(prevBreak, this.matchState);
          if (
            this.canLocalPlayerAct() &&
            this.matchState.phase !== 'awaiting_foul_decision' &&
            this.matchState.phase !== 'frame_over'
          ) {
            if (this.matchState.cueBallInHand) {
              this.enterCueBallPlacement();
            } else {
              const turnChanged = this.matchState.activePlayer !== prevActive;
              if (turnChanged || this.matchState.currentBreak > 0) {
                this.autoPreAimAtTarget();
                this.sceneMgr.triggerCameraTransition(turnChanged ? 0.8 : 0.55);
              }
              this.strokeCtrl.setEnabled(true);
            }
          } else {
            this.scheduleAITurnIfNeeded();
          }
        } else {
          this.balls = cloneBalls(res.finalBalls);
          const cue = this.balls.find((b) => b.id === 'cue');
          if (cue && cue.status !== 'on_table') {
            cue.status = 'on_table';
            cue.pos = { x: -1.18, y: 0, z: BALL_RADIUS };
            cue.vel = { x: 0, y: 0, z: 0 };
            cue.omega = { x: 0, y: 0, z: 0 };
            cue.motionState = 'stationary';
            this.showToast('母球摔袋，已回 D 区 (按 R 可重打)');
          }
          this.sceneMgr.applyBallStates(this.balls);
          if (this.studio.playing) {
            const restored = this.studio.result(res);
            if (restored) {
              this.balls = cloneBalls(restored);
              this.sceneMgr.applyBallStates(this.balls);
            }
          } else if (this.appMode === 'practice') this.coach.finished(res);
          this.strokeCtrl.setEnabled(!this.coach.demonstrating);
        }
      }
    } else {
      this.sceneMgr.updateAnimations(dt);
      this.sound.updateRollingSound(this.balls, false);
    }

    const readout = this.strokeCtrl.getReadout();
    const aiActive = this.aiAnimPhase !== 'idle' && this.aiPendingAction !== null;
    const onlineRemoteActive = this.appMode === 'online_1v1' && this.isOpponentTurn();

    const activeAngle = onlineRemoteActive ? this.remoteAim.aimAngle : this.strokeCtrl.aimAngle;
    const tipScale = this.coach.demonstrating ? this.coach.tipRatio : 1;
    const activeTipX = aiActive
      ? this.aiPendingAction!.shot.tipOffsetX * tipScale
      : onlineRemoteActive
        ? this.remoteAim.tipOffsetX
        : this.strokeCtrl.tipOffsetX;
    const activeTipY = aiActive
      ? this.aiPendingAction!.shot.tipOffsetY * tipScale
      : onlineRemoteActive
        ? this.remoteAim.tipOffsetY
        : this.strokeCtrl.tipOffsetY;
    const clearance = computeCueClearance(this.balls, activeAngle, activeTipY, TABLE);
    this.strokeCtrl.minElevation = clearance.minElevation;
    const requestedElevation = aiActive
      ? this.aiPendingAction!.shot.elevation
      : onlineRemoteActive ? this.remoteAim.elevation : this.strokeCtrl.elevation;
    const effectiveElevation = Math.max(
      this.coach.demonstrating ? this.coach.cueElevation(requestedElevation) : requestedElevation,
      clearance.minElevation,
    );
    if (this.appMode === 'practice' && !this.isPlayingShot && !this.activeResult) {
      this.coach.updateAngles(activeAngle, effectiveElevation);
    }
    const activePullback = aiActive
      ? this.aiCuePullback
      : onlineRemoteActive
        ? this.remoteAim.cuePullback
        : readout.cuePullback;

    // Stream live aiming to online friend at ~15 Hz when it's our turn
    if (this.appMode === 'online_1v1' && this.canLocalPlayerAct()) {
      this.onlineClient.sendAimUpdate({
        aimAngle: activeAngle,
        elevation: effectiveElevation,
        tipOffsetX: activeTipX,
        tipOffsetY: activeTipY,
        cuePullback: activePullback,
      });
    }

    this.sceneMgr.updateCueBallPlacementVisual(
      this.isPlacingCueBall,
      this.placementPos,
      this.placementValid,
      now / 1000,
    );

    const guide =
      this.appMode === 'practice' && !this.studio.playing && this.coach.guiding ? this.coach.lesson : null;
    const previewCueSpeed = previewSpeed(this.strokeCtrl.cueSpeedLimit, guide?.speed,
      readout.isStroking && !aiActive && !onlineRemoteActive ? readout.liveSpeedMs : undefined);
    const viewingTable = this.matchState.phase === 'awaiting_foul_decision' &&
      !!this.elModalCard.querySelector('.peek-table[aria-expanded="false"]');
    this.sceneMgr.updateCueAndAim(this.balls, {
      aimAngle: activeAngle,
      elevation: effectiveElevation,
      tipOffsetX: activeTipX,
      tipOffsetY: activeTipY,
      cuePullback: activePullback,
      cueLateralOffset: aiActive || onlineRemoteActive ? 0 : readout.cueLateralOffset,
      restType: clearance.restType,
      previewCueSpeed: aiActive ? this.aiPendingAction!.shot.cueSpeed : previewCueSpeed,
      chalkLevel: aiActive ? this.aiPendingAction!.shot.chalkLevel : this.strokeCtrl.chalkLevel,
      lateralErrorRad: aiActive ? this.aiPendingAction!.shot.lateralErrorRad : readout.lateralErrorRad,
      visible: !viewingTable && !this.isPlayingShot && !this.isPlacingCueBall && !this.studio.editing,
    });
    this.sceneMgr.showStaff(this.isMatchMode());
    this.sceneMgr.updateCamera(
      this.balls,
      activeAngle,
      this.strokeCtrl.aimPitch,
      this.strokeCtrl.aimDistance,
      this.isPlayingShot,
      this.isOpponentTurn() && this.isMatchMode(),
      readout.isSelectingTip && !aiActive && !onlineRemoteActive && !this.isPlacingCueBall,
      this.activeResult?.telemetry.firstHitBallId ?? null,
      dt,
      this.isPlacingCueBall,
      viewingTable || (this.isPlacingCueBall && !!this.matchState.tour?.anywhere),
      readout.isStroking && !aiActive && !onlineRemoteActive,
    );
    const cam = this.sceneMgr.camera;
    const camElems = cam.matrixWorld.elements;
    this.sound.setCameraListener(cam.position.x, cam.position.z, camElems[0], camElems[2]);
    if (this.isPlayingShot) {
      this.sound.updateRollingSound(this.balls, true);
    }
    this.sceneMgr.render();

    document.querySelector('.hud')!.classList.toggle('aiming', readout.isPointerLocked);
    // Sync ultra-clean HUD
    const modalOpen = !this.elModalBackdrop.classList.contains('hidden');
    this.elLockPrompt.classList.toggle(
      'hidden',
      readout.isPointerLocked ||
        this.coach.demonstrating ||
        this.isPlayingShot ||
        modalOpen ||
        this.isOpponentTurn() ||
        this.isPlacingCueBall,
    );

    const { nx, ny } = this.strokeCtrl.getTipNormalized();
    const dotLeft = `${50 + nx * 50}%`;
    const dotTop = `${50 - ny * 50}%`;
    this.elOverlayDot.style.left = dotLeft;
    this.elOverlayDot.style.top = dotTop;

    const xMm = (this.strokeCtrl.tipOffsetX * 1000).toFixed(1);
    const yMm = (this.strokeCtrl.tipOffsetY * 1000).toFixed(1);
    const spinName = this.describeSpin(nx, ny);
    const tipLimit = defaultPhysicsEngine.config.muTipMax * (0.45 + 0.55 * this.strokeCtrl.chalkLevel);
    const isMiscueZone = Math.hypot(nx, ny) > tipLimit;
    const demoLift = aiActive && this.coach.demonstrating && !!this.coach.lesson.masse &&
      effectiveElevation > NATURAL_ELEVATION;
    const showElevation = demoLift || readout.isPointerLocked && !readout.isSelectingTip &&
      (readout.isElevating || this.strokeCtrl.elevation > NATURAL_ELEVATION) &&
      !this.isPlayingShot && !this.isPlacingCueBall && !this.isOpponentTurn() &&
      !aiActive && !this.coach.demonstrating && !modalOpen && !this.studio.editing && !this.review.active;
    this.elElevation.classList.toggle('hidden', !showElevation);
    if (showElevation) {
      const degrees = (effectiveElevation * 180 / Math.PI).toFixed(2);
      this.elElevation.classList.toggle('adjusting', demoLift || readout.isElevating);
      if (this.elElevationValue.textContent !== degrees + '°') {
        this.elElevationValue.textContent = degrees + '°';
        this.elElevation.style.setProperty('--lift', degrees + 'deg');
      }
      const hint = demoLift ? `AI 示范 · 抬杆至 ${this.coach.lesson.masse!.elevationDeg}°`
        : guide?.masse ? `目标 ${guide.masse.elevationDeg}° · 松开 E 保持杆角`
        : this.strokeCtrl.elevation < clearance.minElevation ? '球杆避障，已到最低角度'
        : isMiscueZone ? '击点太偏，容易滑杆'
        : Math.abs(nx) < 0.03 ? '松开 E 后用左键加左右塞打弧线'
        : spinName + ' · 松开 E 保持角度';
      if (this.elElevationHint.textContent !== hint) this.elElevationHint.textContent = hint;
    }
    if (readout.isSelectingTip) {
      this.elTipOverlay.classList.toggle('guided', !!guide);
      if (guide) {
        this.elTipOverlay.style.setProperty('--guide-x', 50 + (guide.tip[0] * 0.05) / BALL_RADIUS + '%');
        this.elTipOverlay.style.setProperty('--guide-y', 50 - (guide.tip[1] * 0.05) / BALL_RADIUS + '%');
      }
      this.elTipOverlay.style.setProperty('--tip-limit', `${tipLimit * 100}%`);
      this.elTipOverlay.classList.toggle('at-risk', isMiscueZone);
      this.elOverlayLabel.textContent = `${spinName}　X ${xMm}　Y ${yMm} mm${isMiscueZone ? '　易滑杆' : ''}`;
    }
    this.elTipOverlay.classList.toggle(
      'active',
      readout.isSelectingTip && !this.isPlayingShot && !aiActive && !onlineRemoteActive,
    );

    this.elStrokeFilament.classList.toggle('active', readout.isStroking && !this.isPlayingShot);
    if (readout.isStroking) {
      this.elFilamentText.textContent = `拉杆 ${(Math.max(0, readout.cuePullback) * 100).toFixed(1)} cm · ${readout.liveSpeedMs.toFixed(2)} m/s`;
      if (guide) {
        this.elFilamentText.dataset.goal = `目标 ${guide.pull} cm · ${guide.speed.toFixed(2)} m/s`;
      } else if (closeDelivery(this.balls, {
        aimAngle: activeAngle, elevation: effectiveElevation, lateralErrorRad: 0,
      }, BALL_RADIUS)) {
        this.elFilamentText.dataset.goal = '近球 · 触球即停或回拉';
      } else delete this.elFilamentText.dataset.goal;
      this.elMeterFill.style.width = `${Math.min(100, (readout.liveSpeedMs / this.strokeCtrl.cueSpeedLimit) * 100)}%`;
    }
    this.syncGearButton();
  };
}

export function startGame(launch?: Launch) {
  return new SnookerApp(document.getElementById('app')!, launch);
}

export function restoreGame(data: Recovery) {
  const desk = new MatchDesk();
  const sound = new SnookerSoundEngine();
  if (data.mode === 'practice') {
    return startGame({ desk, sound, mode: 'practice', difficulty: 'club', studio: true, pace: data.pace, layout: data.layout });
  }
  const tour = data.saved.tour;
  if (tour) {
    desk.format = tour.format;
    desk.entries = [...tour.entries];
  }
  if (Object.hasOwn(styles, data.style)) desk.style = data.style;
  return startGame({ ...data, desk, sound });
}
