# 项目事实

核对：2026-10-27，America/Los_Angeles。仅记录稳定职责；实际运行PID、部署版本和待验项见主站总进度及带时间的外置证据。

- 主站工作区为 `动物园里有什么`，主线 `master`，负责主站页面、账号、讨论、成就、个人主页、大数据与权威赛事规则。
- 本工作区为 `动物园里有什么-正式内测`，主线 `codex/formal-room-companion-beta`，负责采集器、伴侣、协议、平台和内测页面；规则变更按主站口径移植并测试。
- 页面源在 `dist/`，发布通过 `tools/release/publish.mjs`； `release/pointer.json` 的current/previous为逻辑槽。目录整理不发布页面或切换服务。
- 两站长期资料放各自 `project/`，唯一总进度在[主站progress](../../../../动物园里有什么/project/docs/progress/optimization-progress.md)。
- 过程产物共享两仓库上级 `zoo-work/`，解析由 `tools/maintenance/work-root.mjs` 提供，可用 `ZOO_WORK_ROOT` 覆盖；隔离worktree验证显式指定该变量。
- 系统运行时为 `C:/Program Files/nodejs/node.exe`，要求Node 26+。生产运行数据保持原受忽略目录，公开规则数据已迁到 `project/data/rules-history/`。

新的事实应更新对应主题正文并给出证据；临时运行观察不作为长期固定配置。
