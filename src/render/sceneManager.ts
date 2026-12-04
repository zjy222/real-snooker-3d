import * as THREE from 'three';
import {
  BALL_HEX_COLORS,
  BALL_RADIUS,
  DEFAULT_CUE_MASS,
} from '../core/constants';
import type {
  BallState,
  IPhysicsEngine,
  ShotSimulationResult,
  SimulationFrame,
  Vec3,
} from '../core/types';
import { AdvancedPhysicsEngine } from '../physics';
import {
  SnookerCameraDirector,
  type PlayerCameraView,
  type SpectatorCameraView,
} from './cameraDirector';
import { physOmegaToThree, physToThree, physXYToThree } from './coord';
import {
  buildSnookerTableGroup,
  createBallContactShadowTexture,
  createProCupCueBallTexture,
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
  visible: boolean;
}

export class SnookerSceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;

  private ballMeshes = new Map<string, THREE.Mesh>();
  private ballShadows = new Map<string, THREE.Mesh>();
  private cueStick: THREE.Group;
  private restMesh: THREE.Group;
  private aimGroup: THREE.Group;
  private aimMainLine: THREE.Line;
  private ghostBallMesh: THREE.Mesh;
  private objectLine: THREE.Line;
  private tangentLine: THREE.Line;
  private traceGroup: THREE.Group;

  private cameraMode: CameraMode = 'aim';
  private spectatorMode: SpectatorCameraView = 'broadcast_side';
  private preOverheadMode: CameraMode = 'aim';
  private aimAidLevel: AimAidLevel = 'novice';
  private orbitYaw = Math.PI; // looking from baulk toward black initially
  private orbitPitch = 0.55;
  private orbitDistance = 2.6;

  private camDirector = new SnookerCameraDirector();
  private previewEngine: IPhysicsEngine = new AdvancedPhysicsEngine({
    maxSimTime: 1.55,
    recordInterval: 1 / 90,
  });
  private lastPreviewKey = '';
  private lastPreviewMs = 0;
  private tmpAxis = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();

  constructor(container: HTMLElement) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0e14);
    this.scene.fog = new THREE.Fog(0x0b0e14, 7.5, 16);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.04, 30);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    container.appendChild(this.renderer.domElement);

    // Attach studio snooker arena IBL environment map for true metallic brass, lacquered wood & glossy resin balls!
    this.scene.environment = createSnookerEnvironment(this.renderer);

    this.setupLighting();
    this.scene.add(buildSnookerTableGroup());

    this.cueStick = this.buildCueStick();
    this.scene.add(this.cueStick);

    this.restMesh = this.buildBrassRest();
    this.restMesh.visible = false;
    this.scene.add(this.restMesh);

    this.aimGroup = new THREE.Group();
    this.aimMainLine = this.createLine(0xffffff, 0.72);
    this.objectLine = this.createLine(0x64f0b4, 0.75);
    this.tangentLine = this.createLine(0xffcf5c, 0.65);

    this.ghostBallMesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 24, 16),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        wireframe: true,
        transparent: true,
        opacity: 0.35,
      }),
    );

    this.aimGroup.add(this.aimMainLine, this.objectLine, this.tangentLine, this.ghostBallMesh);
    this.scene.add(this.aimGroup);

    this.traceGroup = new THREE.Group();
    this.scene.add(this.traceGroup);
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xf6f8ff, 0x16241d, 0.55);
    this.scene.add(hemi);

    // Three overhead tournament spotlights along the table axis
    const lightXs = [-1.05, 0, 1.05];
    for (const lx of lightXs) {
      const spot = new THREE.SpotLight(0xfff9ee, 6.2, 8.5, Math.PI * 0.44, 0.55, 1.5);
      spot.position.set(lx, 1.7, 0);
      spot.target.position.set(lx, 0, 0);
      if (lx === 0) {
        spot.castShadow = true;
        spot.shadow.mapSize.set(2048, 2048);
        spot.shadow.bias = -0.0004;
      }
      this.scene.add(spot, spot.target);
    }

    // Subtle rim fill light for polished ball highlights
    const dir = new THREE.DirectionalLight(0xdbe8ff, 0.45);
    dir.position.set(-2.5, 2.2, 1.8);
    this.scene.add(dir);
  }

  /**
   * Builds a slender, hand-spliced championship English Ash snooker cue (John Parris / Riley style).
   * Note: CylinderGeometry(radiusTop, radiusBottom, h) has radiusTop at +Y.
   * Rotating by -PI/2 around Z places radiusTop (thin tip!) toward +X (cue ball) and tapers smoothly thicker toward -X (butt)!
   */
  private buildCueStick(): THREE.Group {
    const cue = new THREE.Group();

    // Procedural English Ash woodgrain + 4-point Ebony & Maple splice texture
    const cueTex = this.createSnookerCueTexture();

    // 1. Layered blue-chalked Elk Master leather tip (9.5 mm diameter = 0.00475 m radius)
    const tipMat = new THREE.MeshStandardMaterial({ color: 0x266c9c, roughness: 0.92 });
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.0046, 0.00475, 0.0055, 16), tipMat);
    tip.rotation.z = -Math.PI / 2;
    tip.position.x = -0.0028;
    cue.add(tip);

    // 2. Gleaming solid brass ferrule (8 mm long)
    const ferruleMat = new THREE.MeshStandardMaterial({
      color: 0xdcb44c,
      roughness: 0.2,
      metalness: 0.92,
    });
    const ferrule = new THREE.Mesh(
      new THREE.CylinderGeometry(0.00475, 0.00485, 0.0085, 16),
      ferruleMat,
    );
    ferrule.rotation.z = -Math.PI / 2;
    ferrule.position.x = -0.0098;
    cue.add(ferrule);

    // 3. Slender tapered English Ash shaft (1.02 m long: 9.7 mm -> 22.8 mm smoothly!)
    const shaftLen = 1.02;
    const shaftMat = new THREE.MeshPhysicalMaterial({
      map: cueTex.shaft,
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
      ferruleMat,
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

    return cue;
  }

  private createSnookerCueTexture(): { shaft: THREE.CanvasTexture; butt: THREE.CanvasTexture } {
    // Ash shaft grain with subtle natural chevron lines
    const sCanvas = document.createElement('canvas');
    sCanvas.width = 256;
    sCanvas.height = 512;
    const sCtx = sCanvas.getContext('2d')!;
    const sGrad = sCtx.createLinearGradient(0, 0, 0, 512);
    sGrad.addColorStop(0, '#ebd5ac');
    sGrad.addColorStop(0.7, '#dfc08d');
    sGrad.addColorStop(1, '#c9a36b');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 256, 512);

    sCtx.strokeStyle = 'rgba(120, 78, 36, 0.16)';
    sCtx.lineWidth = 1.4;
    for (let i = 0; i < 42; i++) {
      const y = i * 14;
      sCtx.beginPath();
      sCtx.moveTo(0, y + 18);
      sCtx.quadraticCurveTo(128, y - 16, 256, y + 18);
      sCtx.stroke();
    }

    // Ebony butt with 4-point hand-spliced ash + red/maple veneer chevrons
    const bCanvas = document.createElement('canvas');
    bCanvas.width = 256;
    bCanvas.height = 512;
    const bCtx = bCanvas.getContext('2d')!;
    bCtx.fillStyle = '#181311';
    bCtx.fillRect(0, 0, 256, 512);

    // 4 spliced veneer points near top of butt
    const spliceW = 64;
    for (let i = 0; i < 4; i++) {
      const cx = i * spliceW + spliceW * 0.5;
      // Red/mahogany accent veneer
      bCtx.fillStyle = '#922b21';
      bCtx.beginPath();
      bCtx.moveTo(cx - 20, 0);
      bCtx.lineTo(cx, 190);
      bCtx.lineTo(cx + 20, 0);
      bCtx.closePath();
      bCtx.fill();

      // Maple cream inner veneer
      bCtx.fillStyle = '#e7d0a3';
      bCtx.beginPath();
      bCtx.moveTo(cx - 13, 0);
      bCtx.lineTo(cx, 155);
      bCtx.lineTo(cx + 13, 0);
      bCtx.closePath();
      bCtx.fill();
    }

    // Brass nameplate badge near bottom of butt
    bCtx.fillStyle = '#d4aa42';
    bCtx.fillRect(102, 390, 52, 48);
    bCtx.strokeStyle = '#5a4212';
    bCtx.lineWidth = 2;
    bCtx.strokeRect(104, 392, 48, 44);

    const shaft = new THREE.CanvasTexture(sCanvas);
    shaft.colorSpace = THREE.SRGBColorSpace;
    const butt = new THREE.CanvasTexture(bCanvas);
    butt.colorSpace = THREE.SRGBColorSpace;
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
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  syncBallsInitial(balls: readonly BallState[]): void {
    // Clear existing ball meshes & contact shadows
    for (const mesh of this.ballMeshes.values()) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
    }
    for (const sh of this.ballShadows.values()) {
      this.scene.remove(sh);
      sh.geometry.dispose();
    }
    this.ballMeshes.clear();
    this.ballShadows.clear();

    const sphereGeo = new THREE.SphereGeometry(BALL_RADIUS, 36, 28);
    const shadowGeo = new THREE.PlaneGeometry(BALL_RADIUS * 2.45, BALL_RADIUS * 2.45);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: createBallContactShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const cueTex = createProCupCueBallTexture();

    for (const b of balls) {
      const mat = new THREE.MeshPhysicalMaterial({
        color: b.color === 'cue' ? 0xffffff : BALL_HEX_COLORS[b.color],
        map: b.color === 'cue' ? cueTex : null,
        roughness: 0.055,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        reflectivity: 1.0,
        envMapIntensity: 1.25,
      });
      const mesh = new THREE.Mesh(sphereGeo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = b.status === 'on_table';
      physToThree(b.pos, mesh.position);
      this.scene.add(mesh);
      this.ballMeshes.set(b.id, mesh);

      const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.position.set(mesh.position.x, 0.0008, mesh.position.z);
      shadowMesh.visible = b.status === 'on_table';
      this.scene.add(shadowMesh);
      this.ballShadows.set(b.id, shadowMesh);
    }
  }

  applyFrame(frame: SimulationFrame, dt: number): void {
    for (const snap of frame.balls) {
      const mesh = this.ballMeshes.get(snap.id);
      const shadow = this.ballShadows.get(snap.id);
      if (!mesh) continue;
      mesh.visible = snap.status === 'on_table';
      if (shadow) shadow.visible = mesh.visible;
      if (!mesh.visible) continue;

      physToThree(snap.pos, mesh.position);
      if (shadow) {
        shadow.position.set(mesh.position.x, 0.0008, mesh.position.z);
      }

      // Integrate visual orientation quaternion from angular velocity omega
      if (dt > 0) {
        physOmegaToThree(snap.omega, this.tmpAxis);
        const speed = this.tmpAxis.length();
        if (speed > 1e-4) {
          this.tmpAxis.divideScalar(speed);
          this.tmpQuat.setFromAxisAngle(this.tmpAxis, speed * dt);
          mesh.quaternion.premultiply(this.tmpQuat);
        }
      }
    }
  }

  applyBallStates(balls: readonly BallState[]): void {
    for (const b of balls) {
      const mesh = this.ballMeshes.get(b.id);
      const shadow = this.ballShadows.get(b.id);
      if (!mesh) continue;
      mesh.visible = b.status === 'on_table';
      if (shadow) shadow.visible = mesh.visible;
      if (mesh.visible) {
        physToThree(b.pos, mesh.position);
        if (shadow) {
          shadow.position.set(mesh.position.x, 0.0008, mesh.position.z);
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

    // Position 3D brass rest ~24cm behind cue ball when needed
    if (aim.restType && aim.restType !== 'none') {
      this.restMesh.visible = true;
      const restBack = 0.25;
      const restX = cueBall.pos.x - ux * restBack;
      const restY = cueBall.pos.y - uy * restBack;
      this.restMesh.position.copy(physXYToThree(restX, restY, 0));
      this.restMesh.rotation.set(0, aim.aimAngle, 0);
      this.restMesh.scale.y = aim.restType === 'spider' ? 1.45 : 1.0;
    } else {
      this.restMesh.visible = false;
    }

    // Position tip right at cue ball back surface + tipOffset + pullback
    const cDepth = Math.sqrt(
      Math.max(0, BALL_RADIUS * BALL_RADIUS - aim.tipOffsetX ** 2 - aim.tipOffsetY ** 2),
    );
    const totalBack = cDepth + 0.008 + aim.cuePullback;
    const cosE = Math.cos(aim.elevation);
    const sinE = Math.sin(aim.elevation);

    const tipX =
      cueBall.pos.x - ux * cosE * totalBack + rx * (aim.tipOffsetX + aim.cueLateralOffset);
    const tipY =
      cueBall.pos.y - uy * cosE * totalBack + ry * (aim.tipOffsetX + aim.cueLateralOffset);
    const tipZ = cueBall.pos.z + aim.tipOffsetY + sinE * totalBack;

    physToThree({ x: tipX, y: tipY, z: tipZ }, this.cueStick.position);

    // Orient cue local +X along shot direction (ux*cosE, -sinE, -uy*cosE in Three coords)
    const dirThree = new THREE.Vector3(ux * cosE, -sinE, -uy * cosE).normalize();
    const xAxis = new THREE.Vector3(1, 0, 0);
    this.cueStick.quaternion.setFromUnitVectors(xAxis, dirThree);

    // Update aiming aids (real physics-driven spin-aware preview!)
    if (this.aimAidLevel === 'pro') {
      this.aimGroup.visible = false;
      return;
    }

    this.aimGroup.visible = true;

    if (this.aimAidLevel === 'amateur') {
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

    // Novice mode: Real physics preview showing Squirt, Swerve, CIT/SIT, Topspin Follow, Stun, Backspin Draw, and Cushion Side Rebound!
    const previewKey = `${cueBall.pos.x.toFixed(4)}|${cueBall.pos.y.toFixed(4)}|${aim.aimAngle.toFixed(5)}|${aim.elevation.toFixed(3)}|${aim.tipOffsetX.toFixed(5)}|${aim.tipOffsetY.toFixed(5)}|${balls.filter((b) => b.status === 'on_table').length}`;
    const nowMs = performance.now();
    if (previewKey !== this.lastPreviewKey && nowMs - this.lastPreviewMs >= 20) {
      this.lastPreviewKey = previewKey;
      this.lastPreviewMs = nowMs;
      this.updatePhysicsAimPreview(cueBall, balls, aim);
    }
  }

  /**
   * Computes a fast, spin-faithful trajectory preview directly from the physics engine:
   * - White curve: cue ball incoming trajectory (shows real squirt + swerve!)
   * - Ghost ball: exact impact contact point
   * - Green line: object ball outgoing direction (shows real CIT/SIT throw!)
   * - Gold curve: cue ball post-impact path (shows Follow / Stun / Draw / Running & Check Side off cushions!)
   */
  private updatePhysicsAimPreview(
    cueBall: BallState,
    balls: readonly BallState[],
    aim: AimVisualState,
  ): void {
    const previewRes = this.previewEngine.simulateShot(balls, {
      aimAngle: aim.aimAngle,
      elevation: aim.elevation,
      tipOffsetX: aim.tipOffsetX,
      tipOffsetY: aim.tipOffsetY,
      cueSpeed: 1.95,
      cueMass: DEFAULT_CUE_MASS,
      chalkLevel: 1.0,
      lateralErrorRad: 0,
    });

    // Find first meaningful cue ball event (ball_ball, ball_cushion, ball_jaw, or ball_pocket)
    const firstEv = previewRes.events.find(
      (e) =>
        (e.type === 'ball_ball' && (e.ballId === 'cue' || e.otherBallId === 'cue')) ||
        ((e.type === 'ball_cushion' || e.type === 'ball_jaw' || e.type === 'ball_pocket') &&
          e.ballId === 'cue'),
    );

    const hitTime = firstEv ? firstEv.time : previewRes.duration;
    const hitBallId =
      firstEv?.type === 'ball_ball'
        ? firstEv.ballId === 'cue'
          ? firstEv.otherBallId ?? null
          : firstEv.ballId
        : null;

    const prePts: THREE.Vector3[] = [];
    const postCuePts: THREE.Vector3[] = [];
    const objPts: THREE.Vector3[] = [];

    let ghostPos: THREE.Vector3 | null = null;
    let postCueDist = 0;
    let lastPostCue: THREE.Vector3 | null = null;
    let objDist = 0;
    let lastObj: THREE.Vector3 | null = null;

    for (const f of previewRes.frames) {
      const cb = f.balls.find((b) => b.id === 'cue');
      if (cb && cb.status === 'on_table') {
        const pt = physXYToThree(cb.pos.x, cb.pos.y, BALL_RADIUS);
        if (f.time <= hitTime + 1e-4) {
          prePts.push(pt);
          ghostPos = pt;
        } else if (postCueDist < 0.62) {
          if (postCuePts.length === 0 && ghostPos) {
            postCuePts.push(ghostPos.clone());
            lastPostCue = ghostPos;
          }
          if (lastPostCue) {
            postCueDist += pt.distanceTo(lastPostCue);
          }
          postCuePts.push(pt);
          lastPostCue = pt;
        }
      }

      if (hitBallId && f.time >= hitTime - 1e-4 && objDist < 0.72) {
        const ob = f.balls.find((b) => b.id === hitBallId);
        if (ob && ob.status === 'on_table') {
          const opt = physXYToThree(ob.pos.x, ob.pos.y, BALL_RADIUS);
          if (lastObj) {
            objDist += opt.distanceTo(lastObj);
          }
          objPts.push(opt);
          lastObj = opt;
        }
      }
    }

    if (prePts.length < 2) {
      const ux = Math.cos(aim.aimAngle);
      const uy = Math.sin(aim.aimAngle);
      prePts.push(
        physXYToThree(cueBall.pos.x, cueBall.pos.y, BALL_RADIUS),
        physXYToThree(cueBall.pos.x + ux * 0.5, cueBall.pos.y + uy * 0.5, BALL_RADIUS),
      );
    }

    this.setPolylinePoints(this.aimMainLine, prePts);

    if (ghostPos && firstEv) {
      this.ghostBallMesh.visible = true;
      this.ghostBallMesh.position.copy(ghostPos);
    } else {
      this.ghostBallMesh.visible = false;
    }

    this.setPolylinePoints(this.objectLine, objPts);
    this.setPolylinePoints(this.tangentLine, postCuePts);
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
    if (!result || result.frames.length < 2) return;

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

  skipIntroFlyover(): void {
    this.camDirector.skipIntroFlyover();
  }

  triggerCameraTransition(durationSec = 0.65): void {
    this.camDirector.beginTransition(durationSec);
  }

  setAimAidLevel(level: AimAidLevel): void {
    this.aimAidLevel = level;
  }

  getAimAidLevel(): AimAidLevel {
    return this.aimAidLevel;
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
  ): void {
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
        playerView: this.cameraMode,
        spectatorView: this.spectatorMode,
        firstHitBallId,
        inspectFocus,
      },
      dt,
    );
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }
}
