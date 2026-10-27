# 采集核心与离线工具

- Zoo.Collector.Core 与 Replay 使用 .NET 10；Windows 独立前端是开发工具，正式伴侣入口见 [zoo-platform](../zoo-platform/README.md)。
- Core 解析标准日志，未知字段保留原值与上下文，不猜隐藏卡牌、身份、结果或人为断线。
- 启动补读从正在进行对局的 CREATE_GAME 开始；已结束则等待新日志，缺少开局时明确保留覆盖缺口。
- 日志配置检查只读；启用时只改 Power 项并备份原配置。已正确配置时不重写、不重复备份；是否生效以日志持续写入为准。
- 本机账号按完整 Hi/Lo 锚定，手动 BattleTag 只表示手动绑定，不证明账号所有权；普通对战不选首个账号当本人。
- 招募和战斗使用实际阶段、perspective 与对位，raw CONTROLLER 不是固定整桌 playerId。
- 开战阵容仅取 combat_setup_complete，同局同回合最多一次；late_snapshot 只作诊断。
- 实际英雄攻击区分生命与护甲损失；招募自伤不计战斗伤害，未知结果保留 unknown。
- 初次观测、重连与战斗副本初始化不能冒充升本、三连、治疗或死亡；临时英雄清理不能覆盖持久英雄。
- 姓名补全只影响后续状态；同局恢复须匹配日志来源、开局偏移与原文指纹，不建立跨局身份库。
- 原始日志与采集记录属于私人数据，放外置 zoo-work 分类目录，不提交 Git。
- 离线回放按 sequence 推进，不能恢复原版动画时长、隐藏操作或随机种子；格式见 [REPLAY](REPLAY.md)。
- 使用匹配架构的外部只读身份桥，失败不阻塞日志；见 [身份协议](src/Zoo.Collector.IdentityBridge/README.md)与 [姓名补全](IDENTITY-BRIDGE.md)。
- 卡名、种族与效果说明保留固定来源及权利说明；未知 ID 保留原 ID，静态定义不代表效果已触发，见 [数据声明](CARD-DATA-NOTICE.md)。
- 正式 Windows 构建入口为 `tools/zoo-platform/publish-windows.ps1`；旧 build-local/build-windows 入口已退役并拒绝构建，不生成独立原型包。
- 构建遵循 [统一约定](../../project/docs/governance/builds.md)，直接写 `zoo-work/builds/<目标>/`，复用完整匹配构建，不增加 latest 或重复原型包。
- 测试使用隔离样本与数据；执行 `tools/battle-collector/tests/` 对应行为程序，编译成功不能当作实机采集或安全扫描通过。
- 用户允许普通未签名绿色软件，不额外进行杀毒扫描；不得关闭防护或伪装程序绕过提示。签名规则见 [SIGNING](SIGNING.md)。
