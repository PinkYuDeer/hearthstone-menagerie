# 平台构建定义已移交

本目录的平台镜像构建定义（`Platform.Dockerfile`、`Parser.Dockerfile`、`compose.yaml`、`nginx.conf` 等）
已移交内测分支 `codex/formal-room-companion-beta`（仓库内路径相同），因为它们的构建源
`services/platform/`、`tools/zoo-platform/src/Zoo.Parser.Worker/`、`tools/battle-collector/`
同样归属该分支。

主站 `master` 只保留主站页面、讨论、成就、个人主页、大数据与赛事规则；
平台服务与伴侣的构建请到内测分支检出执行。
