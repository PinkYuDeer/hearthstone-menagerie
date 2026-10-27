# 项目协作入口

每次 work 先读：

1. [完整协作约束](project/docs/governance/working-agreement.md)与[用户约定事实](project/docs/governance/user-facts.md)。
2. [主站唯一实时进度](project/docs/progress/optimization-progress.md)，新增需求加入 checklist，验收通过再勾选。
3. [目录与清理约定](project/docs/governance/workspace-guide.md)，新结论实时完善 project/，结束清理本轮无用产物。

- 适当并行且有明确收益时委派子 Agent；主 Agent 统一暂存、提交和 push。
- 本目录 master 负责主站；采集器/伴侣/协议/平台在相邻内测分支实施，规则以主站为准。
- 运行数据保留根 data/；过程产物只进 ../zoo-work/ 的分类任务目录；只用系统 Node 26+。
- 改完必须 npm run test:smoke 全绿。未跑、失败、超时和环境跳过不能算通过。
- 只提交本轮审核内容；保护其他会话未提交工作。停启线上服务必须另获人确认，不直接改生产库。
- 局中 UI 遵循 [.cursor/rules/room-view-parity.mdc](.cursor/rules/room-view-parity.mdc)；身份成就遵循 [.cursor/rules/identity-achievement-layout.mdc](.cursor/rules/identity-achievement-layout.mdc)。
- 源改 dist/，4174 预览验证后用 tools/release/publish.mjs 发布，不直接写 release/。其他边界见完整约束。
