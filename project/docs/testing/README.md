# 验收规则

- 改完运行npm run test:smoke；失败、超时、跳过和未运行不得计为通过。
- 按改动覆盖关键行为、权限、持久化和恢复；原断言不得为通过而删除或放宽。
- UI同时验证明暗、窄屏、键盘、减少动画及适用的正式/教程/演示视角。
- 测试使用隔离库、端口和模拟资产；禁止操作生产数据、真实钱包或他人房间。
- 临时目录使用zoo-work/tmp/<任务>/；finally先关闭全部store和进程，再删除文件，断言失败也必须清理。
- 测试结果与失败分诊放project/records/testing；完整日志放zoo-work/logs/testing或logs/optimization。
- 隔离验证、代码实现、正式启用和真实游戏验收分别确认，禁止互相替代。

- [新动物上线](new-animal-checklist.md)
- [房间视角与补录](formal-room-ui-parity.md)
- [多伴侣验收](multi-companion-test-protocol.md)
- [神谕策略](oracle-test-policy.md)
