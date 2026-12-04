# Sprint 4 收官任务书：发链接在线 1v1 权威房间服务（直接发给 GPT）

Sprint 3 的 `TacticalSnookerAI` 与 12 项 AI 单测全部通过（全项目 35/35 测试全绿）！前端已同步完成 Real Pool 3D 级运镜导演系统、平面母球选点、真实物理驱动的动态加塞/高低杆辅助线、手工白蜡木斯诺克球杆与极致简洁画面。

现在进入最后一个收官里程碑 **Sprint 4（M5：发链接给朋友在线 1v1 联机）**！
前端已经冻结了联机协议 `src/net/protocol.ts`，完成了重连 WebSocket 客户端 `src/net/onlineClient.ts`、Vite `/ws` 开发代理，以及完整的「好友联机」大厅、URL `?room=XXXXXX` 自动入房、一键复制邀请链接、实时观战对手运杆与权威出杆回放同步。

请你负责实现**轻量、权威、零配置可跑且方便免费公网部署**的联机房间后端（`server/`）：

---

## 一、 已冻结的联机协议（`src/net/protocol.ts`）

直接 `import` `src/net/protocol.ts` 中的 `ClientMessage`、`ServerMessage`、`OnlinePlayerSummary`，严禁修改字段名：

- **客户端 → 服务端 (`ClientMessage`)**：
  - `create_room`: `{ type: 'create_room'; playerName: string }`
  - `join_room`: `{ type: 'join_room'; roomCode: string; playerName: string; reconnectToken?: string }`
  - `aim_update`: `{ type: 'aim_update'; aimAngle; elevation; tipOffsetX; tipOffsetY; cuePullback }`
  - `place_cue_ball`: `{ type: 'place_cue_ball'; pos: Vec2 }`
  - `nominate_color`: `{ type: 'nominate_color'; color: ColorBall }`
  - `declare_free_ball`: `{ type: 'declare_free_ball'; ballId: string }`
  - `submit_shot`: `{ type: 'submit_shot'; shot: ShotInput }`
  - `foul_decision`: `{ type: 'foul_decision'; decision: FoulDecision }`
  - `concede`: `{ type: 'concede' }`
  - `request_rematch`: `{ type: 'request_rematch' }`
  - `ping`: `{ type: 'ping'; ts: number }`

- **服务端 → 客户端 (`ServerMessage`)**：
  - `room_joined`: `{ type: 'room_joined'; roomCode; seat; reconnectToken; players; matchState }`
  - `room_updated`: `{ type: 'room_updated'; roomCode; players; matchState; announcement? }`
  - `opponent_aim`: `{ type: 'opponent_aim'; seat; aimAngle; elevation; tipOffsetX; tipOffsetY; cuePullback }`
  - `shot_committed`: `{ type: 'shot_committed'; shotSeq; strikerSeat; shot; authoritativeState; refereeAnnouncement }`
  - `error`: `{ type: 'error'; code; message }`
  - `pong`: `{ type: 'pong'; ts }`

---

## 二、 Sprint 4 交付清单

### 1. 纯逻辑房间管理器：`server/roomManager.ts`（传输层无关，方便单元测试和双运行时复用！）
- 维护内存房间表（6 位大写无歧义房间码，排除 `0/O/1/I`），每个房间持有：
  - `players: [SeatSession | null, SeatSession | null]`（含 `reconnectToken` 和 `connected` 状态）；
  - `matchState: SnookerMatchState`（开房时由 `createNewFrame(0)` 初始化）；
  - `shotSeq: number` 递增序号；
  - 房间空闲自动清理机制（如全员离线超过 30 分钟回收）。
- **真正服务端权威裁决**：
  - 直接复用工作区现有的 `defaultPhysicsEngine.simulateShot(...)` 和 `src/rules/snookerRules.ts`（`evaluateShot`、`placeCueBallInD`、`nominateColor`、`declareFreeBall`、`applyFoulDecision`、`concedeFrame`）！
  - 严格校验回合归属（`seat === matchState.activePlayer`，`foul_decision` 仅允许 `pendingFoul.beneficiary` 提交），防止乱序或双端状态漂移。
  - `aim_update` 仅在轮到该玩家时向对手转发为 `opponent_aim`。
  - **断线重连**：若浏览器刷新后携带同房间的 `reconnectToken` 重新 `join_room`，立即无缝恢复原座位并下发最新权威 `matchState`！
  - `request_rematch`：当 `phase === 'frame_over'` 时，轮换开球手新开一局并广播 `room_updated`。

### 2. 本地/自托管 Node WebSocket 入口：`server/nodeServer.ts`
- 使用轻量标准 `ws`（请帮我们在 `package.json` 补上依赖和 `"server"` 启动脚本，并跑 `npm install`），默认监听 `process.env.PORT || 8787`，接受 `/ws` 路径（也兼容根路径 `/`）的 WebSocket 连接，额外提供 `/health` 返回 `200 OK` 便于 Render / Fly.io / Railway 部署探活。
- **注意**：本机 `vite.config.ts` 已经配好 `/ws -> ws://127.0.0.1:8787` 代理，所以启动 `npm run server` 后，在浏览器打开两个标签页访问 `http://localhost:5173/` 就能立刻双开测试完整在线 1v1！

### 3. 免费公网一键部署说明：`docs/DEPLOY_ONLINE_1V1.md`
- 写一份极简中文部署指南（例如：前端发到 Cloudflare Pages / Vercel，联机服务发到 Render / Railway 免费实例，或用 Cloudflare Tunnel 临时把本机直接映射成公网链接发给朋友 30 秒开打！）。

### 4. 联机自动化测试：`tests/online.spec.ts`
- 覆盖以下核心用例：
  1. 房主建房 → 朋友用房间号入房 → 双方收到正确 `seat`（0 / 1）与初始 147 分局面；
  2. 非当前回合方提交 `submit_shot` 返回 `NOT_YOUR_TURN`；
  3. 合法击球后服务端权威模拟并广播一致的 `shot_committed`（含得分/换手/裁判播报）；
  4. 犯规/Miss 决策校验（仅无犯规方可提交 `reset_and_replay` / `play_on`）；
  5. 携带 `reconnectToken` 断线重连无缝恢复座位与当前比分；
  6. `aim_update` 仅转发给对手且不回传给自己；
  7. 认输后 `request_rematch` 轮换开球手重开新局。

---

## 三、 验收标准
- `npm test`（物理 + 规则 + AI + 联机全部测试）100% 通过；
- `npm run build` (`tsc --noEmit && vite build`) 零报错通过；
- `npm run server` 在 Windows PowerShell 下可直接无报错启动监听 `8787` 端口。
