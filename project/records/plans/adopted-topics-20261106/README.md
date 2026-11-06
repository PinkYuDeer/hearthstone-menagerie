# 主站应用已采纳议题（2026-11-06）

按[新动物上线规则](../../../docs/testing/new-animal-checklist.md)与[通用清单模板](../../templates/new-animal-checklist.md)推进；四道用户门（规则、臭鼬、素材、实战）未过不得编码上线或改 applied。

## 范围

数据来源：主站 `data/rooms.json.sqlite` 只读查询 `discussion_topics.status = 'accepted'`（2026-11-06）。排除 HDT插件（86baa3c6）、动物阵营（e0b4207d）。beta 内测动物不调整，主站规则移植另行安排。

| 议题 | 类型 | 标题 | 作者 | rev | 记录 |
|---|---|---|---|---|---|
| 7c0260fd | 新动物 | 蜣螂·酒馆清道夫 | MMM#5212 | 2 | [蜣螂](dung-beetle.md) |
| 7a28cb2a | 新动物 | 考拉·沉睡 | TheViolinGuy#5127 | 2 | [考拉](koala.md) |
| ca2f0028 | 新动物 | 犀牛·铁皮铁甲 | 大嘟丨落叶#5558 | 3 | [犀牛](rhino.md) |
| 8245bf08 | 新动物 | 变色龙·伪装 | 目不转睛啊#5537 | 4 | [变色龙](chameleon.md) |
| 65d295b5 | 新动物 | 电鳗·麻痹 | 岚田#5941 | 2 | [电鳗](eel.md) |
| fffc3123 | 新动物 | 百灵鸟·吟唱 | 大嘟丨落叶#5558 | 17 | [百灵鸟](lark.md) |
| 3d9ccfa8 | 调整 16 | 苍鹰：可选高于或低于 | 木意#51658 | 3 | [调整与成就](changes-and-achievement.md) |
| 35be5f2f | 调整 27 | 狗：提高得分门槛 | PinkYuDeer#5929 | 2 | [调整与成就](changes-and-achievement.md) |
| 049a7d9c | 成就 | 八面落尘 | 脆之弱#5617 | 2 | [调整与成就](changes-and-achievement.md) |

## 门状态

| 项 | 规则门 | 臭鼬门 | 素材门 | 实战门 |
|---|---|---|---|---|
| 6 只新动物 | 已确认（2026-11-06） | 已确认（2026-11-06） | 待用户选定（[候选](photo-candidates.md)） | 未开始 |
| 苍鹰、狗调整 | 已确认（2026-11-06） | 已确认（2026-11-06） | 不适用 | 未开始 |
| 八面落尘 | 已确认（2026-11-06） | 不适用 | 不适用 | 未开始 |

## 技术前提（实现时执行，非用户问题）

- 新规则版本 1014；新动物按实现顺序逐只追加编号 29 百灵鸟、30 犀牛、31 考拉、32 蜣螂、33 电鳗、34 变色龙（避免未实现动物进入选角），上帝席位随 `GOD_ROLE_ID` 后移，历史数字按 `historical-rules-versions` 映射，不改已归档局。
- `ROLE_NAMES`、`dist/js/roles.js`（`ZOO_ROLES`/`ZOO_TIMINGS`/`ZOO_RELEASES`）、`PASSIVE_ROLE_IDS`、教程/演示/测试视角同步；应用迁移仿 `lib/migrations/accepted-birds.mjs` 精确匹配议题元数据，幂等改 applied。
- 默认以议题正文为准；未采纳留言列为待确认，仅经用户选定后并入（如蜣螂采用作者回复版）。
- 标“按先例默认”的少数细节（考拉与兔子、变色龙统计、百灵鸟上帝目标、八面落尘乌龟/熊）沿用既有动物先例，用户可随时推翻。
