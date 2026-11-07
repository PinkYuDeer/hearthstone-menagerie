# 验收规则

- 改完运行 npm run test:smoke；阶段门槛运行 npm test、lint、源码与目录检查、导入解析、node --check 和规则边界检查。服务按收尾计划部署并做公网探测；伴侣发布另获用户授权。
- 旧测试与测试运行器按基点保存在 Git 历史，重写到 `src/test/<组件>/`；重写范围及验收见[完成计划阶段 16](../records/plans/beta-new-engine-20261107/16-tests.md)。
- 未运行、失败、超时与跳过均不得计为通过；编译和静态检查不能替代运行、权限、持久化、恢复或真实游戏验收。
- 按改动覆盖关键行为与数据安全；原断言不得为通过而删除或放宽。
- UI 同时验证明暗、窄屏、键盘、减少动画及适用的正式、教程和演示视角。
- 测试使用隔离库与模拟资产，禁止操作生产数据、真实钱包或他人房间。
- 临时文件放 `zoo-work/tmp/<任务>/`，关闭全部 store 和进程后清理，断言失败也须清理。
- 测试结果与失败分诊放 `docs/records/testing/`；必要原始日志保持受忽略隔离。
- 实现、静态检查、编译、正式启用和真实游戏验收分别确认，禁止互相替代。

- [新动物上线](new-animal-checklist.md)
- [房间视角与补录](formal-room-ui-parity.md)
- [多伴侣验收](multi-companion-test-protocol.md)
- [神谕策略](oracle-test-policy.md)

- [测试编写约束](test-writing-rules.md)
