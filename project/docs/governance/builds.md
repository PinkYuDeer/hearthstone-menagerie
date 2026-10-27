# 构建唯一性与当前清单入口

更新：2026-10-27。用户要求采集器 build、serverbuild 等同目标只保一个最新成功构建，输入未变复用，禁止重复构建。完整约束见[协作约定](working-agreement.md)，共享当前清单、唯一最新路径、占用例外和恢复方式见[主站构建登记](../../../../动物园里有什么/project/docs/governance/builds.md)。

最新采集器在 zoo-work/builds/collector/latest；既有旧进程仍占用的 collector-startup-connection-final 待正常退出后清理。冻结 producer 已迁到 samples/validation/ingest-v2；它们是指纹固定的验证资产。此轮没有重复构建，也没有停止服务或启动新采集器。
