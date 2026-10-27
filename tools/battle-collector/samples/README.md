# 私人样本

- 真实对局日志与归档保存在仓库外 `zoo-work/samples/battle-collector/`，不提交 Git。
- index.json 记录相对路径、字节数、SHA-256 与修改时间；collected-games 保留原归档相对路径。
- zoo-work 由 work-root.mjs 解析，可用 ZOO_WORK_ROOT 指定；工具必须显式传样本路径。
- v2 归档使用 `tools/formal-beta/archive-ingest-v2.mjs`，写 `zoo-work/corpus/ingest-v2/`；旧 collected-games 不作为 v2 输入。
- 本目录仅保留说明与忽略规则，秘密及可识别原始日志不进入公开文档。
