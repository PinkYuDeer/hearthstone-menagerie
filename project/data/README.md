# 有价值的公开项目数据

这里只收纳已审核、可复现并允许进入Git的数据；来源、生成方式与用途应写清楚。生产数据库、账户、真实采集日志、令牌与私钥仍放原受忽略的运行目录，不能搬进项目公开资料。

- `rules-history/early-pdf-rules.json`：已核验的早期规则快照，供 `tools/rules/import-pdf-history.mjs` 读取。
- `rules-history/animal-credits-1013.json`：已确认规则署名，供 `tools/rules/update-animal-credits.mjs` 读取。
- `rules-history/animal-history-pending.csv`：上述工具导出的待确认署名清单，不将未确认字段写成事实。
- 历史规则迁移思路见[调查说明](../docs/research/historical-match-version-migration.md)。

公开数据采用逐项Git忽略例外；新增数据先审核再添加例外。`project/data/private/` 永远忽略，私人宝贵资料只记录受控存放位置与恢复方式。
