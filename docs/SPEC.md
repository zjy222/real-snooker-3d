# Real Snooker 3D — 统一架构与接口契约 (SPEC v0.1)

> 本文档是 **产品/前端（Antigravity）** 与 **核心物理/规则/AI/服务端（GPT）** 的唯一事实来源（Single Source of Truth）。任何模块改动接口前必须先同步更新本文档与 `src/core/types.ts`。

---

## 1. 坐标系与物理单位（严格冻结）

- **单位制**：全链路严格使用国际单位制 SI：长度 `m`、质量 `kg`、时间 `s`、角度 `rad`、角速度 `rad/s`。
- **物理坐标系（右手系，Z 轴竖直向上）**：
  - 原点 `(0, 0, 0)`：球台台呢正中心（蓝球点正下方台面高度 `z = 0`）。
  - `+X` 轴：开球区（Baulk）指向黑球底库（Top Cushion），总长 `3.569 m`，范围 `[-1.7845, +1.7845]`。
  - `+Y` 轴：站在开球区面向黑球看去的**左侧库边**，总宽 `1.778 m`，范围 `[-0.889, +0.889]`。
  - `+Z` 轴：垂直台面向上。静止在台面上的球体球心高度为 `z = BALL_RADIUS = 0.02625 m`。
  - **台呢毛向（Nap）**：`(+1, 0, 0)`（从开球区向黑球区顺毛）。
- **Three.js 渲染坐标转换（右手法则严格保持）**：
  - `threePos = (phys.x, phys.z, -phys.y)`
  - `threeOmega = (phys.omega.x, phys.omega.z, -phys.omega.y)`
  - 校验：`\hat{x} × \hat{y} = \hat{z}` 映射为 `(1,0,0) × (0,0,-1) = (0,1,0)`，手性 100% 一致，旋转方向无需取反。

---

## 2. 击球输入定义 (`ShotInput`)

- `aimAngle` (`rad`)：击球水平方向角，在 XY 平面内以 `+X` 为 `0`，逆时针朝 `+Y` 为正（即击球方向单位向量 `dir = (cos(aimAngle), sin(aimAngle), 0)`）。
- `elevation` (`rad`)：球杆相对台面的抬起角 `>= 0`（水平为 `0`，常规自然俯角约 `0.03~0.08 rad`，翘杆/扎杆更大）。
- `tipOffsetX` (`m`)：站在击球手视角看白球球面的**左右打点偏移**。`> 0` 为右塞（Right English），`< 0` 为左塞（Left English）。
  - 旋转符号校验：打右塞（`tipOffsetX > 0`，撞击白球右侧向前推）使白球从上往下看呈**逆时针**旋转，按右手定则 `omega.z > 0`（撞击顶库时球面接触点向左刮擦，库边摩擦推动白球向右弹开）。
- `tipOffsetY` (`m`)：白球球面的**上下打点偏移**。`> 0` 为高杆（Topspin / Follow），`< 0` 为低杆（Backspin / Stun / Screw）。
  - 旋转符号校验：沿 `+X` 方向打高杆（`tipOffsetY > 0`），白球向前滚，右手定则 `omega.y > 0`；打低杆则 `omega.y < 0`。
- `cueSpeed` (`m/s`)：触球瞬间球杆前推速度（范围约 `0.15 m/s` 轻推 ~ `5.5 m/s` 大力开球）。
- `cueMass` (`kg`)：球杆等效质量（默认 `0.51 kg`，约 18 oz）。
- `chalkLevel` (`0..1`)：巧粉附着度，`1.0` 为刚擦完巧粉，低于阈值且偏心过大触发 `miscue`。
- `lateralErrorRad` (`rad`)：鼠标前推时的手腕横向偏摆角（职业拟真模式下生效，休闲模式为 `0`）。

---

## 3. 斯诺克关键物理验收指标（Physics Acceptance Criteria）

核心物理引擎 `src/physics/` 必须通过 `tests/physics.spec.ts` 的全部验收用例：

1. **轻推（Soft Push）**：`cueSpeed = 0.45 m/s`，中杆，短距离内由 `sliding` 转 `rolling`，运行平滑无抖动，能稳定进袋或贴库防守。
2. **斯登定杆（Pure Stun）**：正球、中低杆 + 匹配力度，撞击目标球瞬间白球接近零纵向旋转，撞击后白球几乎静止在碰撞点（残余移动 `< 0.06 m`）。
3. **斯登 90° 分离角（Stun Cut）**：30° 角度球以斯登状态撞击目标球，碰撞瞬间白球分离角与目标球出射方向夹角在 `87° ~ 93°` 之间。
4. **低杆拉回（Screw / Draw）**：`tipOffsetY = -0.5 * R`，`cueSpeed = 2.6 m/s`，直球撞击后白球明显向后回拉（超过 `0.35 m`）。
5. **高杆跟进（Follow）**：`tipOffsetY = +0.5 * R`，`cueSpeed = 2.2 m/s`，直球撞击后白球加速向前跟进。
6. **加塞吃库（Running / Check Side）**：白球垂直或斜向撞击长库，左/右塞分别显著改变反射角与吃库后速度（顺塞加速并展宽角度，反塞减速并收紧角度）。
7. **扎杆弧线（Swerve / Massé）**：抬高杆尾（如 `elevation = 0.35 rad`）+ 强侧旋，白球轨迹向加塞同侧明显弯曲。
8. **加塞让点（Squirt）与碰撞偏移（CIT/SIT）**：水平偏心击球产生微小反方向初始偏转；慢速切球时目标球因球间摩擦产生切向偏移。
9. **滑杆（Miscue）**：`sqrt(tipOffsetX^2 + tipOffsetY^2) > 0.65 * R`（或巧粉耗尽）时触发 `miscue` 事件，白球无力且跑偏。
10. **圆弧袋口咬球与落袋**：按 `POCKET_GEOMETRY` 精确碰撞圆弧袋角；正对低速平稳落袋，擦角大力会出现袋口弹跳/吐球。
11. **确定性（Determinism）**：相同初始球局与相同 `ShotInput` 重复调用 `simulateShot`，最终位置与事件列表完全逐比特一致。

---

## 4. 模块分工与边界

| 模块目录 | 负责人 | 依赖约束 |
| :--- | :--- | :--- |
| `src/core/` | PM/前端维护，双端共享 | 零外部依赖（纯 TS 类型与 WPBSA 常数） |
| `src/physics/` | **GPT 负责核心实现**，前端提供基准版并行联调 | 仅依赖 `src/core/`，严禁引入 DOM / Three.js |
| `src/rules/` | **GPT 负责 WPBSA 规则状态机** | 仅依赖 `src/core/`，消费 `ShotSimulationResult` |
| `src/ai/` | **GPT 负责战术 AI** | 仅依赖 `src/core/`、`src/physics/`、`src/rules/` |
| `src/controls/` | **Antigravity（前端）** | Raw Input 鼠标拉推、相机、架杆、辅助线 |
| `src/render/` | **Antigravity（前端）** | Three.js PBR 3D 球台、球、杆、轨迹复盘 |
| `src/audio/` | **Antigravity（前端）** | Web Audio 物理事件驱动音效 |
| `src/net/` & `server/` | 前后端联调（GPT 写房间服务，前端写客户端同步） | 基于 `ShotInput` + 状态快照校对 |
