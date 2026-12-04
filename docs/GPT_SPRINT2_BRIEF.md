# Sprint 2 后端/物理引擎升级任务书（直接发给 GPT）

Sprint 1 的 `src/rules/types.ts` 和 `src/rules/snookerRules.ts` 验收完美通过！前端已经将你的 WPBSA 规则引擎完整接入了 3D 游戏（包含计分牌、红彩交替、报球、D 区摆球微调、贴球提示、自由球选球、Foul & a Miss 三选一复位弹窗与争黑球），并补齐了永久回归测试 `tests/rules.spec.ts`。

同时前端根据实机试玩反馈，已将 `src/core/constants.ts` 标定为更真实的斯诺克球台物理常数：
- `muRoll = 0.0175`（中等出杆滚约 1 个台长，告别过度滑溜）
- `eCushion = 0.74`、`eJaw = 0.68`、`eBallBall = 0.95`、`muBallBall = 0.042`、`eTip = 0.72`

现在正式进入 **Sprint 2：高精度斯诺克物理引擎升级（`src/physics/advancedEngine.ts`）**！

---

## 一、 Sprint 2 交付目标

请在 `src/physics/` 下新增 **`src/physics/advancedEngine.ts`**，实现 `IPhysicsEngine` 接口（与现有 `BaselinePhysicsEngine` 契约 100% 兼容），并将 `src/physics/index.ts` 的 `defaultPhysicsEngine` 切换为你的 `AdvancedPhysicsEngine`（同时保留 `BaselinePhysicsEngine` 供对照）。

请完整落地你在 Sprint 1 提出的 4 项核心物理升级 + 斯诺克高级细节：

1. **密集红球堆连续碰撞检测（CCD）与同时接触簇求解**
   - 对每子步用扫掠包围盒筛选候选球对，精确求最早接触时刻（TOI），避免高速开球/大力炸红球堆时的漏撞、穿透或遍历顺序偏差。
   - 当同一时刻（如 `<= 1e-6 s`）存在多球接触簇（典型开球撞红球三角形）时，采用对称冲量迭代求解簇内能量与动量传递，确保炸堆对称自然、无能量爆炸。

2. **速度相关 CIT（碰撞偏移）与 SIT（加塞齿轮效应）模型**
   - 实现符合真实台球力学的球-球切向摩擦滑移/黏着（Slip-to-Stick）模型：
     - 慢速薄切时切向相对滑速低，摩擦系数略高，表现出明显的碰撞偏移（CIT）；
     - 高速斯登切球时 CIT 自动减小；
     - 顺向/逆向侧旋通过切向冲量传递反向自旋给目标球（Gearing / SIT），让**外塞抵消偏移**与**贴球借塞造角**真实可打。

3. **杆头接触时段建模与连击 / 推杆（`double_hit`）精确检测**
   - 建模触球后极短的杆头跟随接触时段（约 `1~2 ms` 或皮头前探包络）。
   - 当白球与目标球距离极近（如 `< 2~4 cm`）且正向低抬杆击打时，若白球撞击目标球减速瞬间仍在杆头接触包络内（或发生二次接触），真实发出 `type: 'double_hit'` 事件，直接对接你在 Sprint 1 写好的规则层犯规判定！
   - 抬高杆尾或偏角度薄切时不应误报 `double_hit`。

4. **精确事件时间戳与横台毛向微漂移（Cloth Nap Drift）**
   - 所有 `ball_ball` / `ball_cushion` / `ball_jaw` / `ball_pocket` 事件记录精确 TOI 时间戳（独立于渲染采样间隔 `recordInterval`），提升规则层“首撞/同时接触”裁决精度。
   - 保持纯滚动阶段的顺/逆毛阻力差，并在极低速横台滚动（`|v| < 0.4 m/s`）时加入微弱真实的顺毛（`+X`）偏向漂移。

5. **顺手一个小规则对齐（可选，在 `src/rules/snookerRules.ts` 中微调）**
   - 你在 Sprint 1 指出的 **WPBSA 规则书 3.12(e)**（自由球与真红球同时进袋按逐球计分 = 2 分）非常专业，如果你愿意，可以顺手把它更新为严格 WPBSA 官方规则（同时确保现有 `tests/rules.spec.ts` 和 `tests/physics.spec.ts` 全部通过）。

---

## 二、 硬性约束与验收标准
- 零第三方依赖，严禁引入 DOM / Three.js；严格通过 `npm run build` (`tsc --noEmit`)。
- **确定性**：同球局 + 同 `ShotInput` 逐比特一致。
- **性能**：22 球大力开球（炸红球堆）完整模拟耗时在 Node/浏览器中 `< 60 ms`，保证前台出杆零卡顿、且为 Sprint 3 的 AI 前向推演留足算力空间。
- 必须通过现有全部 `tests/physics.spec.ts`（10 项）与 `tests/rules.spec.ts`（6 项），并欢迎在 `tests/physics.spec.ts` 补充 **炸红球堆对称性、慢切 CIT > 快切 CIT、近距正推触发 `double_hit`** 3 项新单测！
