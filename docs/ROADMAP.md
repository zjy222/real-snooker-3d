# Real Snooker 3D — 协作开发看板 (ROADMAP)

## 角色分工
- **Antigravity（产品经理 + 前端总负责）**：统一规格契约、Three.js 3D 渲染、鼠标拉推运杆手感、视角与架杆交互、Web Audio 音效、UI/HUD、联调与自动化测试。
- **GPT（资深后端/核心算法工程师）**：WPBSA 完整规则状态机（`src/rules/`）、高精度物理核升级（`src/physics/`）、战术 AI 求解器（`src/ai/`）、WebSocket 1v1 联机房间服务（`server/`）。

## 里程碑进度

- [x] **M0 架构与契约冻结**：`docs/SPEC.md`、`src/core/types.ts`、`src/core/constants.ts`
- [x] **M1 前端 3D 原型 + 鼠标拉推运杆 + 基准 6-DOF 物理核**
  - [x] WPBSA 12英尺 3D 球台、圆弧袋口、22球（含 Pro-Cup 六红点母球）
  - [x] Raw Input 鼠标前后拉推试杆/出杆、三档力度、职业直度偏差、白球打点盘
  - [x] 物理事件驱动 Web Audio 合成音效、击球后滑动/滚动轨迹复盘与遥测面板
  - [x] 10 项斯诺克核心物理验收单测全通过（`tests/physics.spec.ts`）
- [x] **M2 完整 WPBSA 规则 + 完整单局闭环（Sprint 1 已完成！）**
  - [x] **GPT（后端/规则）**：实现 `src/rules/types.ts` 与 `src/rules/snookerRules.ts`（红彩交替、报球、彩球复位、贴球、自由球几何遮挡判定、Foul & a Miss 复位决策、争黑球）
  - [x] **Antigravity（前端）**：固定母球自由鼠标视角（参考 Real Pool 3D）、按住左键母球特写选点、Ctrl 运杆、极简比赛计分牌、D 区白球微调、报球/自由球/Miss 决策弹窗
- [x] **M3 物理核 v0.2 硬化 + 锦标赛级 3D 质感与架杆（Sprint 2 已完成！）**
  - [x] **GPT**：`src/physics/advancedEngine.ts`（密集红球堆 CCD 与接触簇、速度相关 CIT/SIT、连击/推杆 `double_hit` 检测、精确 TOI 时间戳、WPBSA 3.12(e) 对齐）
  - [x] **Antigravity**：棚顶光箱 PMREM 反射、无缝圆弧库边与真掏空黄铜皮革袋口、球底接触阴影、速度自适应亚毫米精瞄、自动防穿模抬杆与 3D 黄铜十字/蜘蛛架杆
- [x] **M4 1v1 战术 AI + Real Pool 3D 级运镜与极简质感（Sprint 3 已完成！）**
  - [x] **GPT**：`src/ai/tacticalAI.ts`（物理核前向验证、进攻叫球走位、标准开球与做斯诺克防守、单/两库解球、4 档拟人误差与 `tests/ai.spec.ts` 12 项全通）
  - [x] **Antigravity**：Real Pool 3D 运镜导演系统（开局航拍、固定母球瞄准、对手独立演播室/BBC 主镜头、出杆追踪、空格俯视）、平面母球选点、真实物理联动辅助线、手工白蜡木插花斯诺克球杆、极简无杂乱画面
- [x] **M5 发链接在线 1v1（Sprint 4 已全部完成！）**
  - [x] **前端**：冻结 `src/net/protocol.ts`、`src/net/onlineClient.ts`、Vite `/ws` 代理、「好友联机」建房/入房/复制链接弹窗、URL `?room=` 自动入房、15Hz 实时观战对手运杆与权威状态校对
  - [x] **后端**：`server/roomManager.ts`、`server/nodeServer.ts`、免费公网部署指南 `docs/DEPLOY_ONLINE_1V1.md` 与 `tests/online.spec.ts`（7 项联机单测全通）
- [ ] **M6 精品精修阶段（计划后续结合 Carbon 推进，详见 `docs/POLISH_BACKLOG.md`）**
  - [ ] 加塞灵敏度与物理偏移/吃库影响幅度收敛调优
  - [ ] 球体、球桌、台呢、黄铜袋口与赛场光照 PBR 质感精修
  - [ ] 真实物理落袋动画（越边倾翻、皮革内壁弹跳、落网动画）
  - [ ] **GPT**：`server/` 极轻量 WebSocket 房间服务（支持 Cloudflare Workers / Node）
  - [ ] **Antigravity**：`src/net/` 开房复制链接、15Hz 实时观瞄同步、出杆指令与权威快照校对
