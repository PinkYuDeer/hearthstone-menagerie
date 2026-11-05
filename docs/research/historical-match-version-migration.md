# 历史对战规则版本归类

- 每局使用已保存的明确规则版本。缺失版本时，以 `confirmedAt` 的完整时刻按北京时间匹配最近生效的边界；禁止使用房间创建日期或整场赛事统一归类。
- 归类边界以 `src/main/server/migrations/historical-rules-versions.mjs` 为准。代码存档时间仅是归类依据，不证明首次发布时间。
- 已有明确版本保持不变；教程、未确认、缺失或无效时间的记录不生成统计样本。
- 迁移只补充版本及时间依据，同步 SQLite 的 `rooms`、`account_match_history` 和指定旧 JSON；已结束房间的 current 与最后一局一致。
- 禁止重新计算比分、积分、技能、名次和身份数据。重复运行不得重复修改。
- `scripts/maintenance/migrate-historical-rules-versions.mjs` 默认只读预览。写入须遵循[数据库迁移与维护约定](../governance/working-agreement.md)，不得直接在生产库试改。
- 写入前使用 SQLite 备份 API 保存完整数据库并备份旧 JSON；数据库更新放在一个事务，失败须恢复旧 JSON。
- 迁移报告随外置备份保留，不写入事实正文。
- 图鉴合并在库房间与已解散归档，同一房间只统计一次；新局保存明确版本，统计请求不临时按日期猜测。
