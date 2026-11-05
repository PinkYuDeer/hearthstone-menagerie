> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 旧 Docker 测试环境清理

日期：2026-10-23（Asia/Singapore）。用户授权清理不再需要的环境。

- [x] 核对当前正式内测需要 PostgreSQL `zoo-formal-beta-pg`、Cap `zoo-formal-oracle-cap-1`、Valkey `zoo-formal-oracle-valkey-1`。
- [x] 核对 `zoo-live-test-pg` 是旧模拟日志测试库（55434）；无活动数据库客户端，未发现本机到该端口的已建立连接。
- [x] 核对 `zoo-platform-v01-pg` 是已停止七天的早期平台原型库（55432）。
- [x] 两个旧数据卷均只由对应旧容器使用；记录精确容器 ID、镜像、端口和卷名，执行前再次匹配。
- [x] 冷备份目录限制为工作区所有者、SYSTEM 和 Administrators；不输出数据库内容、口令或令牌。
- [x] 停止旧库，使用同镜像、只读卷、无网络的临时容器导出未压缩 tar 冷备份；全部校验成功后再移除。
- [x] 校验 tar 目录、PostgreSQL 18 版本与控制文件、无活动 postmaster.pid，并记录 SHA256、字节数、镜像 ID 与源卷。
- [x] 移除两个精确 ID 的旧容器，确认无其他卷使用者后移除对应卷。
- [x] 主 Agent 核对当前正式内测三容器、4175/4182 健康、解析器进程和 4173 原 PID 16852 不变；正式内测 runner 仍为 PID 46308、解析器为 PID 35964，未重启。
- [x] 用户追加授权清理无用 image；核对全机镜像与所有运行/停止容器的引用，不把停止容器使用的镜像当作无用镜像。
- [x] 只清理无任何容器引用的镜像，保留其他项目容器、数据卷及构建缓存；Docker 实际回收 1.423 GB，镜像剩余 9 个且全部被容器引用，正式服务健康。

清理未停止或删除其他项目的 Docker 服务，保留所有运行及停止容器引用的镜像、正式内测房间和数据库。无容器引用的镜像按用户授权在本机清理。当前三服务可在将来统一 Compose 项目管理；此次只清理旧环境，不迁移当前持久卷。

备份目录：`data/formal-beta/legacy-docker-backup/20261023-160420/`。两份冷备份为 `zoo-live-test-pg.tar`（3,006,798,848 bytes）及 `zoo-platform-v01-pg.tar`（121,825,280 bytes）；完整校验信息见同目录 `manifest.json`。这些是保留恢复能力的数据备份，不能作为客户端分发。
