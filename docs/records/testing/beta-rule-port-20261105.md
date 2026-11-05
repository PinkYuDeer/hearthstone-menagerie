# 规则引擎移入 beta 验收（2026-11-05）

来源 topic/rule-engine@dbff1d24，基点 3503ae84；348 文件逐项去向见 beta-rule-port-files-20261105.json。

- 4.1/4.2：设计、清单、调整一/二和 stage0–3 取分支版本；主站两份未跟踪重复已校验并删除，调整一原稿另保内测 data/backups/rule-port-documents。五份事实/测试文档合并，新增调整三。
- 4.3：改动模块以路径改写后的补丁 git apply -3 合入，11 处冲突均为导入块；server 保留 beta ROOT 与部署路径，狐狸补录修复未覆盖。新增模块直接映射；旧非规则测试树按清理决定不整份恢复，执行数不冒充历史对等。
- 原45规则文件及配套场景/边界共47文件，1041/1041通过，0失败/跳过/TODO，3.072秒。lint/source/import/syntax/规则边界全过（94规则模块，零违规）。
- 提交前 guard 联合全量1146项：1133通过、13失败、0跳过，3.883秒；原始 RED 在 zoo-work/logs/beta-rule-port-guards-before.log，不计通过，按4.4继续处理。
- 部署清单补入影子工具及 work-root 依赖；CLI对拍模块限定为当前 grants/scores/legacy 显式导入，避免不可审计动态模块。默认影子关闭。
