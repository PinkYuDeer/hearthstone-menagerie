> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# AstrBot 容器与项目分类改名

日期：2026-10-23（Asia/Singapore）。用户要求容器名还原为 `Astrbot`，分类由 astrbot 改为 Bots。

- [x] 核对现有项目含 astrbot、napcat、mc-log-server 三服务，配置文件为 `C:/Program Greens/AstrBot/docker-compose.yml`，逐服务 config hash 与运行容器一致。
- [x] 本机 Docker Compose 实测拒绝 `Bots` 大写项目名；已告知使用合法项目名 `bots`，容器名保持 `Astrbot`。
- [x] 核对无命令行/环境覆盖项目名，无同名 bots 项目；数据均为已有 bind mount，无需迁移数据卷。
- [x] 备份原 Compose 文件和安全的容器元数据；保留旧容器以便失败回滚，不导出环境变量或令牌。
- [x] 修改 Compose 顶层 name 为 bots，astrbot 的 container_name 为 Astrbot，保留端口、挂载和其他参数；为保留原容器中后装依赖及程序文件，使用原容器的本地镜像快照，不升级软件。
- [x] 仅停止并暂时改名旧组三个精确 ID 容器，使用本地镜像创建新项目；首次管理页未就绪已自动恢复原配置与原容器，后续改用保留环境的快照完成迁移。
- [x] 验证三个服务运行、Astrbot 实际名称、bots 标签、新网络及原挂载，管理页 GET 6185 返回 200，日志出现 6185/6199 监听且无模块缺失/Traceback。
- [x] 成功后移除已验证且停止的旧容器和空旧 astrbot_default 网络，原数据目录保留；Compose 列表为 bots/running(3)。
- [x] 主 Agent 复核动物园 4173/4175/4182 原 PID 不变，数据库和网站健康不受影响。

当前配置：`C:/Program Greens/AstrBot/docker-compose.yml`。受限权限备份及操作 manifest：`C:/Program Greens/AstrBot/.ops-backup/bots-preserved-20261023/`。

三个当前使用的本地镜像分别为 `soulter/astrbot:bots-preserved-20261023`、`mlikiowa/napcat-docker:bots-preserved-20261023`、`mc-log-server:bots-preserved-20261023`，Compose 设置 `pull_policy: never`。它们保留已有容器文件系统，包括后安装依赖，不能当作未使用镜像清理；不代表已推送至远程镜像仓库。以后升级应明确切换新镜像并验证，不能把本次改名当作应用升级。

迁移后再做一次无容器引用镜像清理，额外回收 64.16 kB；现有 9 个镜像均有容器引用。原服务数据仍使用原 bind mount。
