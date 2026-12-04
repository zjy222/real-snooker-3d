# Sprint 1 后端/核心逻辑任务书（直接发给 GPT）

你是 **Real Snooker 3D** 项目的**资深后端与核心算法工程师**。
产品经理与前端（Antigravity）已经完成了项目初始化、统一契约（`src/core/types.ts`、`src/core/constants.ts`）、3D 斯诺克球台、鼠标拉推运杆和基准 6-DOF 物理引擎（10 项物理单测全部通过）。

我们现在进入 **Sprint 1（并行推进 M2：完整 WPBSA 斯诺克单局闭环）**。
请你负责实现**纯 TypeScript、零 DOM / Three.js 依赖**的 **WPBSA 完整斯诺克规则引擎**（放在 `src/rules/` 目录下），前端将同步开发计分牌、D 区摆球与犯规弹窗并直接对接你的接口。

---

## 一、 共享类型与约定（已冻结，严禁更改字段名）

项目使用严格 TypeScript (`strict: true`, ESM)。你可以直接 `import` 以下类型与常量：

### 来自 `../core/types`
- `BallColor`: `'cue' | 'red' | 'yellow' | 'green' | 'brown' | 'blue' | 'pink' | 'black'`
- `BallStatus`: `'on_table' | 'potted' | 'off_table'`
- `BallState`: `{ id: string; color: BallColor; points: number; pos: Vec3; vel: Vec3; omega: Vec3; status: BallStatus; motionState: BallMotionState; pocketedIn?: PocketId }`
- `ShotSimulationResult`: `{ shot: ShotInput; initialBalls: BallState[]; finalBalls: BallState[]; duration: number; events: PhysicsEvent[]; frames: SimulationFrame[]; telemetry: ShotTelemetry }`
- `PhysicsEvent`: `{ time: number; type: 'cue_impact' | 'miscue' | 'double_hit' | 'ball_ball' | 'ball_cushion' | 'ball_jaw' | 'ball_pocket' | 'ball_off_table'; ballId: string; otherBallId?: string; cushionId?: string; jawId?: string; pocketId?: PocketId; impactSpeed: number; position: Vec3 }`
- `TouchingBallInfo`: `{ ballId: string; color: BallColor; direction: Vec2 }`

### 来自 `../core/constants`
- `BALL_RADIUS = 0.02625` (m), `BALL_DIAMETER = 0.0525` (m)
- `HALF_LENGTH = 1.7845`, `HALF_WIDTH = 0.889`, `BAULK_LINE_X = -1.0475`, `D_RADIUS = 0.292`
- `SPOTS`: `{ green, brown, yellow, blue, pink, black }` (均为 `{ x, y }`)
- `BALL_POINTS`: `{ cue: 0, red: 1, yellow: 2, green: 3, brown: 4, blue: 5, pink: 6, black: 7 }`
- `SNOOKER_TABLE`: 含完整球台尺寸

坐标系：物理右手 Z 轴向上，台面中心 `(0,0)`，`+X` 为开球区指向黑球底库（`+1.7845`）。

---

## 二、 Sprint 1 交付要求（请输出完整可直接运行的 TypeScript 代码）

请输出以下 **2 个文件**的完整实现代码：
1. `src/rules/types.ts`
2. `src/rules/snookerRules.ts`

### 必须完整覆盖的 WPBSA 官方斯诺克规则

1. **完整单局流程状态机 (`SnookerMatchState`)**
   - 玩家 `0` / `1`：得分 `scores: [number, number]`、当前单杆得分 `currentBreak: number`、单局最高杆 `highestBreak: [number, number]`、当前击球手 `activePlayer: 0 | 1`。
   - 阶段 `phase`:
     - `'break_off'`（开球，白球需在 D 区）
     - `'playing'`（正常击球）
     - `'ball_in_hand_d'`（母球摔袋/飞台后在 D 区放球）
     - `'awaiting_foul_decision'`（对手犯规后，等待无犯规方选择继续/让对方重打/复位重打）
     - `'respot_black'`（清彩后平分争黑球）
     - `'frame_over'`（单局结束，含 `winner: 0 | 1` 与原因）
   - 目标球状态 `targetMode`:
     - `'red'`（击打任意红球）
     - `'color'`（击打彩球，支持 `nominatedColor: BallColor | null` 显式报球；若未手动报球，默认以首颗击中的非红彩球或进袋彩球推断，若多颗彩球冲突则按犯规/报球规则处理）
     - `'clearance'`（所有红球清空且最后一颗彩球已打完后，严格按 `yellow -> green -> brown -> blue -> pink -> black` 顺序清彩）
   - `preShotSnapshot`: 保存击球前的球局与规则快照，支持 **Foul and a Miss 一键复位**！

2. **彩球复位算法 (`respotColors`)**
   - 规则：击打红球阶段后打进的彩球（或犯规打进的彩球）必须复位；清彩阶段合法打进的彩球不复位。
   - 位置优先级严格遵循 WPBSA：
     1. 放回本球点位（与台上其他球圆心距 `>= BALL_DIAMETER + 0.0005`）；
     2. 若本点被占，放回**分值最高的空闲彩球点位**（顺序 `black -> pink -> blue -> brown -> green -> yellow`）；
     3. 若 6 个点位全被占，则从本球点位沿**球台中线向顶库（`+X` 方向）**紧贴寻找最近不重叠位置（若顶库空间不够，则向 `-X` 方向紧贴寻找）。

