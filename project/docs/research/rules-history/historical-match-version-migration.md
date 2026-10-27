# 历史对战规则版本归类

执行工具：`node scripts/migrate-historical-rules-versions.mjs --db data/rooms.json.sqlite --legacy data/rooms.json`。默认只读预览；停服后增加 `--apply` 保存，完成后重启赛事服务。

以每局 `confirmedAt` 的完整时刻匹配最近生效的规则记录，时区为北京时间 Asia/Shanghai（UTC+08）。当前历史没有独立开局时间，因此采用已保存的确认时间；不使用房间创建日期，也不把整场赛事强行归入一个版本。

边界保存在 `lib/migrations/historical-rules-versions.mjs`。初版与 0930 采用用户确认的手册日期；1007 采用最早代码存档时间（用于归类，不代表首次发布已获证明）；1011、1012 采用对应规则发布代码记录；1013 采用首项议题应用记录。本地 2026-10-13 00:01 的确认记录仍归 1012，1013 从 03:21:02.195 开始。

工具将版本及时间依据写入 SQLite 的 `rooms`、`account_match_history`，同时同步指定的旧 JSON。已明确记录的版本保留；教程、未确认记录、时间缺失或无效的记录不生成统计样本。已结束房间的 `current` 与最后一局同步。比分、积分、技能记录、名次与身份数据均不重新计算。

实际写入前用 SQLite 备份 API 保存完整数据库，并保存旧 JSON，位置为 `data/backups/rule-versions-*`。数据库更新在一个事务中完成；数据库迁移失败时恢复旧 JSON。重复执行不会重复修改，备份目录中的 `migration-report.json` 保留逐房间计数及归类时间表。

图鉴统计读取持久化版本，并合并在库房间及已解散历史归档，同一房间只计算一次。以后新局继续保存其明确规则版本，统计请求不会临时按日期猜测版本。
