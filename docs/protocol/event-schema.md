# 采集协议表

- 唯一的协议表是 `src/main/server/protocol/events.mjs`，版本 1。每种事件一条：载荷字段与类型、可见性（public / owner / judge）、所属物理时点（round_start / combat_start / combat_end / game_end / any）。
- `scripts/dev/protocol/generate-events.mjs` 由它生成服务端类型 `src/main/server/protocol/events.d.ts`（进入 `check:types`）和伴侣常量 `Collector/Core/Models/ProtocolEvents.cs`；`--check` 只读核对，`src/test/server/ingest/protocol-table.test.mjs` 也核对。
- 伴侣上传前只保留表里声明的字段；owner 事件一律以 `owner_private` 上传并带 owner。服务端逐条按表校验：未知种类、未声明字段、类型不符、可见性不符都整帧拒绝（422，`message` 写原因）。
- 帧和建立 capture 都带 `protocol: 1`；版本不符返回 426 `companion_update_required`（请更新伴侣），不做兼容。
- 样本在 `src/test/contracts/protocol/`：每种事件一份合法样本，另有几份非法样本，各写明拒绝原因。

实体快照的可选字符串 `keywordFlags` 使用固定二进制位记录当前实体日志标签确认活跃的关键词，以小写十六进制传输，不带 `0x` 或前导零。例如圣盾、嘲讽、潜行、风怒和进击均活跃时为 `"1f"`；全部十一项活跃时为 `"7ff"`。不上传原始 `tags`、完整关键词字符串、效果说明或卡表 mechanics。位值固定且只能追加，不能重排或复用：

| bit | 十进制位值 | 十六进制位值 | 日志标签 | 中文 |
| --- | --- | --- | --- | --- |
| 0 | 1 | `1` | DIVINE_SHIELD | 圣盾 |
| 1 | 2 | `2` | TAUNT | 嘲讽 |
| 2 | 4 | `4` | STEALTH | 潜行 |
| 3 | 8 | `8` | WINDFURY | 风怒 |
| 4 | 16 | `10` | BACON_RALLY | 进击 |
| 5 | 32 | `20` | DEATHRATTLE | 亡语 |
| 6 | 64 | `40` | MEGA_WINDFURY | 超级风怒 |
| 7 | 128 | `80` | REBORN | 复生 |
| 8 | 256 | `100` | POISONOUS | 剧毒 |
| 9 | 512 | `200` | VENOMOUS | 烈毒 |
| 10 | 1024 | `400` | LIFESTEAL | 吸血 |
| 11 | 2048 | `800` | DIVINE_SHIELD > 1 且仍有盾 | 强化圣盾 |
| 12 | 4096 | `1000` | DIVINE_SHIELD_DAMAGE = 1 且仍有强化盾 | 第一次承伤裂纹 |
| 13 | 8192 | `2000` | DIVINE_SHIELD_DAMAGE >= 2 且仍有强化盾 | 第二次及以上承伤裂纹 |
| 14 | 16384 | `4000` | HAS_DARK_GIFT > 0 或当前明确赠礼链接/附着证据 | 黑暗之赐 |
| 15 | 32768 | `8000` | BACON_TIMEWARPED > 0（数字 GameTag 4503） | 时空扭曲 |

圣盾使用 `DIVINE_SHIELD`（数字 GameTag `194`）作为容量、`DIVINE_SHIELD_DAMAGE`（`3859`）作为已承伤次数；只有容量大于已承伤次数时才保留 bit 0。强化圣盾追加 bit 11，两个裂纹位互斥，且只在仍有强化盾时出现。容量为 3、承伤依次为 0、1、2、3 时，位图依次为 `"801"`、`"1801"`、`"2801"`、缺失；若另有嘲讽，耗尽后保留 `"2"`。变成普通圣盾或显式清盾时清除强化与裂纹位。新增位不表示精确容量，不能仅凭强化位宣称是三次容量；原十一项位值不变。当前已知位范围为 `0xffff`，四位小写十六进制仍通过同一 `keywordFlags` 字符串传输，删除原始标签后再次压缩保持已投影状态。

实体快照可选 `darkGifts`（字段 ID 202）只传当前已确认的赠礼卡牌 ID，最多 32 项；名称与说明从网页离线目录解析。同一明确来源产生的多个附魔只算一项，不同明确来源实体的相同卡牌 ID 保留重复。仅有 CREATOR_DBID 时只能证明卡牌身份；已有同卡牌的明确来源实体时不会额外增加实例。身份依据宿主的 `DARK_GIFT_ENTITY`，或当前 `PLAY` 且明确 `ATTACHED` 的附魔的 `CREATOR`/`CREATOR_DBID` 指向已知赠礼定义。附魔离场、解除或移至别的宿主后撤销该身份，旧指针不能将其恢复。`HAS_DARK_GIFT=0` 清除全部赠礼状态。仅有正标记时只发送 bit 14，不猜身份或数量；有复制关系但缺少副本自身附魔/指针时也只保留正标记。隐藏实体不发送身份。字段缺失与旧快照合并时不得补回旧数组。

客户端将命名和数字 GameTag 别名归一后，使用当前大于零的标签值设位为 `1`，其余位为 `0`；显式清零删除对应位。`0` 位只代表缺少该项当前活跃正证据，不代表已经观测到该项不存在。`null` 或字段缺失表示没有任何当前活跃的正证据，不能解释为已经观测到全面没有关键词；当前版本不产生 `"0"`。静态卡牌的关键词、黑暗之赐的 `definedKeywords`、关键词引用和单独的沉默标记均不能设置或替代这些位。每个区域和选牌快照独立替换上一快照中的位图，不能把上一快照的位合并回来。
