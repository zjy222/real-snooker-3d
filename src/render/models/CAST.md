# 方寸台球人物素材

游戏内球员、裁判、第一人称手架和远景观众来自 MakeHuman Community 以 CC0 发布的图形素材。人物为虚构通用角色。未使用真实球员肖像或视频中的模型。

- [MakeHuman 图形素材许可](https://static.makehumancommunity.org/about/license.html)
- [MPFB 数据及许可](https://github.com/makehumancommunity/mpfb2/blob/113dd36d0fc07068651ce4a9b12e9afd437e0f8e/LICENSE.md)。使用 HM08 基础网格、成年男性形态数据与标准权重表。
- [系统素材包](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html)。使用 male_elegantsuit01、young_asian_male、short01、eyebrow003、high-poly、brown。原素材作者包括 Data Collection AB、Joel Palmius 和 Jonas Hauquier。

## 生成流程

游戏直接加载本目录已生成的 GLB、WebP 和观众几何数据。素材转换工具不属于网页依赖。

1. 检出上述 MPFB 提交，保留 src/mpfb/data 下的 3dobjs、targets/macrodetails 和 rigs/standard。把系统素材包中的 clothes、skins、hair、eyes、eyebrows 放在检出目录根部。
2. 在游戏仓库运行 `python tools/build_cast.py <素材目录>`，需要 NumPy 和 SciPy。脚本按衣物权重贴合人体，导出着装人物和两种手势，并写入可见区域的 UV 数据。
3. 运行 `node tools/pack_cast.cjs <素材目录>`，需要可从 Node 加载的 playwright-core 与 Chrome。仅将脸、颈和双手的皮肤 UV 选区打包到纹理中。
