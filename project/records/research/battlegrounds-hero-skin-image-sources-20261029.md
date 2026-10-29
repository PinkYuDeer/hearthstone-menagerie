# 酒馆战棋英雄皮肤图片来源调查

核对日期：2026-10-29，America/Los_Angeles。范围为用户截图中的英雄肖像及皮肤；棋盘、打击特效、表情和动画不在本次全量性判断内。

## 结论

网站接入建议以 HearthstoneJSON 维护中文皮肤目录、稳定 cardId，并优先评估其 `heroes/latest` 现成无文字拱形头像；HS BG Cards 可提供带英文名的现成头像。首次只核对了 HearthstoneJSON 的原画与完整卡面，后续追加调查找到了专用 heroes 路径，见下方补充。Wiki 适合人工核对，但本次访问受限。

本次只调查来源、抽查图片并保存证据，没有接入网站、批量下载全库或发布页面。

## 1. HearthstoneJSON：目录与原画主来源

- [完整中文卡表](https://api.hearthstonejson.com/v1/latest/zhCN/cards.json)。必须用 `cards.json`，不能用仅含可收集卡牌的 `cards.collectible.json`。
- [卡表说明](https://hearthstonejson.com/docs/cards.html)、[字段类型](https://github.com/HearthSim/hearthstonejson-client/blob/main/index.d.ts)、[图片接口说明](https://hearthstonejson.com/docs/images.html)。
- 本次 GET 200：36,390 条卡牌；响应 Last-Modified 为 2026-10-14 01:19:53 GMT，SHA256 为 `7c9d0321b22bef8d9c4e67397c7b8110aac149164a95dd554118f9b6dc638299`。
- `type === 'HERO'` 且有 `battlegroundsSkinParentId`：654 条外观。其中 parentDbfId 57110（鲍勃）对应酒保 51 条，排除后英雄皮肤 603 条，涉及 109 个英雄父项；父项均能在同卡表解析。
- 这是该次上游快照的目录统计，不代表已验证当前客户端全部已发布皮肤，也不代表逐图验证了 603 张图片可用。

建议的筛选和关联：

```js
const byDbfId = new Map(cards.map(card => [card.dbfId, card]));
const heroSkins = cards.filter(card =>
  card.type === 'HERO' &&
  card.battlegroundsSkinParentId &&
  card.battlegroundsSkinParentId !== 57110
);
// skin.id 是图片使用的 cardId；父关联的数值是 dbfId。
const baseHero = byDbfId.get(skin.battlegroundsSkinParentId);
const artUrl = `https://art.hearthstonejson.com/v1/512x/${skin.id}.webp`;
```

不可从皮肤文件名截断推导基础英雄。例如 `BG26_HERO_100_SKIN_A`（摇滚之王）的父项实际是 `BG25_HERO_105`（乐队经理精英牛头人酋长）。默认英雄要另外纳入，不能只使用皮肤清单。

图片类型实测：

- [512px WebP 原画](https://art.hearthstonejson.com/v1/512x/BG25_HERO_105_SKIN_A.webp)：GET 200，34,356 字节，方形无框插画；可用于网站自定义裁切和外框。
- [中文完整卡面 PNG](https://art.hearthstonejson.com/v1/render/latest/zhCN/512x/BG25_HERO_105_SKIN_A.png)：GET 200，465,334 字节；实图带 0 费、中文名称、稀有度宝石和空白描述区，**不等同于截图的简洁拱形头像**。
- HearthstoneJSON 图片文档提供 `256x`、`512x` JPG/WebP，以及 `orig/{cardId}.png` 无损原图；本次未抽查 orig。

HearthstoneJSON 请求高流量网站避免直接嵌入其图片，建议自行托管；商用用途请联系 HearthSim。网站的 CC0 声明不等于暴雪游戏美术版权被转让。

### 追加：现成无文字拱形头像（2026-10-29）

HearthstoneJSON 还提供 `https://art.hearthstonejson.com/v1/heroes/latest/{256x|512x}/{cardId}.png`。该路径在 [Hearthstone Deck Tracker 一手源码](https://github.com/HearthSim/Hearthstone-Deck-Tracker/blob/master/Hearthstone%20Deck%20Tracker/Utility/Assets/AssetDownloaders.cs)中作为英雄头像下载地址使用；[HSReplay Tickatus 页](https://hsreplay.net/battlegrounds/heroes/67356/tickatus)也使用512px版本。它与 `render/latest/{locale}/...` 完整卡面不同。

- 稀有「日光浴阿凯」：[512px原图](https://art.hearthstonejson.com/v1/heroes/latest/512x/TB_BaconShop_HERO_16_SKIN_A.png)，dbfId 75166，322,341字节。
- 史诗「板凳队员阿凯」：[512px原图](https://art.hearthstonejson.com/v1/heroes/latest/512x/TB_BaconShop_HERO_16_SKIN_E.png)，dbfId 99059，328,494字节。
- 传说「学习中的阿凯」：[512px原图](https://art.hearthstonejson.com/v1/heroes/latest/512x/TB_BaconShop_HERO_16_SKIN_F.png)，dbfId 102495，316,050字节。
- 截图同款「火热牛头人酋长」：[512px原图](https://art.hearthstonejson.com/v1/heroes/latest/512x/BG25_HERO_105_SKIN_A.png)，dbfId 103799，332,706字节。

四张512px图片均GET200、512×543、RGBA PNG，边角alpha为0；逐张目视确认有完整拱形框且无图内文字。前三张256px版本也均GET200、256×272，约99–103KB；未在本次修改或重绘原始图片。稀有度取卡表，三个阿凯示例均银灰外圈与紫色内框，不能按边框颜色推断稀有度。仅抽查这些样图，不宣称603张均已逐图验收。

追加牛头人三款对照：默认 `BG25_HERO_105`（307,770字节）与摇滚之王 `BG26_HERO_100_SKIN_A`（339,321字节）512px头像均GET200、512×543，复用已验证的火热样图；三款256px预览也均GET200、256×272。逐张目视为默认/摇滚之王银灰外圈、火热金外圈，与用户最初截图中摇滚之王金框/火热银框不同；不能把本源的外框当作游戏中实际框色证明。原始样图和校验清单 `etc-three-portrait-checks.json` 保存在同一证据目录，未修改图像、网站或服务。

追加「炽蓝仙野的伊瑟拉」`TB_BaconShop_HERO_53_SKIN_F`（dbfId 120885、333,381字节）与「魔力守护者伊莉斯」`TB_BaconShop_HERO_42_SKIN_D`（dbfId 89702、330,879字节）：heroes 512px原图均GET200、512×543，已逐张目视确认无文字拱形头像，均为银灰外圈与紫色内框。原始PNG及 `ysera-elise-portrait-checks.json` 保存在同一证据目录；只展示样图，未接入网站。

## 2. HS BG Cards：现成拱形头像与皮肤关联

- [公开 API 文档](https://hsbg.cards/api-docs)。皮肤接口不需密钥；文档注明匿名每 IP 每分钟 120 次请求，支持 CORS。
- [牛头人酋长皮肤接口](https://hsbg.cards/api/v1/cards/101345/skins)实测 GET 200，返回基础英雄及 5 条皮肤，各条有 `cardId`、`baseHeroCardId`、`image` 和稀有度等字段。
- [火热牛头人酋长头像](https://hsbg.cards/cards/production/thumbs/full/heroes/103799-burning-tauren-chieftain.webp)实测 GET 200，37,706 字节。视觉核对为透明背景的拱形头像，但底部印有英文名称，与截图无文字版本存在差异。
- 对默认、火热、舞龙、魔王经理、L800、摇滚之王共 6 个图片 URL 做 HEAD，全部 200/image-webp；仅火热图片进一步下载并目视核对。未验证其他英雄的全量覆盖，也未把某个成功例子当作服务长期稳定性保证。
- 批量目录可按文档使用 `GET /api/v1/cards?pool=all&cardType=hero&limit=200&offset=0` 翻页，再逐英雄请求 `/skins`；图片地址使用返回值解析，不自行拼 slug。本次未执行全量爬取。

网站可用中文卡表与这里的 `cardId` 对齐名称；若要求图内也无英文，可用上一节已实测的 HearthstoneJSON heroes 无文字现成头像。公开接口可用不代表美术可以任意商业分发。

追加实测：阿凯皮肤接口返回三类示例的英文名和WebP地址，三张均GET200、512×512，约37–41KB，逐张目视确认含英文名称；`locale=zh_CN` 与 `locale=zhCN` 两种请求和默认请求的响应SHA256完全一致，未找到已验证的中文或无文字HS BG Cards图片参数。公开文档提及的旧PNG接口本次实际返回410 `png_removed`，以实测为准，不继续推荐旧PNG归档。无文字PNG来源是HearthstoneJSON，与HS BG Cards来源分别注明。

## 3. Wiki：人工找图和补缺

- [Hearthstone Wiki 原画画廊](https://hearthstone.wiki.gg/wiki/Battlegrounds/Gallery/Others)在搜索索引中明确覆盖英雄、英雄皮肤和酒保等；页面直读返回 403，未取得本次可验证的图片原文件链接。
- [中文灰机 Wiki 英雄页候选入口](https://hearthstone.huijiwiki.com/wiki/酒馆战棋/乐队经理精英牛头人酋长)直接请求返回 403。截图的链接文字与该类中文页面相符，但未验证截图来自该页。
- 本次未绕过站点访问限制，不将 Wiki 记为已验证的批量接入源。

## 4. 暴雪官方 API 与展示条件

- [官方 API 文档](https://community.developer.battle.net/documentation/hearthstone/game-data-apis)、[模式说明](https://community.developer.battle.net/documentation/hearthstone/guides/game-modes)。实际内容 JSON 可在相同站点的 `/api/pages/content/documentation/hearthstone/game-data-apis.json` 及 `/api/pages/content/documentation/hearthstone/guides/game-modes.json` 读取。
- 文档资源为 Cards、Card Backs、Decks、Metadata；战棋英雄使用 `GET /hearthstone/cards?gameMode=battlegrounds&tier=hero`。公开文档未承诺完整酒馆英雄皮肤枚举，不能作为全部皮肤的唯一来源；佣兵 skin 参数不适用于此处。
- [Blizzard Legal FAQ](https://www.blizzard.com/de-de/legal/c1ae32ac-7ff9-4ac3-a03b-fc04b8697010/blizzard-legal-faq)涉及个人、非商业展示及版权通知条件；[开发者 API 条款](https://www.blizzard.com/ko-kr/legal/a2989b50-5f16-43b1-abec-2ae17cc09dd6/blizzard-developer-api-terms-of-use)另有数据用途、来源标注及不得暗示官方背书等条件。不能将接口免费理解为网站所有经营用途均获授权。

## 后续接入建议

以 `cardId` 作为皮肤键，保留父 dbfId、中文名、来源、校验时间和本地图片路径；固定卡表快照，定期比对新增项。按需下载并验证内容类型与图片尺寸，缺图保留占位。网站优先评估heroes无文字头像，再于图片外显示中文名；原画、现成头像、完整卡面分开使用。若要求“全部”，接入验收须再对目录逐图核验，并与当前客户端版本和已发布名单对账。

原始证据：共享 `zoo-work/evidence/bg-hero-skin-sources-20261029/` 下的 `catalog-audit.json`、`hsbg-etc-skins.json`、`image-checks.json`、`six-portrait-head-checks.json` 及三张目视样图。未保存完整上游卡表副本。

追加证据：同目录 `hsbg-afkay-skins.json`、`three-rarities.json`、`hsbg-locale-checks.json`、`hsbg-png-archive-checks.json`、`no-text-hero-image-checks.json` 及三张HSBG样图、四张heroes 512px样图和三张256px预览原图。

记录改动后的标准 `npm run test:smoke`：32/32文件、424/424测试通过、零跳过，14.407秒；未运行全量。日志为上述证据目录 `smoke.log`，结构化结果在 `zoo-work/logs/optimization/smoke-2026-10-29T07-47-57-404Z.json`。该回归结果不替代上游全量图片验收。

追加三级样图及heroes路径后再次标准smoke：32/32文件、424/424、零跳过，14.020秒；日志 `smoke-three-rarities.log`，结构化结果 `zoo-work/logs/optimization/smoke-2026-10-29T07-57-42-879Z.json`。未运行全量，未修改网站或服务。
