# 离线卡牌名称数据

采集器内嵌 `src/Zoo.Collector.Core/Data/CardNames.zhCN.json`，用于把日志中已揭示的卡牌 ID 转为简体中文名称。它包括全库卡牌、酒馆战棋随从、金色版本、英雄、衍生物和非收藏卡；它不能读取日志中未揭示的隐藏卡牌，也不能提供玩家昵称。

本次数据于 2026-10-12 获取，固定为 Hearthstone build **253932**，语言 **zhCN**，来源 `cards.json` 有 **36,022** 条记录。JSON 中保存固定源 URL、原始文件 SHA-256 和条数，运行时使用 ID 名称映射，不联网下载。

- 固定来源：[HearthstoneJSON build 253932 zhCN cards.json](https://api.hearthstonejson.com/v1/253932/zhCN/cards.json)
- 项目说明：[HearthstoneJSON](https://hearthstonejson.com/)
- 原始文件 SHA-256：`41d3047f6c8b43c36b21a4bc76a34eeeb5c949cd27d088cf7709356fe4db6b6e`

HearthstoneJSON 由 HearthSim 维护，数据自动转换自炉石客户端文件。其网站标注网站内容采用 CC0，同时明确标注 **JSON 所含游戏数据 Copyright © Blizzard Entertainment — All Rights Reserved**。网站的 CC0 不应被当作 Blizzard 游戏数据的许可。本程序保留卡牌 ID、名称，以及下面所述黑暗之赐说明和关键词子集，不复制 HearthstoneJSON 项目代码或图像；游戏数据和相关权利仍属于其权利人。

开发时更新：

```powershell
python tools/battle-collector/update-card-names.py --build 253932
```

更新采用显式固定版本，避免应用每次启动下载或者名称在历史记录间无提示变动。可用 `--input <cards.json>` 从已下载的完整源文件生成。未知 ID 返回空值，由调用方保留原始 ID，不猜测名称。

## 黑暗之赐效果定义

`Data/CardDefinitions.zhCN.json` 从相同 build 253932、相同 SHA-256 的已下载源文件提取 115 条黑暗之赐、对应附魔和相关按钮定义，保存说明文本、`mechanics` 和 `referencedTags`。说明去除 HTML 标签；无法由静态数据解出的 `#ALT` 等运行时占位符仍保留原值。

`CardDefinitionCatalog.ResolveText(cardId)` 提供固定版本说明，`ResolveMechanics(cardId)` 提供定义的关键词。`referencedTags` 只表示文本提到的词条，例如“触发战吼”不能说明该随从获得了战吼。定义不证明效果已实际施加；只有日志中揭示的 `DARK_GIFT_ENTITY` 或其他可验证实体链接才能把定义关联到随从，真实属性变化仍从日志还原。不包含客户端未揭示的效果。

```powershell
python tools/battle-collector/update-card-definitions.py --build 253932 --input work/card-catalog/cards-zhCN.json
dotnet run --project tools/battle-collector/tests/Zoo.Collector.CardDefinitions.Tests
```
