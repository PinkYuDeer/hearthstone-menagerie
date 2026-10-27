# 长期项目数据

- rules-history/early-pdf-rules.json：历史规则生成器的原始归档输入。
- rules-history/animal-credits-1013.json：用户确认的 1013 动物署名依据。
- rules-history/animal-history-pending.csv：仍待核实的作者/优化者记录，生成器同步更新。

以上公开参考数据纳入 Git；生产数据库、真实采集日志、账号资料和私人快照不迁入这里。私人珍贵资料如确需归档，仅放受忽略的 private/ 并在文档中登记脱敏摘要、备份及恢复位置。新增公开数据先检查内容，再显式加入 .gitignore 白名单，记录来源、用途和版本。

公开运行源资产 dist/data/ 与代码依赖 lib/data/ 留在原模块，不为目录整齐而破坏运行路径。
