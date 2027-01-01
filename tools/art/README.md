# 方寸台球 · 实时美术制作

Blender 5.3.1 后台工具，使用米为单位。网页和 Pages 构建直接使用已生成的 GLB，玩家无需安装 Blender。

## 重建

在项目根目录运行下面的命令。最后一个参数是可选的本地源文件目录，指定后会保存五个可编辑的 Blender 工程。运行会更新同名输出。

```powershell
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python tools/art/build.py -- ../art-source
npm test -- tests/productionArt.spec.ts
```

| 生成文件 | 输入与用途 |
|---|---|
| bridgeHD.glb | 由现有 bridge.glb 的手部拓扑再加工，掌高、腕根和四个支撑指各有校正形态 |
| pinchHD.glb | 由 grip.glb 细分，擦粉时混合 Flex |
| atelier.glb | 参数化剪裁的袖口、袖管、表壳、表带和镜面。表盘由游戏绘制 |
| theatreLeg.glb | 斯诺克车削桌腿，实例化八次 |
| caromLeg.glb | 中八方形收角桌腿，实例化八次 |

手部基底和角色素材沿用 [CAST.md](../../src/render/models/CAST.md) 记录的 MakeHuman 素材，新增服装部件、道具、场馆元素均由项目内代码制作。原视频只用于观察姿态、光线与节奏。网页没有引入该视频或其他游戏的模型。角色均为通用虚构角色。

## 检查

- 在两个工作树分别运行 `node --import tsx tools/art/compare.ts`，比较输出。旧工作树若无脚本可先复制该文件。脚本使用固定参数运行两种球桌各八杆，输出所有事件、时长、最终状态及统计。
- `shots.cjs` 接收 Playwright Page、以斜线结尾的 Vite 根地址和截图回调。用独立浏览器上下文，以免影响用户设置。它用固定球形和手动设置的镜头做渲染对照。蓝球挪到侧面，避免测试球路被遮挡。
- `benchmark.cjs` 使用相同参数中的前两个，预热后跑三轮各 120 秒的 1080p、高档、常规背景脚本。输出依次为帧调度平均频率、帧间隔 P95 和 P99 毫秒数，再按固定瞄准、动态阴影、绕台和看台分列。它测量浏览器 requestAnimationFrame，不能推导整局联机、AI 计算、设备温度或输入延迟。
- `tests/productionArt.spec.ts` 检查 GLB 解析、形态范围、机位几何、场馆索引和两种桌子各六个袋口的滚落流程。角色和裁判按场馆背景、视线与空间条件显示。切换到静态背景会移除赛场布景。长台架杆器属于沉浸镜头的显示辅助，不会影响球路。

## 资源管理

只提交构建脚本与游戏实际使用的文件。参考视频、录屏、个人路径、.blend 临时备份和测试存档不随站点发布。现有手架、握杆及程序桌腿保留为资源失败时的回退模型。旧版回退基线为 aedcd7c，发布回退应单独审查后再执行。