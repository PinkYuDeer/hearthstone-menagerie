# 平台 0.1 部署与回退

此配置在本机 Compose 中运行 PG18、独立 API、独立采集接入、网关和 C# Parser。既有网站仍是账号、席位和赛事状态的单实例权威，使用原 SQLite；本版没有将旧站迁移为 PG 多实例应用。

## 准备

根目录安装依赖：`npm ci`。复制 `.env.example` 为本目录 `.env`，填入独立随机数据库密码、内部 token、配对加密密钥及实际 HTTPS 网站源。不要使用示例值；数据库密码在连接 URL 中须进行 URL 编码。密钥与数据库备份分开保管。

给旧站设置相同 `PLATFORM_INTERNAL_TOKEN`，并设置 `PLATFORM_API_ORIGIN=http://127.0.0.1:4180`。旧站继续由现有部署方式启动。容器通过 `PLATFORM_LEGACY_ORIGIN` 访问旧站；Linux 服务器需使用可达的私网地址，不能直接照抄 Windows Docker Desktop 的 host.docker.internal。

为本次验证过的 Parser 源码与内嵌 CardDefinitions/CardNames 计算 SHA-256，将不可变发布摘要填入两个 DIGEST 变量。API 与 Parser 必须一致；构建摘要不匹配的 Worker 不会领取旧 run。发布新解析器时保留旧 Worker，不能修改活动 run 的 digest 强行接管。

```powershell
docker compose --env-file infra/platform/.env -f infra/platform/compose.yaml config --quiet
docker compose --env-file infra/platform/.env -f infra/platform/compose.yaml up -d --build
```

网关只绑定主机 loopback 4180。由已有 HTTPS 反向代理将 `/collector/v1/` 与 `/api/v1/` 转发到它，其余网站页面仍走旧站；`/collector-pairing.html` 及对应 JS/CSS 随旧站静态目录部署。客户端网站地址填写同一个 HTTPS 源。

网关不向外提供 `/internal/`。Parser 仅在 Compose 私网访问 API；旧站桥接端点也必须在外层代理中拒绝公网路由。不要将 PG、API 或 ingest 单独映射到公网。网关保留 Host 供同源校验使用。

## 检查

- `GET /healthz` 实际查询 PG，返回当前 recovery epoch。
- 用测试账号加入房间，打开桌面配对，在网页确认本人的席位；检查撤销后设备不能继续提交。
- 检查帧持久化、Parser committed_seq、facts 与 outbox。原始字节已收存并不意味着比赛窗口完整。
- 留意 PG 的磁盘与 WAL、未解析积压、最旧输入时间、客户端缓存。每 capture 有 512 MiB 原文配额；0.1 尚无全局存储自动治理，运营方必须限制试用规模和监控数据库容量。

## 备份、恢复与升级

备份 PG、旧站 SQLite 及两套密钥，分别验证恢复。普通进程重启不改变 recovery epoch。恢复旧 PG 备份前停止接入，恢复后生成新 UUID 写入 `platform_meta.serverRecoveryEpoch` 并重启 API/ingest，客户端将暂停保留证据；本版需要人工核对收据/范围，不能自动恢复曾删除的客户端已 ACK 原文。

回退前停止新接入，保留 PG 数据卷和旧 Worker 镜像；不要执行 `down -v`。本版 schema 仅新增，旧站可撤销 PLATFORM_API_ORIGIN 后回到原有流程。已配对的新客户端需明确通知服务停用，保留其待传队列。

## 本版边界

已提供耐久运输、服务器事实解析、通用任务和真实旧站技能知晓确认。对象存储归档/TTL 清理、自动主持和计分、争议账本、完整通用动物表单、推送与灾备自动对账未交付。身份侧通道仅保存候选，等待可信对局关联；不会直接改写当前游戏身份。本配置适合有限规模内测，不能据此宣称完整生产高可用。
