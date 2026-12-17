# 斯诺克实录混音 v2.1

v2.1 只重混了开头 1.44 秒的九个正常出杆片段。用较柔和的实际出杆声作底，叠加赛场触球瞬间与很短的擦粉声，减弱持续的高频敲击感。重杆的起音比轻推更清楚。球碰球、滑杆、撞库、落袋和滚球沿用 v2 的音频数据。

[impacts.wav](./impacts.wav) 将斯诺克赛场和其他台球录音混在一起。来源均在 Freesound 标注为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。使用公开 HQ MP3 预览剪辑，输出单声道 48 kHz、16 位 PCM。转成 WAV 便于按时间切片播放，无法恢复原始录音已经丢失的频率。

## 录音和处理方式

- huubjeroen 的 [snooker.wav](https://freesound.org/people/huubjeroen/sounds/218168/) 是欧洲巡回赛现场录音。选用[公开预览](https://cdn.freesound.org/previews/218/218168_190760-hq.mp3)中的击球、球撞球、进袋和台面滚动片段。
- harrisonlace 的 [Billiards Cue Strike x 3](https://freesound.org/people/harrisonlace/sounds/886454/) 提供约 0.39、2.93 和 4.81 秒的碰撞声。分离起音，与赛场片段叠加，按力度调整高频和动态。滑杆还保留了 0.10、2.58 和 4.18 秒附近的杆声。
- Za-Games 的 [billiard ball clack](https://freesound.org/people/Za-Games/sounds/539854/) 补充球体撞击瞬间的清脆声和球堆接触层。
- mccarthy@bedmas.com 的 [pool-ball-bounce-off-rail.wav](https://freesound.org/people/mccarthy%40bedmas.com/sounds/42364/) 提供撞库声，与 harrisonlace 录音约 0.79 秒处的低频响应混合。
- AmberdeMeillon 的 [Pool_Table_Ball_Hit_Sink.WAV](https://freesound.org/people/AmberdeMeillon/sounds/443066/)、[Pool_Table_Ball_Hit.WAV](https://freesound.org/people/AmberdeMeillon/sounds/443067/) 和 [Pool_Table_Break.WAV](https://freesound.org/people/AmberdeMeillon/sounds/443052/) 分别提供约 3.77、4.86 和 4.21 秒的杆头触球片段。第一条还提供约 4.28 和 4.44 秒的进袋片段。
- Caitlin_100 的 [Adding chalk to a snooker cue](https://freesound.org/people/Caitlin_100/sounds/365477/) 提供摩擦声，混入正常出杆、滑杆和袋口擦碰。

## 采样索引

前 6.24 秒为 13 组短音效，每组三段，每段 160 毫秒。下表列出前七组使用的赛场录音时间点，单位为秒。轻、中、重按听感、瞬态强度和频谱分组，原录音没有实测球速。速度区间用于游戏内匹配。

| 类别 | 游戏中的触发条件 | 片段一 | 片段二 | 片段三 |
| --- | --- | ---: | ---: | ---: |
| 轻杆 | 杆速 < 0.8 m/s | 116.709 | 228.989 | 213.646 |
| 中杆 | 杆速 0.8 至 < 2.25 m/s | 35.378 | 306.833 | 11.207 |
| 强杆 | 杆速 ≥ 2.25 m/s | 183.108 | 284.066 | 342.672 |
| 轻碰 | 法向接近速度 < 0.48 m/s | 38.529 | 118.199 | 171.787 |
| 中碰 | 法向接近速度 0.48 至 < 1.8 m/s | 117.089 | 171.186 | 214.358 |
| 强碰 | 法向接近速度 ≥ 1.8 m/s | 36.542 | 183.905 | 385.008 |
| 球堆 | 多个几乎同时发生的强接触 | 12.033 | 105.278 | 48.317 |

接着依次是撞库、袋角、袋口、皮壁、落网和滑杆。袋角将碰库与球撞球的短音混合。落袋从比赛约 57.2 和 75.2 秒开始的连续声音中分离，配合其他落袋素材和摩擦声，由动画分别触发皮壁和落网。滑杆由擦粉、杆头与球体瞬态构成。以上细分阶段为拟音，录音时没有对每个部位单独收音。

最后 1.28 秒是滚球循环，使用赛场约 35.59、384.19、284.30 秒起的球在台面运动期间的声音，带通滤波并交叉淡化。该段包含场馆底噪。游戏按球速控制循环播放速度、滤波和音量，悬空球不参与。

## 加载与验证

游戏只读取随版本打包的 WAV。首次后台解码失败后，下次解锁音频会跳过旧缓存，用实际播放设备的 AudioContext 重新解码。校验时长可识别误返回的旧版 3.36 秒采样。仍然失败时，设置中显示“合成音效”，可点击“重新加载实录”。成功时显示“实录混音 v2.1”，点击“试听”可依次听轻推、中杆碰库和强杆进袋。

用前 20 毫秒、960 个采样点的矩形窗计算中碰三段的 6–10 kHz 能量占比，约为 8.3%、5.5%、8.6%。此值来自混音文件，最终听感还受播放增益、滤波、动态压缩和用户设备影响。
