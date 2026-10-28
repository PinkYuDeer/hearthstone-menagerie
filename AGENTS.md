# 项目协作入口

先读[工作约束](project/docs/governance/working-agreement.md)、[用户约定](project/docs/governance/user-agreements.md)和[目录规则](project/docs/governance/workspace-guide.md)。

- project/docs只写简短明确的已确认事实和用户约定；计划、过程、checklist与验收写project/records。
- 唯一任务进度在[主站记录](../动物园里有什么/project/records/progress/optimization-progress.md)；新增要求列清单，验收后勾选。
- master负责主站；codex/formal-room-companion-beta负责采集器、伴侣、协议和内测，规则以主站为准。
- 适当并行委派独立任务；主Agent统一审核、暂存、提交和push，保护其他会话现场。
- 系统Node26+；过程产物放共享zoo-work；最新伴侣构建到内测release/companion/，其他构建放builds/<目标>/，不加latest层且不重复构建。
- 改完npm run test:smoke全绿；未运行、失败、超时和跳过不得计为通过。
- 生产库禁止直接修改；服务原地运行，重启无需确认但须尽快恢复并做公网探测；主站页面改dist并在4174验证后通过publish.mjs发布，内测页面在dist原地生效。
- 局中UI遵循[视角同步](.cursor/rules/room-view-parity.mdc)，身份成就遵循[共享布局](.cursor/rules/identity-achievement-layout.mdc)。
