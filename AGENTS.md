# 项目协作入口

- 开始前阅读 [project/README.md](project/README.md)、[完整协作约束](project/docs/governance/working-agreement.md)、[用户约定](project/docs/governance/user-agreements.md)、[项目事实](project/docs/governance/project-facts.md)与[目录约定入口](project/docs/governance/workspace-guide.md)。
- 内测负责采集器、伴侣、协议和内测页面；唯一总进度在[相邻主站](../动物园里有什么/project/docs/progress/optimization-progress.md)，不复制第二份总清单。
- 对每个要求维护checklist；适当时将互不干扰且有明确收益的任务交给子Agent，主Agent统一审核、暂存、提交与push。
- 每轮及时把新约定、修改与调查结论写回project对应主题，结束前清理本轮无用文件；持续执行 [.cursor/rules/project-organization.mdc](.cursor/rules/project-organization.mdc)。
- 局中UI遵循[视角同步](.cursor/rules/room-view-parity.mdc)，身份成就遵循[统一布局](.cursor/rules/identity-achievement-layout.mdc)。
- 系统Node 26+；改完运行 `npm run test:smoke`，未跑、超时、跳过及失败不能记作通过。正式4173/4175/4182停启须人工确认，真实运行数据、密钥与既有服务不参与目录清理。
