# 酒馆战棋英雄皮肤图片来源调查

核对日期：2026-10-29，America/Los_Angeles。范围为用户截图中的英雄肖像及皮肤；棋盘、打击特效、表情和动画不在本次全量性判断内。

## 结论

网站接入建议以 HearthstoneJSON 维护中文皮肤目录、稳定 cardId 和原画，按需要使用自行制作的展示框；需要现成拱形头像时，可评估 HS BG Cards 的皮肤图片。Wiki 适合人工核对，但本次访问受限，未确认可批量取得截图完全相同的无文字头像。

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

## 2. HS BG Cards：现成拱形头像与皮肤关联

- [公开 API 文档](https://hsbg.cards/api-docs)。皮肤接口不需密钥；文档注明匿名每 IP 每分钟 120 次请求，支持 CORS。
- [牛头人酋长皮肤接口](https://hsbg.cards/api/v1/cards/101345/skins)实测 GET 200，返回基础英雄及 5 条皮肤，各条有 `cardId`、`baseHeroCardId`、`image` 和稀有度等字段。
- [火热牛头人酋长头像](https://hsbg.cards/cards/production/thumbs/full/heroes/103799-burning-tauren-chieftain.webp)实测 GET 200，37,706 字节。视觉核对为透明背景的拱形头像，但底部印有英文名称，与截图无文字版本存在差异。
- 对默认、火热、舞龙、魔王经理、L800、摇滚之王共 6 个图片 URL 做 HEAD，全部 200/image-webp；仅火热图片进一步下载并目视核对。未验证其他英雄的全量覆盖，也未把某个成功例子当作服务长期稳定性保证。
- 批量目录可按文档使用 `GET /api/v1/cards?pool=all&cardType=hero&limit=200&offset=0` 翻页，再逐英雄请求 `/skins`；图片地址使用返回值解析，不自行拼 slug。本次未执行全量爬取。

网站可用中文卡表与这里的 `cardId` 对齐名称；若要求图内也无英文，应改用原画和独立边框，或另行核对 Wiki 的无文字原图。公开接口可用不代表美术可以任意商业分发。

## 3. Wiki：人工找图和补缺

- [Hearthstone Wiki 原画画廊](https://hearthstone.wiki.gg/wiki/Battlegrounds/Gallery/Others)在搜索索引中明确覆盖英雄、英雄皮肤和酒保等；页面直读返回 403，未取得本次可验证的图片原文件链接。
- [中文灰机 Wiki 英雄页候选入口](https://hearthstone.huijiwiki.com/wiki/酒馆战棋/乐队经理精英牛头人酋长)直接请求返回 403。截图的链接文字与该类中文页面相符，但未验证截图来自该页。
- 本次未绕过站点访问限制，不将 Wiki 记为已验证的批量接入源。

## 4. 暴雪官方 API 与展示条件

- [官方 API 文档](https://community.developer.battle.net/documentation/hearthstone/game-data-apis)、[模式说明](https://community.developer.battle.net/documentation/hearthstone/guides/game-modes)。实际内容 JSON 可在相同站点的 `/api/pages/content/documentation/hearthstone/game-data-apis.json` 及 `/api/pages/content/documentation/hearthstone/guides/game-modes.json` 读取。
- 文档资源为 Cards、Card Backs、Decks、Metadata；战棋英雄使用 `GET /hearthstone/cards?gameMode=battlegrounds&tier=hero`。公开文档未承诺完整酒馆英雄皮肤枚举，不能作为全部皮肤的唯一来源；佣兵 skin 参数不适用于此处。
- [Blizzard Legal FAQ](https://www.blizzard.com/de-de/legal/c1ae32ac-7ff9-4ac3-a03b-fc04b8697010/blizzard-legal-faq)涉及个人、非商业展示及版权通知条件；[开发者 API 条款](https://www.blizzard.com/ko-kr/legal/a2989b50-5f16-43b1-abec-2ae17cc09dd6/blizzard-developer-api-terms-of-use)另有数据用途、来源标注及不得暗示官方背书等条件。不能将接口免费理解为网站所有经营用途均获授权。

## 后续接入建议

以 `cardId` 作为皮肤键，保留父 dbfId、中文名、来源、校验时间和本地图片路径；固定卡表快照，定期比对新增项。按需下载并验证内容类型与图片尺寸，缺图保留占位。原画、现成头像、完整卡面分开使用，避免把卡面 PNG 直接当截图中的头像。若要求“全部”，接入验收须再对目录逐图核验，并与当前客户端版本和已发布名单对账。

原始证据：共享 `zoo-work/evidence/bg-hero-skin-sources-20261029/` 下的 `catalog-audit.json`、`hsbg-etc-skins.json`、`image-checks.json`、`six-portrait-head-checks.json` 及三张目视样图。未保存完整上游卡表副本。

记录改动后的标准 `npm run test:smoke`：32/32文件、424/424测试通过、零跳过，14.407秒；未运行全量。日志为上述证据目录 `smoke.log`，结构化结果在 `zoo-work/logs/optimization/smoke-2026-10-29T07-47-57-404Z.json`。该回归结果不替代上游全量图片验收。
