# 方寸台球人物素材

游戏内球员、裁判、第一人称手架和观众鼓掌手势来自 MakeHuman Community 以 CC0 发布的图形素材。人物为虚构通用角色。未使用真实球员肖像或视频中的模型。

- [MakeHuman 图形素材许可](https://static.makehumancommunity.org/about/license.html)
- [MPFB 数据及许可](https://github.com/makehumancommunity/mpfb2/blob/113dd36d0fc07068651ce4a9b12e9afd437e0f8e/LICENSE.md)。使用 HM08 基础网格、成年及老年男性形态数据与标准权重表。
- [系统素材包](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html)。使用 male_elegantsuit01、young_asian_male、middleage_caucasian_male、young_caucasian_male、short01、short02、short04、eyebrow003、high-poly、brown。原素材作者包括 Data Collection AB、Joel Palmius 和 Jonas Hauquier。

## 生成流程

游戏直接加载本目录已生成的 GLB、WebP 和鼓掌手势几何数据。素材转换工具不属于网页依赖。

1. 检出上述 MPFB 提交，保留 src/mpfb/data 下的 3dobjs、targets/macrodetails 和 rigs/standard。把系统素材包中的 clothes、skins、hair、eyes、eyebrows 放在检出目录根部。
2. 在游戏仓库运行 `python tools/build_cast.py <素材目录>`，需要 NumPy 和 SciPy。脚本按衣物权重贴合人体，导出着装人物和两种手势，并写入可见区域的 UV 数据。
3. 运行 `node tools/pack_cast.cjs <素材目录>`，需要可从 Node 加载的 playwright-core 与 Chrome。仅将脸、颈和双手的皮肤 UV 选区打包到纹理中。
4. 两个命令分别加上 `--official` 参数，依次生成人物、白手套开合形态、第一人称举手致意的 `salute.glb`、低精度拍手手势和独立裁判贴图。另加 `--visitor` 代替 `--official` 可生成对手的独立脸型、发型和贴图。每次运行建模脚本后应先打包该角色的贴图，再生成下一角色。

看台的 `stands.webp` 由 OpenAI 图像生成工具生成的 4×4 虚构成年人透明头像图集转码而成。每位观众单独使用有曲面的座位模型和独立的立体手部网格。

第一视角手架使用 `tools/art/build.py` 的 `--bridge-only` 选项单独生成。低杆展指、贴库支撑、高架、扎杆和松指收手的形态由 `strokePose.ts` 根据杆身高度和动作时间混合。
