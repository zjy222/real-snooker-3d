# Sprint 3 后端/算法任务书：1v1 战术型斯诺克 AI（直接发给 GPT）

Sprint 2 的 `AdvancedPhysicsEngine` 与 WPBSA 3.12(e) 验收全部完美通过（23/23 自动化测试全绿，`tsc` & `vite build` 零报错）！前端也已同步完成锦标赛级 3D 球台重构、丝滑亚毫米瞄准、固定母球视角与发力停顿修复。

现在正式进入 **Sprint 3（M4：1v1 战术型斯诺克 AI）**。
前端已经冻结了 AI 接口契约 `src/ai/types.ts`（`ISnookerAI`、`AIAction`、`AIDifficulty`）并接入了 `单人 vs AI` 对战流程和基准占位 AI（`BaselineSnookerAI`）。

请你负责实现真正具备**斯诺克进攻叫球、防守做斯诺克、多库解球与拟真失误模型**的战术 AI：`src/ai/tacticalAI.ts`，并在 `src/ai/index.ts` 将 `defaultSnookerAI` 切换为你的 `TacticalSnookerAI`！

---

## 一、 已冻结的接口契约（`src/ai/types.ts`）

```ts
export type AIDifficulty = 'amateur' | 'club' | 'pro' | 'master';
export type AIShotIntent = 'break_off' | 'pot' | 'safety' | 'snooker_escape' | 'free_ball';

export interface AIAction {
  shot: ShotInput;
  nominatedColor?: ColorBall;
  freeBallId?: string;
  cueBallPlacement?: Vec2;
  intent: AIShotIntent;
  targetBallId?: string;
  targetPocketId?: PocketId;
  thoughtSummary: string; // 中文简短战术说明，直接显示在前端 HUD 上
}

export interface ISnookerAI {
  readonly name: string;
  chooseShot(
    state: SnookerMatchState,
    physics: IPhysicsEngine,
    difficulty: AIDifficulty,
    rngSeed?: number,
  ): AIAction;
  chooseFoulDecision(
    state: SnookerMatchState,
    physics: IPhysicsEngine,
    difficulty: AIDifficulty,
  ): FoulDecision;
}
```

---

## 二、 `TacticalSnookerAI` 必须具备的 6 大核心能力

1. **物理核前向验证（Physics Lookahead）**
   - 直接调用传入的 `physics.simulateShot(...)` 和 `evaluateShot(...)`（或快速无录制前向推演）验证高分候选击球，确保 AI 计算出的出杆**真的能把目标球打进圆弧袋口且不犯规/不母球摔袋**（自动补偿你的 CIT 碰撞偏移与加塞让点！）。
   - 注意性能预算：单次 `chooseShot` 总耗时控制在 **`< 120 ms`**（建议：先用几何快速打分筛选 Top 6~10 候选方案，再对精选候选跑少量 `physics.simulateShot` 精确验证与走位评分）。

2. **进攻 + 叫球走位（Pot + Positional Play）**
   - 不只看当前这颗球好不好进，还要评估击球结束后**白球停点对下一颗目标球（红球后看高分彩球，彩球后看下一颗红球，清彩看下一顺序彩球）的进攻角度与距离**。
   - 为候选进攻尝试 2~3 种经典杆法组合（如：**轻推跟进 / 中低杆斯登 / 强力低杆回拉** + 适当力度），挑选“进袋稳 + 下一杆好叫球”的综合最优解！

3. **标准斯诺克开球与主动防守 / 做斯诺克（Safety Play）**
   - 开球阶段（`phase === 'break_off'`）：从 D 区右侧或左侧选位，精准薄擦红球堆底角，带轻微顺/反塞让白球吃两库稳稳回到开球区顶库（baulk cushion）附近，不给对手漏球。
   - 场上无高把握进攻机会、或处于落后需要做斯诺克时：
     - 计算“薄切一颗活球并将白球藏到开球区/黄绿棕彩球背后”的防守方案；
     - 用 `isSnookeredOnAllTargets` 检测是否成功做成斯诺克（做成斯诺克给高额奖励分！）。

4. **被做斯诺克时的单库 / 两库解球（Snooker Escapes）**
   - 当直线无法打到任何活球时（`isSnookeredOnAllTargets === true`）：
     - 利用库边镜像反射法（1-cushion mirror & 2-cushion mirror）生成候选解球线路，并用 `physics.simulateShot` 验证是否合法首撞活球且尽量不漏袋口球；
     - 必要时尝试微翘杆弧线（swerve）绕球解球。

5. **自由球、贴球、D 区选位与犯规三选一智能决策**
   - **贴球（Touching Ball）**：检测 `physics.detectTouchingBalls`，若贴住活球，严禁向贴球方向发力（必须合法向远离方向轻推回防或解围）。
   - **自由球（Free Ball）**：`freeBallAvailable === true` 时，评估指定哪颗非目标球最容易进攻得分或做安全球。
   - **D 区手中球（`cueBallInHand`）**：遍历 D 区内 5~7 个经典落点（如左/中/右、靠线/靠弧），找到最适合下一杆进攻或开球的摆放点。
   - **`chooseFoulDecision` 智能裁决**：
     - 如果对手犯规留下好球或有利自由球 → `'play_on'`；
     - 如果对手犯规且判 `isMiss`，且当前台面不好打 / 对手处于困难斯诺克 → `'reset_and_replay'`；
     - 如果对手犯规后留下极难局面且非 Miss → `'force_opponent_play'`。

6. **拟人化 4 档难度误差模型（非外挂机器人）**
   - 严禁靠“故意瞄歪 30° 打空气”装笨！应该是在计算出理想职业击球后，按难度注入符合人类生理规律的高斯误差：
     - `amateur`（业余）：瞄准角误差 σ ≈ `0.015 rad`、力度误差 ±12%、较少规划复杂叫球、偶尔激进出手；
     - `club`（俱乐部）：σ ≈ `0.008 rad`、力度误差 ±7%、会基本斯登与回顶库防守；
     - `pro`（职业）：σ ≈ `0.0032 rad`、力度误差 ±3.5%、熟练连得 30–60 分与做斯诺克；
     - `master`（顶尖大师）：σ ≈ `0.0012 rad`、力度误差 ±1.5%、精准叫位、解球老辣、能打出破百单杆。
   - **确定性**：使用传入的 `rngSeed` 驱动伪随机数，确保相同 `state + difficulty + rngSeed` 结果完全可复现！

---

## 三、 验收标准与测试要求
- 零 DOM / Three.js 依赖，严格通过 `npm run build` (`tsc --noEmit`)。
- 新增 `tests/ai.spec.ts` 单元测试，覆盖：
  1. 开球防守不犯规且白球回防开球区；
  2. 明显直线袋口球在 `pro` / `master` 难度下能稳定合法打进并正确报球；
  3. 被单球做成斯诺克时能通过吃库成功解到活球（避免无脑直撞障碍球犯规）；
  4. 贴球场景下不触发 `push_shot` 犯规；
  5. `chooseFoulDecision` 在明显 Miss 劣势局面下选择 `reset_and_replay`；
  6. 确定性（同 `rngSeed` 输出一致）与耗时达标（单次决策 `< 150 ms`）。
- 确保 `npm test`（物理 + 规则 + AI 全部测试）与 `npm run build` 全绿！