3. **全套犯规判定与罚分计算（最低 4 分，最高 7 分）**
   - 没碰到任何球（No ball hit）：罚分 = `max(4, targetBallPoints)`
   - 首撞非目标球（Wrong ball first）：罚分 = `max(4, targetBallPoints, firstHitBallPoints)`
   - 打进非目标球 / 同一杆既打进目标彩球又打进其他球（注：红球阶段同时打进多颗红球合法，每颗 +1 分）
   - 母球摔袋（In-off）或球飞出台面（Off table）
   - 连击 / 推击（`double_hit` 事件）
   - **贴球规则（Touching Ball）**：
     - 击球前调用贴球检测；若白球贴住一颗活球（ball on）：
       - 玩家必须向远离该贴球的方向击球（不能把该贴球打动，否则判 Push Shot 犯规）；
       - 即使这一杆没有再碰到台上其他球，也视为“已合法击中目标球”（不判 No ball hit）。
     - 若白球贴住非目标球，击球时若使其移动则判犯规。

4. **自由球（Free Ball）精确几何判定 (`isSnookeredOnAllTargets`)**
   - 犯规发生且非母球摔袋时，检测场上是否形成斯诺克：
   - 对每一颗当前有效目标球（`ball on`），检查白球能否直线无遮挡地击中该目标球的**左侧最薄边与右侧最薄边**（扫描半径为 `BALL_RADIUS` 的两条切线走廊，若任意一侧被其他球阻挡，则该目标球无法打全边）。
   - 如果**所有有效目标球**都被阻挡，则 `freeBallAvailable = true`！
   - 当对手声明使用自由球（`declareFreeBall(color)`）时：
     - 该被指定的球本杆视为目标球，按目标球分值计分（红球阶段记 1 分），进袋后复位；
     - 若自由球与真正的目标球同时进袋，只计目标球分值（红球阶段只按 1 颗红球加分，被指定彩球复位）。

5. **犯规并判未击中（Foul and a Miss）**
   - 判定条件：未击中目标球，且（双方分差 <= 剩余台面最高分，即不需要做斯诺克就能追平/反超，且当前不处于只剩黑球争黑的特殊豁免情况）。
   - 判 Miss 后进入 `'awaiting_foul_decision'`，暴露清晰的 `applyFoulDecision(state, decision)`：
     - `'play_on'`：无犯规方自己接着打（如有 Free Ball 可选声明）
     - `'force_opponent_play'`：让犯规方原地接着打
     - `'reset_and_replay'`：将球局完整恢复到 `preShotSnapshot`，让犯规方重打！

6. **剩余最高分计算（`remainingPointsOnTable`）与争黑球（`respot_black`）**
   - 实时计算台上剩余最高分（如 `redsRemaining * 8 + remainingClearanceColors`），供前端计分牌显示“超分提示”和 AI 判断是否需要做斯诺克。
   - 清完最后黑球若双方平分，自动将黑球复位到 `SPOTS.black`，进入 `'respot_black'`，白球回 D 区。

---

## 三、 暴露给前端的核心类/函数接口要求

请确保 `src/rules/snookerRules.ts` 导出以下纯函数或无副作用类（方便单测与联机同步）：
- `createNewFrame(startingPlayer?: 0 | 1): SnookerMatchState`
- `nominateColor(state: SnookerMatchState, color: BallColor): SnookerMatchState`
- `declareFreeBall(state: SnookerMatchState, ballId: string): SnookerMatchState`
- `placeCueBallInD(state: SnookerMatchState, pos: Vec2): SnookerMatchState`
- `evaluateShot(state: SnookerMatchState, result: ShotSimulationResult): ShotEvaluation`
  （返回更新后的 `nextState`、本次 `pointsAwarded`、`foul?: FoulDetail`、`refereeAnnouncement: string` 裁判播报文本如 `"Break: 36"` / `"Foul and a miss! 4 points to Player 2"`）
- `applyFoulDecision(state: SnookerMatchState, decision: 'play_on' | 'force_opponent_play' | 'reset_and_replay'): SnookerMatchState`
- `concedeFrame(state: SnookerMatchState, concedingPlayer: 0 | 1): SnookerMatchState`
- `getRemainingPoints(balls: readonly BallState[], targetMode: TargetMode): number`
- `isSnookeredOnAllTargets(balls: readonly BallState[], targetBallIds: readonly string[]): boolean`

---

## 四、 额外附带（简短评审，不超过 15 行）
在给出 `src/rules/` 代码后，顺便给我列 3-5 条你对 **Sprint 2 物理核升级（`src/physics/advancedEngine.ts`）** 的关键算法建议（例如：密集红球堆 CCD、速度相关 CIT、连击检测），方便我们下一轮直接无缝衔接。
