import {Striker,backRail} from './striker';
import {Resin} from './resin';
import { loadCameraSettings, type CameraSettings } from './cameraSettings';
import { CueSightline, shaftPitch } from './cueSightline';
import {Venue} from './venue';
import { stamp } from '../identity';
import { numberTexture } from '../eight/textures';
import { numberOf } from '../eight/equipment';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  BALL_RADIUS,
  BAULK_LINE_X,
  isEight,
  D_RADIUS,
  DEFAULT_CUE_MASS,
  TABLE,
} from './tableProfile';
import type {
  BallState,
  PhysicsEvent,
  ShotSimulationResult,
  SimulationFrame,
  Vec2,
  Vec3,
} from '../core/types';
import { Solver } from '../simulation/solver';
import { ClothPile } from './clothPile';
import { FirstPerson } from './firstPerson';
import { Courtesy } from './courtesy';
import { Referee, returnsFor } from './referee';
import type { Pace } from '../physics/cloth';
import {
  SnookerCameraDirector,
  type PlayerCameraView,
  type SpectatorCameraView,
} from './cameraDirector';
import { physOmegaToThree, physToThree, physXYToThree } from './coord';
import {
  PocketDropAnimator,
  type PocketDropCallbacks,
  type PocketVisualRef,
} from './pocketDropAnimator';
import {
  buildSnookerTableGroup,
  createBallContactShadowTexture,
  createBallSurfaceTextures,
  createSnookerEnvironment,
} from './tableBuilder';

export type CameraMode = PlayerCameraView;
export type { SpectatorCameraView };
export type AimAidLevel = 'novice' | 'amateur' | 'pro';

export interface AimVisualState {
  aimAngle: number;
  elevation: number;
  tipOffsetX: number;
  tipOffsetY: number;
  /** Cue retraction distance in meters behind contact point (0 = touching cue ball) */
  cuePullback: number;
  /** Live lateral offset while stroking (visual feedback) */
  cueLateralOffset: number;
  /** Deploy 3D mechanical brass rest when cue ball is out of hand-bridge reach */
  restType?: 'none' | 'cross' | 'spider';
  /** Representative cue speed for spin-aware trajectory preview (m/s) */
  previewCueSpeed?: number;
  chalkLevel: number;
  lateralErrorRad: number;
  visible: boolean;
}

