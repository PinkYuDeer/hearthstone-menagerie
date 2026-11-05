# 卡数据来源与更新参考

本页保留已确认的数据来源和授权边界。以下更新命令来自整理基点 `3503ae84faa0d55e6f60ed98449b91fd8df312ef`；未搬脚本按待办 S 评估、旧测试按待办 T 重写，命令不代表当前可运行入口。


采集器内嵌 `src/main/companion/Collector/Core/Data/CardNames.zhCN.json`，用于把日志中已揭示的卡牌 ID 转为简体中文名称。它包括全库卡牌、酒馆战棋随从、金色版本、英雄、衍生物和非收藏卡；它不能读取日志中未揭示的隐藏卡牌，也不能提供玩家昵称。

本次数据于 2026-10-12 获取，固定为 Hearthstone build **253932**，语言 **zhCN**，来源 `cards.json` 有 **36,022** 条记录。JSON 中保存固定源 URL、原始文件 SHA-256 和条数，运行时使用 ID 名称映射，不联网下载。

- 固定来源：[HearthstoneJSON build 253932 zhCN cards.json](https://api.hearthstonejson.com/v1/253932/zhCN/cards.json)
- 项目说明：[HearthstoneJSON](https://hearthstonejson.com/)
- 原始文件 SHA-256：`41d3047f6c8b43c36b21a4bc76a34eeeb5c949cd27d088cf7709356fe4db6b6e`

HearthstoneJSON 由 HearthSim 维护，数据自动转换自炉石客户端文件。其网站标注网站内容采用 CC0，同时明确标注 **JSON 所含游戏数据 Copyright © Blizzard Entertainment — All Rights Reserved**。网站的 CC0 不应被当作 Blizzard 游戏数据的许可。本程序保留卡牌 ID、名称，以及下面所述黑暗之赐说明和关键词子集，不复制 HearthstoneJSON 项目代码或图像；游戏数据和相关权利仍属于其权利人。

开发时更新：

```powershell
python scripts/companion/update-card-names.py --build 253932
```

更新采用显式固定版本，避免应用每次启动下载或者名称在历史记录间无提示变动。可用 `--input <cards.json>` 从已下载的完整源文件生成。未知 ID 返回空值，由调用方保留原始 ID，不猜测名称。

## 黑暗之赐效果定义

`Data/CardDefinitions.zhCN.json` 从相同 build 253932、相同 SHA-256 的已下载源文件提取 115 条黑暗之赐、对应附魔和相关按钮定义，保存说明文本、`mechanics` 和 `referencedTags`。说明去除 HTML 标签；无法由静态数据解出的 `#ALT` 等运行时占位符仍保留原值。

`CardDefinitionCatalog.ResolveText(cardId)` 提供固定版本说明，`ResolveMechanics(cardId)` 提供定义的关键词。`referencedTags` 只表示文本提到的词条，例如“触发战吼”不能说明该随从获得了战吼。定义不证明效果已实际施加；只有日志中揭示的 `DARK_GIFT_ENTITY` 或其他可验证实体链接才能把定义关联到随从，真实属性变化仍从日志还原。不包含客户端未揭示的效果。

```powershell
python scripts/companion/update-card-definitions.py --build 253932 --input work/card-catalog/cards-zhCN.json
dotnet run --project tools/battle-collector/tests/Zoo.Collector.CardDefinitions.Tests
```

## 完整版本化种族与酒馆星级目录

`Data/CardMetadata.<build>.json` 分别保留 build **253932** 的 **36,022** 个 ID（558,875 bytes）和本次原局日志实际声明的 build **254477** 的 **36,390** 个 ID（563,090 bytes），包括普通卡、金卡、衍生物和非酒馆卡。旧版本使用上述同一原始 SHA-256；新版固定来源是 [HearthstoneJSON build 254477 zhCN cards.json](https://api.hearthstonejson.com/v1/254477/zhCN/cards.json)，于 2026-10-16 获取，原始 SHA-256 为 `7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838`（10,221,748 bytes）。这些数据仍适用上文 Blizzard 游戏数据权利说明。

目录只提取 `race`、完整 `races` 和该 ID 自身的 `techLevel`，每个版本按 265 个共享组合保存。无种族使用空列表，`ALL` 保持为 `ALL`；缺失的星级保持未知，不把构筑费用当星级，也不从普通卡、卡名或 ID 后缀推导金卡星级。源数据中部分金卡星级与普通卡不同，目录保留原值，不擅自修正。按已观测游戏 build 选择目录，各版本延迟加载，不把不同版本的 ID 合并成同一表。无游戏 build 时使用默认 254477，并明确标为未核验。

元数据先采用日志显式 `CARDRACE`、`TECH_LEVEL`。日志未给出时才补目录定义，并记录所选目录的 `catalogBuild`、`catalogSourceSha256`、`gameBuild`、`catalogVersionStatus`。无游戏版本时状态是 `game_build_unverified`；游戏 build 没有对应目录时是 `build_mismatch`，并停止补目录种族和星级；有对应目录时是 `build_match`。匹配 build 也不能证明客户端远端热修正完全一致。未知卡 ID 不猜种族或星级。`races=null` 表示未知，`[]` 表示定义无种族或日志明确空种族。日志只给主种族且与定义不符时，不沿用旧定义的第二种族；数字种族值保留日志原值，不跨版本解码。费用与出售值始终仅来自日志。

游戏版本仅取正式 `GameState.DebugPrintGame() - BuildNumber=...` 行，按日志 `SourceId` 隔离，支持 `CREATE_GAME` 前的头部和游戏开始后才到达的头部；`game_build_observed` 和 `game_started.gameBuild` 将版本带入录制回放。隐藏或换卡会清除旧元数据标签，避免再次揭示后借用旧种族、星级或费用。采集期间不联网。

此功能独立实现，参考本地 HDT 图鉴读取方式：`Hearthstone/Card.cs` 的 `TechLevel`、`RaceEnum`、`SecondaryRaceEnum`、`HasRace`，以及 `Hearthstone/BattlegroundsDb.cs` 的种族标签覆盖逻辑；没有复制 HDT 或 HearthDb 代码。卡牌数据仍属于 Blizzard Entertainment，来源和权利说明同上。

```powershell
python scripts/companion/update-card-metadata.py --build 253932 --input work/card-catalog/cards-zhCN.json
python scripts/companion/update-card-metadata.py --build 254477 --input work/card-catalog/cards-zhCN-254477.json
python tools/battle-collector/tests/test_card_metadata_catalog.py --source work/card-catalog/cards-zhCN.json
python tools/battle-collector/tests/test_card_metadata_catalog.py --build 254477 --source work/card-catalog/cards-zhCN-254477.json
dotnet run --project tools/battle-collector/tests/Zoo.Collector.CardMetadata.Tests
```

生成器校验固定 SHA-256，拒绝收藏卡子集和重复 ID。为新 build 生成时须明确提供 `--source-sha256` 并核验固定源 URL，可用 `--output` 指定输出；再注册核心资源和 build 路由。文件中的 build 由该开发命令声明，不依赖随时变化的 `latest`。运行时目录通过共享只读种族列表和静态 profile 降低内存占用，约 10 MiB 的各原始源文件不嵌入程序。
