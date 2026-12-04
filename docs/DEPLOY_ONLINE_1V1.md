# Real Snooker 3D — 好友发链接在线 1v1 联机与免费部署指南

本游戏已经配置为**前后端一体化单服务**：`server/nodeServer.ts` 同时托管打包好的 3D 前端（`dist/`）和权威 WebSocket 联机房间（`/ws`），**无需填任何环境变量、无需分别部署前后端、零注册登录**！

---

## 方案一：永久免费公网网址（Render.com 一键部署，约 5 分钟）

适合“随时打开就能发链接约球，自己关电脑也能玩”：

1. **把本文件夹推到你自己的 GitHub 仓库**（设为 **Private 私有仓库** 即可，别人搜不到）：
   ```powershell
   cd "d:\Program Files (x86)\123321\Snooker"
   git init
   git add .
   git commit -m "Real Snooker 3D v1.0"
   # 在 GitHub 建一个空私有仓库后按提示执行 git remote add origin ... 和 git push -u origin main
   ```
2. **登录 [Render.com](https://render.com)**（直接用 GitHub 授权登录，**无需绑信用卡**）：
   - 点右上角 **New +** → 选择 **Blueprint**（自动读取项目里的 `render.yaml`）；
   - 选中你的 GitHub 仓库，确认是 **Free** 免费档，点 **Apply**；
   - 等待约 2 分钟构建完成，你会获得永久固定网址（例如 `https://real-snooker-3d.onrender.com`）。
3. **发链接和朋友 1v1**：
   - 你打开该网址 → 点左上角 **「好友联机」 → 「创建好友房」 → 「一键复制邀请链接」**；
   - 把链接发给微信/QQ 好友，对方电脑浏览器点开即自动入房开打！

> 提示：Render 免费档 15 分钟无访问会自动休眠，每天第一次打开时大约需等 30~50 秒唤醒，唤醒后整局流畅。

---

## 方案二：30 秒临时公网链接（Cloudflare Tunnel，免注册、国内极速）

如果你不想推 GitHub，只想现在立刻发个公网链接跟朋友打几盘：

```powershell
# 1. 首次安装一次即可
winget install Cloudflare.cloudflared

# 2. 启动一体化生产服务（只需 1 个终端！）
npm run build
npm start

# 3. 另开一个终端生成公网 HTTPS 链接：
cloudflared tunnel --url http://localhost:8787
```

终端会直接输出类似 `https://xxxx-xxxx.trycloudflare.com` 的公网地址，打开建房复制链接发给朋友即可，打完关掉终端自动下线。

---

## 方案三：本机双开 / 局域网立即体验

- **一体化模式**：运行 `npm run build` 后执行 `npm start`，浏览器直接打开 `http://localhost:8787/`（同 Wi-Fi 朋友访问 `http://你的局域网IP:8787/`）。
- **开发调试模式**：同时运行 `npm run server`（8787）与 `npm run dev`（5173），修改代码自动热更新。