export class SnookerSceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly venue:Venue;
  readonly camera: THREE.PerspectiveCamera;

  private ballMeshes = new Map<string, THREE.Mesh>();
  private ballShadows = new Map<string, THREE.Mesh>();
  private pocketVisuals = new Map<string, PocketVisualRef>();
  private pocketAnimator = new PocketDropAnimator();
  private readonly pile: ClothPile;
  private lightCanopy: THREE.Object3D | null = null;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private cueStick: THREE.Group;
  readonly hands: FirstPerson;
  private courtesy: Courtesy;

  acknowledge(kind:'tap'|'sorry',knock:()=>void) {
    if (!this.cameraSettings.hands || this.hands.chalking || this.reviewing ||
        this.isIntroPlaying() || this.cameraMode !== 'aim') return false;
    return this.courtesy.play(kind,knock);
  }
  private visitor?:Striker;
  private official?: Referee;
  private staff=false;
  events?:Referee['notify'];
  private reviewing=false;

  showStaff(enabled:boolean) {
    const staff=enabled && !isEight;
    if(!staff && this.staff) this.official?.reset();
    this.staff=staff;
    if(this.staff && this.venue.staffed && !this.official){
      this.official=new Referee(this.scene);
      this.official.notify=(event,p)=>this.events?.(event,p);
    }
  }

  prepareReturn(result:ShotSimulationResult, next?:readonly BallState[]) {
    this.official?.reset(this.venue.staffed && this.staff && next ? returnsFor(result,next) : []);
  }

  returning(time:number,ready:boolean) {
    if(!this.official?.active) return false;
    if(!this.venue.staffed || !this.staff) {this.official.reset();return false}
    return this.official.advance(time,ready,this.ballMeshes,this.ballShadows);
  }
  private cueSightline!: CueSightline;
  private shaftOpacity = 1;
  private restMesh: THREE.Group;
  private aimGroup: THREE.Group;
  private aimMainLine: THREE.Line;
  private ghostBallMesh: THREE.Mesh;
  private objectLine: THREE.Line;
  private tangentLine: THREE.Line;
  private traceGroup: THREE.Group;

  private placementGroup: THREE.Group;
  private placementRingMat: THREE.MeshBasicMaterial;
  private placementDotMat: THREE.MeshBasicMaterial;
  private placementBeamMat: THREE.MeshBasicMaterial;
  private placementRing: THREE.Mesh;
  private placementDot: THREE.Mesh;
  private placementBeam: THREE.Mesh;
  private raycaster = new THREE.Raycaster();
  private tablePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BALL_RADIUS);
  private cueDropAnim = {
    active: false,
    elapsed: 0,
    duration: 0.18,
    startZ: BALL_RADIUS + 0.085,
    pos: { x: BAULK_LINE_X - 0.14, y: -0.11 },
  };

  private cameraMode: CameraMode = 'aim';
  private spectatorMode: SpectatorCameraView = 'broadcast_side';
  private preOverheadMode: CameraMode = 'aim';
  private onlineMatch = false;
  private aimAidLevel: AimAidLevel = 'novice';
  private orbitYaw = Math.PI; // looking from baulk toward black initially
  private orbitPitch = 0.55;
  private orbitDistance = 2.6;

  private camDirector = new SnookerCameraDirector();
  private cameraSettings = loadCameraSettings();
  private surround: THREE.Object3D;
  private trim: THREE.Object3D;
  get cameraOptions(): Readonly<CameraSettings> {
    return this.cameraSettings;
  }

  configureCamera(settings: CameraSettings) {
    this.cameraSettings = settings;
    if (settings.hands) {
      this.hands.load();
      this.courtesy.load();
    } else this.courtesy.cancel();
    this.camDirector.configure(settings);
    this.venue.setDetail(settings.background);
    this.showStaff(this.staff);
    this.surround.visible = settings.background !== 'plain';
    this.trim.visible = settings.background === 'full';
  }
  private readonly preview = new Solver();
  private previewBoard = '';
  private previewGeneration = 0;
  private shadowPose = '';
  private quality = -1;
  pace: Pace = 'standard';
  private lastPreviewKey = '';
  private tmpAxis = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpPos: Vec3 = { x: 0, y: 0, z: 0 };
  private tmpOmega: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040508);
    this.scene.fog = new THREE.Fog(0x040508, 4.8, 12.5);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.04, 30);
    this.hands=new FirstPerson(this.scene,this.camera);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.90;
    container.appendChild(this.renderer.domElement);

    // Attach studio snooker arena IBL environment map for true metallic brass, lacquered wood & glossy resin balls!
    this.scene.environment = createSnookerEnvironment(this.renderer);

    this.setupLighting();
    const tableGroup = buildSnookerTableGroup();
    this.pile = new ClothPile(tableGroup.getObjectByName('playing_surface') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>);
    this.lightCanopy = tableGroup.getObjectByName('overhead_light_canopy') ?? null;
    this.scene.add(tableGroup);
    this.surround = tableGroup.getObjectByName('arena_surround')!;
    this.trim = tableGroup.getObjectByName('arena_trim')!;
    this.venue = new Venue(this.scene, this.cameraSettings.background);
    if (!this.cameraSettings.follow) this.spectatorMode = 'tv_baulk';

    for (const p of TABLE.pockets) {
      const hood = tableGroup.getObjectByName(`pocket_hood_${p.id}`);
      const net = tableGroup.getObjectByName('ring_net_' + p.id);
      this.pocketVisuals.set(p.id, {
        hood: hood ?? undefined,
        net: net instanceof THREE.Mesh ? net : undefined,
        baseHoodPos: hood ? hood.position.clone() : new THREE.Vector3(),
      });
    }

    const pixelRatio = this.renderer.getPixelRatio();
    const renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w * pixelRatio)),
      Math.max(1, Math.floor(h * pixelRatio)),
      { type: THREE.HalfFloatType, samples: 4 },
    );
    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.10, 0.30, 0.95);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.cueStick = this.buildCueStick();
    this.scene.add(this.cueStick);
    this.courtesy=new Courtesy(this.scene,this.camera,this.cueStick);
    this.configureCamera(this.cameraSettings);

    this.restMesh = this.buildBrassRest();
    this.restMesh.visible = false;
    this.scene.add(this.restMesh);

    this.aimGroup = new THREE.Group();
    this.aimMainLine = this.createLine(0xffffff, 0.72);
    this.objectLine = this.createLine(0x64f0b4, 0.75);
    this.tangentLine = this.createLine(0xffcf5c, 0.65);

    this.ghostBallMesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 32, 24),
      new THREE.MeshBasicMaterial({
        color: 0xeef6ff,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }),
    );

    this.aimGroup.add(this.aimMainLine, this.objectLine, this.tangentLine, this.ghostBallMesh);
    this.scene.add(this.aimGroup);

    this.traceGroup = new THREE.Group();
    this.scene.add(this.traceGroup);

    // D-zone 3D cue ball placement visuals (D-zone highlight, landing ring, vertical beam)
    this.placementGroup = new THREE.Group();
    this.placementGroup.visible = false;

    const dShape = new THREE.Shape();
    dShape.absarc(0, 0, D_RADIUS || 0.1, Math.PI * 0.5, Math.PI * 1.5, false);
    dShape.closePath();
    const dFill = new THREE.Mesh(
      new THREE.ShapeGeometry(dShape, 40),
      new THREE.MeshBasicMaterial({
        color: 0x38d9a9,
        transparent: true,
        opacity: 0.11,
        depthWrite: false,
      }),
    );
    dFill.rotation.x = -Math.PI / 2;
    dFill.position.copy(physXYToThree(BAULK_LINE_X, 0, 0.0014));

    const dBorderPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 36; i++) {
      const a = Math.PI * 0.5 + (Math.PI * i) / 36;
      dBorderPts.push(
        physXYToThree(
          BAULK_LINE_X + Math.cos(a) * D_RADIUS,
          Math.sin(a) * D_RADIUS,
          0.0017,
        ),
      );
    }
    const dBorder = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(dBorderPts),
      new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.68 }),
    );

    this.placementRingMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.placementRing = new THREE.Mesh(
      new THREE.RingGeometry(BALL_RADIUS * 0.88, BALL_RADIUS * 1.08, 48),
      this.placementRingMat,
    );
    this.placementRing.rotation.x = -Math.PI / 2;

    this.placementDotMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.placementDot = new THREE.Mesh(new THREE.CircleGeometry(0.0045, 20), this.placementDotMat);
    this.placementDot.rotation.x = -Math.PI / 2;

    this.placementBeamMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.placementBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0018, 0.0018, 1, 10),
      this.placementBeamMat,
    );

    if (!isEight) this.placementGroup.add(dFill, dBorder);
    this.placementGroup.add(
      this.placementRing,
      this.placementDot,
      this.placementBeam,
    );
    this.scene.add(this.placementGroup);
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xfff6ec, isEight ? 0x5883a9 : 0x588567, 0.48);
    this.scene.add(hemi);

    // Three warm overhead arena spotlights with soft shadows across the full 12ft table
    const lightXs = [-1.06, 0, 1.06];
    for (const lx of lightXs) {
      const spot = new THREE.SpotLight(0xfff8ed, 5.05, 7.8, Math.PI * 0.36, 0.66, 1.65);
      spot.position.set(lx, 1.70, 0);
      spot.target.position.set(lx, 0, 0);
      spot.castShadow = lx===0;
      spot.name='tableLight';
      const mapSize = lx === 0 ? 2048 : 1024;
      spot.shadow.mapSize.set(mapSize, mapSize);
      spot.shadow.camera.near = 0.7;
      spot.shadow.camera.far = 2.5;
      spot.shadow.radius = 2.4;
      spot.shadow.bias = -0.00025;
      this.scene.add(spot, spot.target);
    }

    // Restrained studio rim fill so shadow sides remain rich and sculptural
    const dir = new THREE.DirectionalLight(0xdbe8ff, 0.10);
    dir.position.set(-2.5, 2.2, 1.8);
    this.scene.add(dir);
  }

  /**
   * Builds a slender, hand-spliced championship English Ash snooker cue.
   * Note: CylinderGeometry(radiusTop, radiusBottom, h) has radiusTop at +Y.
   * Rotating by -PI/2 around Z places radiusTop (thin tip!) toward +X (cue ball) and tapers smoothly thicker toward -X (butt)!
   */
  private buildCueStick(): THREE.Group {
    const cue = new THREE.Group();

    // Procedural English Ash woodgrain + 4-point Ebony & Maple splice texture
    const cueTex = this.createSnookerCueTexture();

    // 1. Burnished leather tip + curved dome cap (9.5 mm diameter = 0.00475 m radius)
    const tipMat = new THREE.MeshStandardMaterial({ color: 0x493a34, roughness: 0.58 });
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.00455, 0.00475, 0.005, 18), tipMat);
    tip.rotation.z = -Math.PI / 2;
    tip.position.x = -0.0028;
    cue.add(tip);

    const tipDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.00455, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: 0x4381a6, roughness: 0.96 }),
    );
    tipDome.rotation.z = -Math.PI / 2;
    tipDome.scale.set(1, 0.45, 1);
    tipDome.position.x = -0.0004;
    cue.add(tipDome);

    // 2. Gleaming solid brass ferrule (8.5 mm long)
    const ferruleMat = new THREE.MeshPhysicalMaterial({
      color: isEight?0xf5edda:0xe4be5a,
      roughness: 0.18,
      metalness: isEight?.15:.94,
      clearcoat: 0.35,
    });
    const ferrule = new THREE.Mesh(
      new THREE.CylinderGeometry(0.00475, 0.00485, 0.0085, 18),
      ferruleMat,
    );
    ferrule.rotation.z = -Math.PI / 2;
    ferrule.position.x = -0.0098;
    cue.add(ferrule);

    // 3. Slender tapered English Ash shaft (1.02 m long: 9.7 mm -> 22.8 mm smoothly!)
    const shaftLen = 1.02;
    const shaftMat = new THREE.MeshPhysicalMaterial({
      map: cueTex.shaft,
      color:isEight?0xf4ead9:0xe4ceae,
      bumpMap:cueTex.shaft,bumpScale:.00018,
      roughness: 0.26,
      metalness: 0.02,
      clearcoat: 0.45,
      clearcoatRoughness: 0.22,
    });
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.00485, 0.0114, shaftLen, 20),
      shaftMat,
    );
    shaft.rotation.z = -Math.PI / 2;
    shaft.position.x = -0.014 - shaftLen * 0.5;
    shaft.castShadow = true;
    cue.add(shaft);

    // 4. Brass quick-release joint collar
    const joint = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01145, 0.01155, 0.012, 18),
      ferruleMat.clone(),
    );
    joint.rotation.z = -Math.PI / 2;
    joint.position.x = -0.014 - shaftLen - 0.006;
    cue.add(joint);

    // 5. Hand-spliced Ebony & Maple Veneer Butt (0.42 m long: 23.1 mm -> 29.2 mm)
    const buttLen = 0.42;
    const buttMat = new THREE.MeshPhysicalMaterial({
      map: cueTex.butt,
      roughness: 0.22,
      metalness: 0.04,
      clearcoat: 0.78,
      clearcoatRoughness: 0.14,
    });
    const butt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01155, 0.0146, buttLen, 20),
      buttMat,
    );
    butt.rotation.z = -Math.PI / 2;
    butt.position.x = -0.014 - shaftLen - 0.012 - buttLen * 0.5;
    butt.castShadow = true;
    cue.add(butt);

    // 6. Rubber butt bumper
    const bumper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0145, 0.0138, 0.012, 16),
      new THREE.MeshStandardMaterial({ color: 0x111216, roughness: 0.85 }),
    );
    bumper.rotation.z = -Math.PI / 2;
    bumper.position.x = -0.014 - shaftLen - 0.012 - buttLen - 0.006;
    cue.add(bumper);
    // Leave the chalked tip and its short ferrule opaque for contact feedback.
    this.cueSightline = new CueSightline(cue, [shaft, joint, butt, bumper], BALL_RADIUS);

    return cue;
  }

  private createSnookerCueTexture(): { shaft: THREE.CanvasTexture; butt: THREE.CanvasTexture } {
    // High-res English Ash shaft grain with natural chevron feather darts
    const sCanvas = document.createElement('canvas');
    sCanvas.width = 512;
    sCanvas.height = 1024;
    const sCtx = sCanvas.getContext('2d')!;
    const sGrad = sCtx.createLinearGradient(0, 0, 0, 1024);
    sGrad.addColorStop(0, '#edd8b0');
    sGrad.addColorStop(0.68, '#dfc08b');
    sGrad.addColorStop(1, '#c8a064');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 512, 1024);

    // Long pores follow the shaft, broken up by irregular V-shaped growth rings.
    for (let i = 0; i < 157; i++) {
      const x = (i * 107.1) % 512, y = (i * 61.2) % 1250 - 210;
      sCtx.strokeStyle = i % 4 ? 'rgba(110,64,26,0.16)' : 'rgba(255,244,207,0.18)';
      sCtx.lineWidth = 0.8 + i % 3;
      sCtx.beginPath();
      sCtx.moveTo(x, y);
      sCtx.quadraticCurveTo(x + 4 * Math.sin(i), y + 96, x + 7, y + 160 + 98 * Math.cos(i));
      sCtx.stroke();
    }
    for (let i = 0; i < 14; i++) {
      const y = 83 * i + 16 * Math.sin(i), x = 250 + 12 * Math.cos(i);
      sCtx.strokeStyle = 'rgba(104, 56, 21, 0.32)';
      sCtx.lineWidth = 3.2;
      sCtx.beginPath();
      sCtx.moveTo(0, y + 122);
      sCtx.bezierCurveTo(x - 44, y + 88, x - 60, y, x, y);
      sCtx.bezierCurveTo(x + 64, y, x + 47, y + 88, 512, y + 122);
      sCtx.stroke();
    }

    // Ebony butt with 4-point hand-spliced padauk, maple & sycamore veneer chevrons
    const bCanvas = document.createElement('canvas');
    bCanvas.width = 512;
    bCanvas.height = 1024;
    const bCtx = bCanvas.getContext('2d')!;
    bCtx.fillStyle = '#14100f';
    bCtx.fillRect(0, 0, 512, 1024);

    const spliceW = 128;
    for (let i = 0; i < 4; i++) {
      const cx = i * spliceW + spliceW * 0.5;
      // Outer padauk red veneer
      bCtx.fillStyle = '#8b241b';
      bCtx.beginPath();
      bCtx.moveTo(cx - 42, 0);
      bCtx.lineTo(cx, 390);
      bCtx.lineTo(cx + 42, 0);
      bCtx.closePath();
      bCtx.fill();

      // Middle ebony pinstripe
      bCtx.fillStyle = '#1b1513';
      bCtx.beginPath();
      bCtx.moveTo(cx - 33, 0);
      bCtx.lineTo(cx, 345);
      bCtx.lineTo(cx + 33, 0);
      bCtx.closePath();
      bCtx.fill();

      // Inner sycamore/maple cream veneer
      bCtx.fillStyle = '#ead4a8';
      bCtx.beginPath();
      bCtx.moveTo(cx - 25, 0);
      bCtx.lineTo(cx, 305);
      bCtx.lineTo(cx + 25, 0);
      bCtx.closePath();
      bCtx.fill();
    }

    // Engraved brass maker plaque near butt end
    bCtx.fillStyle = '#d9b04a';
    bCtx.fillRect(206, 780, 100, 96);
    bCtx.strokeStyle = '#5a4212';
    bCtx.lineWidth = 4;
    bCtx.strokeRect(212, 786, 88, 84);
    stamp(bCtx, 222, 794, 68, '#352511');
    bCtx.fillStyle = '#cba468';
    for (const y of [905, 932]) bCtx.fillRect(0, y, bCanvas.width, 4);
    bCtx.fillStyle = '#267467';
    bCtx.fillRect(0, 913, bCanvas.width, 15);

    const shaft = new THREE.CanvasTexture(sCanvas);
    shaft.colorSpace = THREE.SRGBColorSpace;
    shaft.anisotropy = 4;
    const butt = new THREE.CanvasTexture(bCanvas);
    butt.colorSpace = THREE.SRGBColorSpace;
    butt.anisotropy = 4;
    return { shaft, butt };
  }

  /** Authentic brass cross/spider snooker mechanical rest deployed when cue ball is out of reach */
  private buildBrassRest(): THREE.Group {
    const rest = new THREE.Group();
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9ae48,
      roughness: 0.22,
      metalness: 0.92,
    });
    const shaftMat = new THREE.MeshStandardMaterial({ color: 0x3b2316, roughness: 0.38 });

    // Cross X brass head sitting on the green baize
    const armGeo = new THREE.BoxGeometry(0.008, 0.068, 0.009);
    const armA = new THREE.Mesh(armGeo, brassMat);
    armA.rotation.x = Math.PI / 4;
    armA.position.y = 0.028;
    const armB = new THREE.Mesh(armGeo, brassMat);
    armB.rotation.x = -Math.PI / 4;
    armB.position.y = 0.028;
    rest.add(armA, armB);

    // Slender rest handle extending back along -X
    const handleLen = 1.15;
    const handle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.0075, handleLen, 12),
      shaftMat,
    );
    handle.rotation.z = Math.PI / 2;
    handle.position.set(-handleLen * 0.5 - 0.006, 0.024, 0);
    handle.castShadow = true;
    rest.add(handle);

    return rest;
  }

  private createLine(color: number, opacity: number): THREE.Line {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    return new THREE.Line(geo, mat);
  }

  private setPolylinePoints(line: THREE.Line, pts: THREE.Vector3[]): void {
    if (pts.length < 2) {
      line.visible = false;
      return;
    }
    line.visible = true;
    const geometry = line.geometry;
    let positions = geometry.getAttribute('position');
    if (positions.count < pts.length) {
      geometry.dispose();
      positions = new THREE.BufferAttribute(new Float32Array(3 * THREE.MathUtils.ceilPowerOfTwo(pts.length)), 3)
        .setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('position', positions);
    }
    pts.forEach((p, i) => positions.setXYZ(i, p.x, p.y, p.z));
    positions.needsUpdate = true;
    geometry.setDrawRange(0, pts.length);
    line.frustumCulled = false;
  }

  triggerPocketVisualForEvent(ev: PhysicsEvent, res: ShotSimulationResult): void {
    let preVel: Vec3 = { x: 0, y: 0, z: 0 };
    let preOmega: Vec3 = { x: 0, y: 0, z: 0 };
    for (let i = res.frames.length - 1; i >= 0; i--) {
      const f = res.frames[i];
      if (f.time >= ev.time) continue;
      const snap = f.balls.find((b) => b.id === ev.ballId && b.status === 'on_table');
      if (snap) {
        preVel = { ...snap.vel };
        preOmega = { ...snap.omega };
        break;
      }
    }
    if (Math.hypot(preVel.x, preVel.y) < 1e-4) {
      const initBall = res.initialBalls.find((b) => b.id === ev.ballId);
      if (initBall && Math.hypot(initBall.vel.x, initBall.vel.y) > 1e-4) {
        preVel = { ...initBall.vel };
        preOmega = { ...initBall.omega };
      }
    }
    if (!ev.pocketId) return;
    const pocket = TABLE.pockets.find((p) => p.id === ev.pocketId);
    if (!pocket) return;
    this.pocketAnimator.startDrop(ev.ballId, pocket, ev.position, preVel, preOmega);
  }

  private setPointerRay(clientX: number, clientY: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    return true;
  }

  pickBall(clientX: number, clientY: number): string | null {
    if (!this.setPointerRay(clientX, clientY)) return null;
    const meshes = [...this.ballMeshes.values()].filter(mesh => mesh.visible);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    return hit?.object.userData.ballId ?? null;
  }

  // Use the displayed position, including when scrubbing a replay.
  visibleBallXY(id: string): Vec2 | null {
    const mesh = this.ballMeshes.get(id);
    if (!mesh?.visible || mesh.position.y < 0) return null;
    return { x: mesh.position.x, y: -mesh.position.z };
  }

  screenToTableXY(clientX: number, clientY: number): Vec2 | null {
    if (!this.setPointerRay(clientX, clientY)) return null;
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.tablePlane, hit)) return null;
    return { x: hit.x, y: -hit.z };
  }

  updateCueBallPlacementVisual(
    active: boolean,
    pos: Vec2,
    valid: boolean,
    timeSec: number,
  ): void {
    this.placementGroup.visible = active;
    if (!active) return;

    this.cueDropAnim.active = false;

    const tint = valid ? 0x4ade80 : 0xf87171;
    this.placementRingMat.color.setHex(tint);
    this.placementDotMat.color.setHex(tint);
    this.placementBeamMat.color.setHex(tint);

    const hoverHeight = (isEight ? 0.022 : 0.085) + 0.007 * Math.sin(timeSec * 4.5);
    const hoverPos: Vec3 = { x: pos.x, y: pos.y, z: BALL_RADIUS + hoverHeight };

    const cueMesh = this.ballMeshes.get('cue');
    const cueShadow = this.ballShadows.get('cue');
    if (cueMesh) {
      cueMesh.visible = true;
      cueMesh.scale.setScalar(1);
      if (cueMesh.material instanceof THREE.Material) {
        cueMesh.material.opacity = 1;
        cueMesh.material.transparent = false;
      }
      physToThree(hoverPos, cueMesh.position);
    }
    if (cueShadow) {
      cueShadow.visible = true;
      this.updateShadowForHeight(cueShadow, hoverPos);
    }

    this.placementRing.position.copy(physXYToThree(pos.x, pos.y, 0.0018));
    this.placementDot.position.copy(physXYToThree(pos.x, pos.y, 0.002));

    const bottomOfBall = Math.max(0.004, hoverPos.z - BALL_RADIUS);
    const beamLen = Math.max(0.004, bottomOfBall - 0.002);
    this.placementBeam.scale.set(1, beamLen, 1);
    this.placementBeam.position.copy(physXYToThree(pos.x, pos.y, 0.002 + beamLen * 0.5));
  }

  triggerCueBallDrop(pos: Vec2, startZ = BALL_RADIUS + (isEight ? 0.022 : 0.085)): void {
    this.placementGroup.visible = false;
    this.cueDropAnim = {
      active: true,
      elapsed: 0,
      duration: 0.18,
      startZ,
      pos: { x: pos.x, y: pos.y },
    };
  }

  updateAnimations(dt: number, callbacks?: PocketDropCallbacks): void {
    this.pocketAnimator.update(
      dt,
      this.ballMeshes,
      this.ballShadows,
      callbacks,
      this.pocketVisuals,
    );

    if (this.cueDropAnim.active) {
      this.cueDropAnim.elapsed += Math.min(0.05, dt);
      const t = Math.min(1, this.cueDropAnim.elapsed / this.cueDropAnim.duration);
      let z: number;
      if (t < 0.75) {
        const u = t / 0.75;
        z = this.cueDropAnim.startZ + (BALL_RADIUS - this.cueDropAnim.startZ) * (u * u);
      } else {
        const u = (t - 0.75) / 0.25;
        z = BALL_RADIUS + Math.sin(u * Math.PI) * 0.0022;
      }
      const animPos: Vec3 = { x: this.cueDropAnim.pos.x, y: this.cueDropAnim.pos.y, z };
      const cueMesh = this.ballMeshes.get('cue');
      const cueShadow = this.ballShadows.get('cue');
      if (cueMesh) {
        cueMesh.visible = true;
        physToThree(animPos, cueMesh.position);
      }
      if (cueShadow) {
        cueShadow.visible = true;
        this.updateShadowForHeight(cueShadow, animPos);
      }
      if (t >= 1) {
        this.cueDropAnim.active = false;
      }
    }
  }

  hasActivePocketAnimations(): boolean {
    return this.pocketAnimator.hasActiveDrops();
  }

  clearPocketAnimations(): void {
    this.official?.reset();
    this.pile.reset(true);
    this.pocketAnimator.clear(this.ballMeshes, this.ballShadows);
  }

  private readonly resin=new Resin();
  private readonly ballMaps = createBallSurfaceTextures();
  private readonly shadowMap = createBallContactShadowTexture();

  syncBallsInitial(balls: readonly BallState[]): void {
    this.official?.reset();
    this.renderer.shadowMap.needsUpdate = true;
    this.clearPocketAnimations();

    // Clear existing ball meshes & contact shadows
    for (const mesh of this.ballMeshes.values()) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      if (mesh.material instanceof THREE.Material) mesh.material.dispose();
    }
    for (const sh of this.ballShadows.values()) {
      this.scene.remove(sh);
      sh.geometry.dispose();
      if (sh.material instanceof THREE.Material) sh.material.dispose();
    }
    this.resin.clear();
    this.ballMeshes.clear();
    this.ballShadows.clear();

    const sphereGeo = new THREE.SphereGeometry(BALL_RADIUS, 48, 36);
    const shadowGeo = new THREE.PlaneGeometry(BALL_RADIUS * 2.94, BALL_RADIUS * 2.94);
    const shadowTex = this.shadowMap;
    const { cueMap, colorMaps, roughnessMap } = this.ballMaps;

    balls.forEach((b, idx) => {
      const mat = new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        map: b.color === 'cue' ? cueMap : isEight ? numberTexture(numberOf(b)) : colorMaps[b.color],
        roughnessMap: b.color === 'cue' && !isEight ? null : roughnessMap,
        ior: 1.54,
        roughness: b.color === 'cue' && !isEight ? 0.21 : 0.235,
        metalness: 0.0,
        clearcoat: 0.52,
        clearcoatRoughness: 0.14,
        reflectivity: 0.38,
        envMapIntensity: 0.58,
        sheen: 0.03,
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = b.status === 'on_table';
      if (b.color !== 'cue') {
        mesh.quaternion.setFromEuler(
          isEight ? new THREE.Euler(-0.74, -Math.PI / 2, 0, 'YXZ') : new THREE.Euler((idx * 1.7) % 6.28, (idx * 2.3) % 6.28, (idx * 0.9) % 6.28),
        );
      }
      physToThree(b.pos, mesh.position);
      this.scene.add(mesh);
      mesh.userData.ballId = b.id;
      this.ballMeshes.set(b.id, mesh);
      this.resin.add(mesh);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.94,
      });
      const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.position.set(mesh.position.x, 0.0008, mesh.position.z);
      shadowMesh.visible = b.status === 'on_table';
      this.scene.add(shadowMesh);
      this.ballShadows.set(b.id, shadowMesh);
    });
    this.pocketAnimator.restore(balls, this.ballMeshes, this.pocketVisuals);
  }

  private updateShadowForHeight(shadow: THREE.Mesh, pos: Vec3): void {
    this.renderer.shadowMap.needsUpdate = true;
    const lift = Math.max(0, pos.z - BALL_RADIUS);
    shadow.position.set(pos.x, 0.0008, -pos.y);
    shadow.scale.setScalar(1 + Math.min(0.6, lift * 8));
    if (shadow.material instanceof THREE.MeshBasicMaterial) {
      shadow.material.opacity = Math.max(0.24, 0.94 - lift * 6);
    }
  }

  applyFrame(frame: SimulationFrame, dt: number): void {
    this.applyInterpolatedFrames(frame, frame, 0, dt);
  }

  /**
   * Sub-frame interpolated playback with exact simulation-time quaternion integration:
   * prevents 120Hz discrete frame jitter and keeps ball surface rotation locked 1:1
   * with cloth travel across any monitor refresh rate (60/120/144/165Hz).
   */
  applyInterpolatedFrames(
    f0: SimulationFrame,
    f1: SimulationFrame,
    alpha: number,
    simDt: number,
  ): void {
    const t = Math.max(0, Math.min(1, alpha));
    for (let i = 0; i < f0.balls.length; i++) {
      const snap0 = f0.balls[i];
      if (this.pocketAnimator.isAnimating(snap0.id)) continue;

      const mesh = this.ballMeshes.get(snap0.id);
      const shadow = this.ballShadows.get(snap0.id);
      if (!mesh) continue;

      const snap1 =
        f1.balls[i]?.id === snap0.id
          ? f1.balls[i]
          : f1.balls.find((b) => b.id === snap0.id) ?? snap0;

      const visible = snap0.status === 'on_table' && !(t > 0.5 && snap1.status !== 'on_table');
      mesh.visible = visible;
      if (shadow) shadow.visible = visible;
      if (!visible) continue;

      if (t > 0 && snap1.status === 'on_table') {
        this.tmpPos.x = snap0.pos.x + (snap1.pos.x - snap0.pos.x) * t;
        this.tmpPos.y = snap0.pos.y + (snap1.pos.y - snap0.pos.y) * t;
        this.tmpPos.z = snap0.pos.z + (snap1.pos.z - snap0.pos.z) * t;
        this.tmpOmega.x = snap0.omega.x + (snap1.omega.x - snap0.omega.x) * t;
        this.tmpOmega.y = snap0.omega.y + (snap1.omega.y - snap0.omega.y) * t;
        this.tmpOmega.z = snap0.omega.z + (snap1.omega.z - snap0.omega.z) * t;
      } else {
        this.tmpPos.x = snap0.pos.x;
        this.tmpPos.y = snap0.pos.y;
        this.tmpPos.z = snap0.pos.z;
        this.tmpOmega.x = snap0.omega.x;
        this.tmpOmega.y = snap0.omega.y;
        this.tmpOmega.z = snap0.omega.z;
      }

      physToThree(this.tmpPos, mesh.position);
      if (this.quality >= 1 && simDt > 0) this.pile.contact(snap0.id, this.tmpPos);
      if (shadow) {
        this.updateShadowForHeight(shadow, this.tmpPos);
      }

      if (simDt > 0) {
        physOmegaToThree(this.tmpOmega, this.tmpAxis);
        const spinSpeed = this.tmpAxis.length();
        if (spinSpeed > 1e-4) {
          this.tmpAxis.divideScalar(spinSpeed);
          this.tmpQuat.setFromAxisAngle(this.tmpAxis, spinSpeed * simDt);
          mesh.quaternion.premultiply(this.tmpQuat);
        }
      }
    }
  }

  applyBallStates(balls: readonly BallState[]): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.pile.reset();
    this.pocketAnimator.restore(balls, this.ballMeshes, this.pocketVisuals);
    for (const b of balls) {
      if (this.pocketAnimator.isAnimating(b.id)) {
        const shadow = this.ballShadows.get(b.id);
        if (shadow) shadow.visible = false;
        continue;
      }
      if (b.id === 'cue' && this.cueDropAnim.active) continue;
      const mesh = this.ballMeshes.get(b.id);
      const shadow = this.ballShadows.get(b.id);
      if (!mesh) continue;
      mesh.visible = b.status === 'on_table';
      if (mesh.visible) {
        mesh.scale.setScalar(1);
        if (mesh.material instanceof THREE.Material) {
          mesh.material.opacity = 1;
          mesh.material.transparent = false;
        }
        physToThree(b.pos, mesh.position);
      }
      if (shadow) {
        shadow.visible = mesh.visible;
        if (shadow.visible) {
          this.updateShadowForHeight(shadow, b.pos);
        }
      }
    }
  }

  updateCueAndAim(balls: readonly BallState[], aim: AimVisualState): void {
    const cueBall = balls.find((b) => b.id === 'cue' && b.status === 'on_table');
    if (!cueBall || !aim.visible) {
      this.cueStick.visible = false;
      this.restMesh.visible = false;
      this.aimGroup.visible = false;
      return;
    }

    this.cueStick.visible = true;

    const ux = Math.cos(aim.aimAngle);
    const uy = Math.sin(aim.aimAngle);
    const rx = uy;
    const ry = -ux;

    // Keep cue sightline clean without floating rest-head artifacts
    this.restMesh.visible = false;

    // Position tip right at cue ball back surface + tipOffset + pullback
    const cDepth = Math.sqrt(
      Math.max(0, BALL_RADIUS * BALL_RADIUS - aim.tipOffsetX ** 2 - aim.tipOffsetY ** 2),
    );
    const cosE = Math.cos(aim.elevation), sinE = Math.sin(aim.elevation);
    const back = cosE * cDepth - sinE * aim.tipOffsetY;
    const side = aim.tipOffsetX + aim.cueLateralOffset;
    const contact = {
      x: cueBall.pos.x - ux * back + rx * side,
      y: cueBall.pos.y - uy * back + ry * side,
      z: cueBall.pos.z + cosE * aim.tipOffsetY + sinE * cDepth,
    };
    const pitch = shaftPitch(TABLE, contact, ux, uy, aim.elevation);
    if (this.cameraSettings.hands){
      this.hands.place(balls,contact,aim.aimAngle,pitch);
      const distance=backRail(contact.x,-contact.y,aim.aimAngle);
      if(this.cameraSettings.immersive&&distance>1.40&&pitch<.19){
        const d=.30;
        const x=contact.x-d*ux, z=-contact.y+d*uy;
        const clear=balls.every(b=>b.status!=='on_table'||Math.hypot(b.pos.x-x,b.pos.y+z)>.086);
        if(clear){
          this.restMesh.visible=true;
          this.restMesh.position.set(x,0,z);
          this.restMesh.scale.y=(contact.z+d*Math.tan(pitch)-.007)/.028;
          this.restMesh.rotation.y=aim.aimAngle-.13;
        }
      }
    }
    const dirThree = new THREE.Vector3(ux * Math.cos(pitch), -Math.sin(pitch), -uy * Math.cos(pitch));
    physToThree(contact, this.cueStick.position);
    this.cueStick.position.addScaledVector(dirThree, -(0.008 + aim.cuePullback));
    const xAxis = new THREE.Vector3(1, 0, 0);
    this.cueStick.quaternion.setFromUnitVectors(xAxis, dirThree);

    // Update aiming aids (real physics-driven spin-aware preview!)
    if (this.getAimAidLevel() === 'pro') {
      this.aimGroup.visible = false;
      return;
    }

    this.aimGroup.visible = true;

    if (this.getAimAidLevel() === 'amateur') {
      const cueStart = physXYToThree(cueBall.pos.x, cueBall.pos.y, BALL_RADIUS);
      const shortEnd = physXYToThree(
        cueBall.pos.x + ux * 0.62,
        cueBall.pos.y + uy * 0.62,
        BALL_RADIUS,
      );
      this.setPolylinePoints(this.aimMainLine, [cueStart, shortEnd]);
      this.ghostBallMesh.visible = false;
      this.objectLine.visible = false;
      this.tangentLine.visible = false;
      return;
    }

    // Board changes invalidate in-flight previews. During a continuous turn
    // keep displaying the latest completed path while the next one is solved.
    const speed = aim.previewCueSpeed ?? 1.55;
    const board = this.pace + balls.filter(b => b.status === 'on_table')
      .map(b => [b.id, b.pos.x, b.pos.y].join(',')).join('|');
    if (board !== this.previewBoard) {
      this.previewBoard = board;
      this.previewGeneration++;
      this.lastPreviewKey = '';
      this.aimMainLine.visible = this.objectLine.visible = this.tangentLine.visible = this.ghostBallMesh.visible = false;
    }
    const key = [aim.aimAngle, aim.elevation, aim.tipOffsetX, aim.tipOffsetY, speed,
      aim.chalkLevel, aim.lateralErrorRad].join(',');
    if (key === this.lastPreviewKey) return;
    this.lastPreviewKey = key;
    const generation = this.previewGeneration;
    this.preview.submit('aim', {
      eight: isEight, pace: this.pace, balls,
      shot: { aimAngle: aim.aimAngle, elevation: aim.elevation, tipOffsetX: aim.tipOffsetX,
        tipOffsetY: aim.tipOffsetY, cueSpeed: speed, cueMass: DEFAULT_CUE_MASS,
        chalkLevel: aim.chalkLevel, lateralErrorRad: aim.lateralErrorRad },
    }, path => {
      if (generation !== this.previewGeneration || this.getAimAidLevel() !== 'novice') return;
      const convert = (p: Vec3) => physXYToThree(p.x, p.y, p.z);
      this.setPolylinePoints(this.aimMainLine, path.incoming.map(convert));
      this.setPolylinePoints(this.objectLine, path.object.map(convert));
      this.setPolylinePoints(this.tangentLine, path.outgoing.map(convert));
      const ghost = path.incoming.at(-1);
      this.ghostBallMesh.visible = !!ghost && !!path.event && path.event.type !== 'ball_pocket';
      if (ghost) this.ghostBallMesh.position.copy(convert(ghost));
    });
  }

  private raycastFirstBallOrCushion(
    cue: BallState,
    balls: readonly BallState[],
    ux: number,
    uy: number,
  ): { distance: number; ghostX: number; ghostY: number; hitBall: BallState | null } {
    const R2 = 2 * BALL_RADIUS;
    let bestDist = 4.2;
    let hitBall: BallState | null = null;

    for (const b of balls) {
      if (b.id === 'cue' || b.status !== 'on_table') continue;
      const ocx = b.pos.x - cue.pos.x;
      const ocy = b.pos.y - cue.pos.y;
      const proj = ocx * ux + ocy * uy;
      if (proj <= 0) continue;
      const perpSq = ocx * ocx + ocy * ocy - proj * proj;
      if (perpSq >= R2 * R2) continue;
      const tHit = proj - Math.sqrt(R2 * R2 - perpSq);
      if (tHit > 0 && tHit < bestDist) {
        bestDist = tHit;
        hitBall = b;
      }
    }

    return {
      distance: bestDist,
      ghostX: cue.pos.x + ux * bestDist,
      ghostY: cue.pos.y + uy * bestDist,
      hitBall,
    };
  }

  renderShotTrace(result: ShotSimulationResult | null): void {
    while (this.traceGroup.children.length > 0) {
      const child = this.traceGroup.children[0] as THREE.Line;
      this.traceGroup.remove(child);
      child.geometry.dispose();
    }
    if (this.onlineMatch || !result || result.frames.length < 2) return;

    // Draw cue ball path segmented by sliding (amber) vs rolling (cyan)
    const slidePts: THREE.Vector3[] = [];
    const rollPts: THREE.Vector3[] = [];
    const firstObjId = result.telemetry.firstHitBallId;
    const objPts: THREE.Vector3[] = [];

    for (const f of result.frames) {
      const cb = f.balls.find((b) => b.id === 'cue');
      if (cb && cb.status === 'on_table') {
        const pt = physXYToThree(cb.pos.x, cb.pos.y, 0.004);
        if (cb.motionState === 'sliding') {
          slidePts.push(pt);
        } else {
          if (rollPts.length === 0 && slidePts.length > 0) {
            rollPts.push(slidePts[slidePts.length - 1].clone());
          }
          rollPts.push(pt);
        }
      }
      if (firstObjId) {
        const ob = f.balls.find((b) => b.id === firstObjId);
        if (ob && ob.status === 'on_table') {
          objPts.push(physXYToThree(ob.pos.x, ob.pos.y, 0.004));
        }
      }
    }

    if (slidePts.length >= 2) {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(slidePts),
        new THREE.LineBasicMaterial({ color: 0xffa630, transparent: true, opacity: 0.85 }),
      );
      this.traceGroup.add(line);
    }
    if (rollPts.length >= 2) {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(rollPts),
        new THREE.LineBasicMaterial({ color: 0x38d9f5, transparent: true, opacity: 0.85 }),
      );
      this.traceGroup.add(line);
    }
    if (objPts.length >= 2) {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(objPts),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }),
      );
      this.traceGroup.add(line);
    }
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
  }

  getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  toggleOverheadQuick(): CameraMode {
    if (this.cameraMode === 'overhead') {
      this.cameraMode = this.preOverheadMode === 'overhead' ? 'aim' : this.preOverheadMode;
    } else {
      this.preOverheadMode = this.cameraMode;
      this.cameraMode = 'overhead';
    }
    return this.cameraMode;
  }

  cycleSpectatorMode(): SpectatorCameraView {
    this.spectatorMode =
      this.spectatorMode === 'broadcast_side' ? 'tv_baulk' : 'broadcast_side';
    return this.spectatorMode;
  }

  getSpectatorMode(): SpectatorCameraView {
    return this.spectatorMode;
  }

  playIntroFlyover(): void {
    this.camDirector.playIntroFlyover();
  }

  isIntroPlaying(): boolean {
    return this.camDirector.isIntroPlaying();
  }

  skipIntroFlyover(): void {
    this.camDirector.skipIntroFlyover();
  }

  triggerCameraTransition(durationSec = 0.65): void {
    this.camDirector.beginTransition(durationSec);
  }

  setOnlineMatch(online: boolean): void {
    this.onlineMatch = online;
    this.previewGeneration++;
    this.previewBoard = '';
    this.aimGroup.visible = false;
    this.lastPreviewKey = '';
    this.renderShotTrace(null);
  }

  setAimAidLevel(level: AimAidLevel): void {
    if (this.onlineMatch) return;
    this.aimAidLevel = level;
    this.previewGeneration++;
    this.previewBoard = '';
  }

  getAimAidLevel(): AimAidLevel {
    return this.onlineMatch ? 'pro' : this.aimAidLevel;
  }

  adjustOrbit(dYaw: number, dPitch: number, dZoom = 0): void {
    this.orbitYaw += dYaw;
    this.orbitPitch = Math.max(0.14, Math.min(1.45, this.orbitPitch + dPitch));
    this.orbitDistance = Math.max(1.1, Math.min(5.2, this.orbitDistance + dZoom));
  }

  updateCamera(
    balls: readonly BallState[],
    aimAngle: number,
    aimPitch: number,
    aimDistance: number,
    isSimulating: boolean,
    isOpponentTurn: boolean,
    isSelectingTip: boolean,
    firstHitBallId: string | null,
    dt: number,
    isPlacingCueBall = false,
    fullTable = false,
    stroking = false,
  ): void {
    this.reviewing=false;
    const cue = balls.find((b) => b.id === 'cue' && b.status === 'on_table');
    let inspectFocus: Vec3 | null = null;
    if (this.cameraMode === 'object_inspect' && cue) {
      const hit = this.raycastFirstBallOrCushion(cue, balls, Math.cos(aimAngle), Math.sin(aimAngle));
      inspectFocus = hit.hitBall
        ? hit.hitBall.pos
        : { x: hit.ghostX, y: hit.ghostY, z: BALL_RADIUS };
    }

    this.camDirector.update(
      this.camera,
      {
        balls,
        aimAngle,
        aimPitch,
        aimDistance,
        orbitYaw: this.orbitYaw,
        orbitPitch: this.orbitPitch,
        orbitDistance: this.orbitDistance,
        isSimulating,
        isOpponentTurn,
        isSelectingTip,
        isPlacingCueBall,
        playerView: fullTable?'overhead':this.cameraMode,
        spectatorView: this.spectatorMode,
        firstHitBallId,
        inspectFocus,
      },
      dt,
    );

    if(this.restMesh.visible && (isPlacingCueBall||this.cameraMode!=='aim'||fullTable||this.isIntroPlaying()||this.hands.rubbing))this.restMesh.visible=false;
    const visiting=isOpponentTurn&&this.cameraSettings.background==='full'&&
      !isPlacingCueBall&&!fullTable&&!this.isIntroPlaying()&&!this.restMesh.visible&&this.cameraSettings.hands;
    if(visiting&&!this.visitor)this.visitor=new Striker(this.scene);
    this.visitor?.frame(visiting,this.camera,this.cueStick,isSimulating,this.hands.support,aimAngle,dt);
    const cancelGesture=stroking || isSelectingTip || this.cameraMode!=='aim' || fullTable ||
      this.hands.rubbing || this.isIntroPlaying() || !this.cameraSettings.hands;
    if(this.courtesy.update(dt,cancelGesture) && !isOpponentTurn){
      this.hands.hide();
      this.cueStick.visible=this.restMesh.visible=this.aimGroup.visible=false;
    } else {
      this.hands.update(this.cueStick,!this.restMesh.visible&&this.cameraSettings.hands && this.cameraMode==='aim' &&
        !isOpponentTurn && !isPlacingCueBall && !fullTable && !this.isIntroPlaying(),
        isSimulating,dt,isSelectingTip,this.camDirector.deliveryTime,this.cameraSettings.immersive,stroking);
      if(this.hands.chalking)this.aimGroup.visible=false;
    }
    if (this.cueStick.visible && cue) {
      const aiming = !isOpponentTurn && this.cameraMode === 'aim' && !fullTable;
      const blocked = aiming && this.cueSightline.blocked(this.camera, cue.pos, balls, aimAngle);
      if(this.cameraSettings.hands)this.hands.occlusion(blocked);
      const target = blocked ? 0.1 : 1;
      const opacity = !aiming || Math.abs(this.shaftOpacity - target) < 0.005
        ? target
        : THREE.MathUtils.damp(this.shaftOpacity, target, 42, dt);
      this.shaftOpacity = opacity;
      for (const { material } of this.cueSightline.sections) {
        if (material.transparent !== (opacity < 1)) {
          material.transparent = opacity < 1;
          material.depthWrite = !material.transparent;
          material.needsUpdate = true;
        }
        material.opacity = opacity;
      }
    } else this.shaftOpacity = 1;
    if (this.lightCanopy) {
      this.lightCanopy.visible = this.cameraSettings.background === 'full' && this.cameraMode !== 'overhead' && this.camera.position.y < 1.55;
    }
  }

  setQuality(level: number) {
    if (level === this.quality) return;
    this.quality = level;
    const ratio = Math.min(window.devicePixelRatio, [1, 1.25, 1.65, 2][level]);
    const samples = [0, 0, 2, 4][level];
    for (const target of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (target.samples !== samples) {
        target.samples = samples;
        target.dispose();
      }
    }
    this.renderer.setPixelRatio(ratio);
    this.composer.setPixelRatio(ratio);
    this.bloomPass.enabled = level >= 3;
    for(const lamp of this.scene.children){
      if(lamp instanceof THREE.SpotLight&&lamp.name==='tableLight')
        lamp.castShadow=lamp.position.x===0||level===3;
    }
    this.renderer.shadowMap.enabled = level > 0;
    this.renderer.shadowMap.needsUpdate = true;
  }

  resize(width: number, height: number): void {
    const safeH = Math.max(1, height);
    this.camera.aspect = width / safeH;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, safeH);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(width, safeH);
    this.bloomPass.resolution.set(width, safeH);
  }

  hideEquipment(){
    this.reviewing=true;
    this.courtesy.cancel();
    this.visitor?.hide();
    this.hands.hide();
    this.cueStick.visible=this.restMesh.visible=this.aimGroup.visible=this.placementGroup.visible=false;
    if(this.lightCanopy)this.lightCanopy.visible=false;
  }

  render(): void {
    this.venue.tick(performance.now()/1000);
    this.official?.frame(this.camera,this.staff && this.venue.staffed && !this.reviewing);
    this.pile.update(performance.now());
    // Lighting is fixed in world space. Camera-only changes reuse the shadow atlas.
    const pose = this.cueStick.visible
      ? [...this.cueStick.position.toArray(), ...this.cueStick.quaternion.toArray()].join('/')
      : 'hidden';
    if (pose !== this.shadowPose || this.hasActivePocketAnimations()) {
      this.shadowPose = pose;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.resin.update();
    this.composer.render();
  }
}
