# 炉石局中 UI 原始资源调查

用户提供两张截图，指定五项素材。只调查、提取和展示，不修改网站、游戏、服务或数据库。

## 已确认结果

- 图1玩家情报面板：`Battlegrounds_Leaderboard_LongBacker`，1024×1024 RGBA。原图左半为竖向羊皮纸，右半为空透明区；四角折痕、双层边框、十字分隔和三条交叉剑战绩底纹均与截图目视吻合。英雄、文字、数值和历史头像为另叠内容。
- 图1三连：`Default_T_Leaderboard_Frame_Texture`，1024×1024图集的右上叠卡黄色箭头。图2气泡内的符号也是此图案。数字`0`为上层文字；`Bacon_TripleUpgradeArrow`和HDT的蓝箭头版本均不是截图指定素材。
- 图1连胜：同一`Default_T_Leaderboard_Frame_Texture`右侧黄色箭头下方的红色外焰、黄色火心。数字`0`为上层文字。`BaconLeaderboardIcons`中的扁平火焰不是这张截图的图标。
- 图1入血爆炸底：`BloodSplatC`，512×512 RGBA。红橙色尖角、黄色中心与截图目视吻合；不含`-2`数字。`BloodSplatA`是金黄色版本，不能代替截图的红橙版本。
- 图2空白气泡：`EmoteUI_Bubble_L`，264×155 RGBA，左侧中部弯尾、米白纹理与截图吻合，原始素材内没有三连图标。

截图包含缩放、透视及游戏渲染；上述结论为素材形状和纹理的目视匹配，不宣称与截图逐像素一致。主Agent和独立子Agent均已目视核对五项。

## 客户端来源与复现

本机只读来源：`C:/Program Files (x86)/Hearthstone/Data/Win/`。调查日期2026-10-29（America/Los_Angeles）；未断言本机缓存是当前发行客户端的全部资源。

原始bundle及对象：

- 面板：`initial_base_global-8411aad9-texture-21.unity3d`，Texture2D pathId `-9100503740305234332`。
- 三连/连胜图集：`essential_base_global-texture-0.unity3d`，Texture2D pathId `-7195958715749675318`。
- 伤害底：`essential_base_global-texture-1.unity3d`，Texture2D pathId `-3051196743361244397`。
- 气泡：`initial_base_global-c05a2d0e-texture-0.unity3d`，Sprite pathId `497041415090252244`。

使用UnityPy 1.25.4解码；`asset_manifest.unity3d`明确给出Unity引擎版本`6000.3.11f1`，用于填写纹理bundle被清空的版本字段。此版本是引擎版本，不是炉石版本。初次未设置fallback的索引得到0项，随后纠正并重新完整索引：399个initial纹理bundle得到17194个Texture2D/Sprite，0错误；72个essential/基础assets文件得到1700项，0错误。未修改游戏资产。

原始提取图、源bundle/PNG SHA256、对象清单和可复现脚本保存于共享证据目录：

`../zoo-work/evidence/bg-ui-assets-20261029/`

- `client/`：四张解码原始PNG，三连与连胜共用一张图集。
- `public/EmoteUI_Bubble_L.png`：公开版本气泡原字节。
- `selected-assets.json`：四个对象的bundle、pathId、尺寸、透明范围、PNG及bundle摘要。
- `requested-assets-preview.png`：五项对照，面板仅去透明空边预览，三连/火焰仅作原图集区域裁切，原始PNG保持完整。
- `export-selected.py`：按已核对对象重新解码并校验源bundle摘要的脚本。

三连/连胜原图集的Alpha全为255，不能把右上彩色区直接裁成带透明背景的独立图标；本轮仅交付完整原图集和明确标注的带底色预览，未绘制、生成或冒充透明成品。面板、伤害底及气泡均有原始透明通道。

## 公开来源交叉核对

- [Wiki空白气泡原图](https://hearthstone.wiki.gg/images/5/5b/EmoteUI_Bubble_L.png)：GET200，264×155，20815字节，SHA256 `32cec65ba0dcd96022b944e142f797434e1241240225725b20f1d16b05f5ca76`。
- [Wiki战棋精灵分类](https://hearthstone.wiki.gg/wiki/Category:Battlegrounds_sprites)的搜索索引包含气泡名称和尺寸；页面直读403，图片可200，不将页面访问计为成功。
- 客户端与公开气泡版本尺寸和Alpha逐像素完全一致。40920像素中4470个RGBA不同，其中4409个为全透明像素，61个可见像素RGB不同；黑白底合成仅57像素不同、最大通道差8。为轮廓相同的两份素材，不能记为像素完全相同，也不能仅凭结果确定差异产生原因。
- [HDT蓝箭头三连](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/master/Hearthstone%20Deck%20Tracker/Resources/triple.png)和[Firestone金黄伤害底](https://static.zerotoheroes.com/hearthstone/asset/coliseum/images/icon_damage.png)已核对不匹配指定颜色，未作为目标交付；[Firestone使用源码](https://github.com/Zero-to-Heroes/firestone/blob/master/libs/replay/coliseum/src/lib/components/game/card/damage.component.ts)。

## 验收

- [x] 五项素材定位、原图解码、主Agent及独立Agent目视核对。
- [x] 区分透明原图、图集、数字文字叠层和不匹配备选。
- [x] 保存原图、摘要与复现步骤；没有页面接入、服务重启或数据库修改。
- [x] `export-selected.py --verify-only`重新解码四张PNG，源bundle摘要、对象名、尺寸、PNG摘要与RGBA像素均通过。
- [x] 文档改动后的标准`npm run test:smoke`：32/32文件、424/424用例、零跳过，14.548秒；未运行全量。日志`../zoo-work/logs/research/bg-ui-assets-20261029/smoke-2026-10-29T11-41-09-797Z.{json,tap}`。
- [x] 清理不匹配候选和一次性索引/脚本，保留四张客户端原图、公开气泡、用户参考图、摘要、预览与复现脚本；仅审核本轮两份记录，提交push见Git。
