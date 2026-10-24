# 当前架构与分支边界

核对日期：2026-10-24（America/Los_Angeles）。执行进度见 [optimization-progress.md](optimization-progress.md)。本文记录已经存在的实现；未交付设计不得写成现状。

## 主站

`master` 工作区的 `server.mjs` 使用 `node:http`，正式端口4173，页面源位于 `dist/`。赛事规则在 `lib/tournament.mjs`、`lib/skills.mjs`，浏览器通过HTTP动作与SSE可见性投影同步房间。账号、讨论、成就和房间共用 `data/rooms.json.sqlite`，采用SQLite WAL；附件位于 `data/attachments/`。

主站负责页面、讨论、个人主页、成就、动物资料和权威赛事规则。规则变更须移植到内测并验证；不能用另一分支整文件覆盖规则或房间UI。

## 正式内测

独立工作区为相邻的 `动物园里有什么-正式内测`，分支 `codex/formal-room-companion-beta`。网站4175，Fastify平台4182；网站SQLite在 `data/formal-beta/rooms.json.sqlite`，平台连接Docker容器 `zoo-formal-beta-pg` 的PostgreSQL18，数据库 `zoo_formal_beta`（本机55435）。网站与平台由同一启动器组织，平台通过房间消费者把采集事实送到赛事引擎；目前仍是两个数据库，不能把计划中的单SQLite写成已完成。

实时采集已存在 Agent → Core 本地解析 → 紧凑语义事件 → 平台 → 房间事实 → 网页这条路径。启动器默认仍启动 .NET Parser Worker，并提供 `--no-parser`；原始帧/云解析相关实现尚未退役。卡牌目录仍有内嵌版本；服务器下发卡表和协议统一生成均未交付。

伴侣包括 Launcher、Desktop、Agent、Updater。内测仍有 GameBridge 插件快照代码，用于可选身份/公共历史增强及部分当前局恢复；普通日志采集可在无快照时继续，不能未经覆盖率验证就删除恢复路径。完整BattleTag与身份冲突仍须按现有证据边界处理。

内测目前仍以本地账号库为权威，委托主站登录属于后续M3任务。两站网页结构独立；采集器、协议和伴侣主要在内测发展。

## 安全网与尚未启用的发布流程

本批代码为SQLite添加启动前快照：打开后、任何建表和迁移前执行 `VACUUM INTO`，保留10份，失败即停止启动。运行中的服务需在正常维护重启后加载新代码，磁盘改动不代表旧进程已启用。

备份、恢复、回退和签名位置见 [runbook.md](runbook.md) 及其专项手册。备份只复制已提交SQLite WAL视图，不直接复制在线数据库文件。内测部署快照 `1b8c477` 已推到远端。

现阶段正式站仍从 `dist/` 读取。`release/current/`、hash文件名、预压缩、独立预览端口及无重启页面发布属于M1，M0完成前不切换。采集器单路径、PG并库、旧WinForms退出和大模块拆分均保持待实施。

## 文档权威

- 当前实现：本文；运维入口：[runbook.md](runbook.md)。
- 跨轮需求、验收与下一步：[optimization-progress.md](optimization-progress.md)。
- 测试失败证据：[test-triage.md](test-triage.md)。
- `platform-architecture-kickoff-2026-10-15.md` 是历史设计，不能用其中的云端解析目标覆盖当前本地解析事实。
