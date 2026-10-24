# 正式内测测试分诊

日期：2026-10-24（America/Los_Angeles）。本批只建立核心冒烟与安全网检查，未宣称内测全量通过。主站全量逐项分诊在相邻主站 `docs/test-triage.md`。

## 冒烟基线与修复

- 首跑：32文件，27通过；399用例中386通过；约26.9秒。证据：`C:\zoo-work\logs\optimization\beta\smoke-2026-10-24T07-21-29-012Z.json` 及同名TAP。
- 复测：32文件全部通过，423/423用例，15.693秒。证据：`C:\zoo-work\logs\optimization\beta\smoke-2026-10-24T07-22-41-792Z.json` 及同名TAP。
- 独立签名任务同时复测32文件423/423通过，19.712秒；其最新证据见签名专项手册。
- 教程狩猎修复后最终冒烟：32/32文件、423/423，24.541秒；证据 `C:\zoo-work\logs\optimization\beta\smoke-2026-10-24T07-41-51-969Z.{json,tap}`。

| 首轮失败范围 | 分类与证据 | 处理与验收 |
| --- | --- | --- |
| `settlement-decimal-adjustments` / `scored-disbanded-matches` | 主站清单引用了本分支不存在的两个主站专属测试 | 内测独立清单改用已有结算调整UI、账号席位恢复，保持两个领域的完整文件覆盖；4/4和7/7通过 |
| `sequential-draft-ui` 的11项 | VM夹具漏载正式页面新增 `roomAnimalRoles`，报ReferenceError | 直接提取并执行真实页面的过滤器；整文件21/21通过，未改UI |
| `deer-condition` 的上帝2项 | 夹具洗牌长度仍含首局已排除的狮子/猴子，不能把熊猫放在预期座位 | 根据现有首局池修正夹具过滤；9/9通过，未改计分 |
| `fox-knowledge` 的13项及进程超时 | 旧首局池与猴子身份，HTTP清理晚于夹具初始化，失败时遗留监听句柄 | 移植经审核的共享测试修复，提前注册清理、请求与测试超时；13/13通过，约0.94秒 |

## 安全网验收

- `startup-snapshot.test.mjs`：3/3通过；覆盖WAL、保留10份、不删除手工备份、建表之前快照、失败停止迁移。
- `migration-dry-run.test.mjs`：2/2通过；覆盖本分支三个已有迁移入口，dry-run与apply冲突时不打开数据库。
- 签名专项与既有更新回归结果见主站 [signing-key-runbook.md](../../动物园里有什么/docs/signing-key-runbook.md)；不将缺少真实客户端或未跑的平台测试记为通过。
- 主站冒烟发现教程狩猎间歇失败后，两站旧代码均用新回归稳定复现4/6失败。只在共享模拟驱动选目标时排除上帝后绑定的技能主体，保留原声明、正式规则与裁判确认；auto/test/player/judge四模式及原生/复制白狼6/6通过。
- 内测9份演示/教程关联首轮158/159：随机演示单元错误使用没有可信游戏时钟的正式引擎，停在兔子回执。该案例改用真实演示采用的 `DemoTournamentEngine`，关闭固定教学开场保留九个seed的随机覆盖；受影响两文件24/24复测通过，其余135项首轮通过。证据 `beta-demo-related-2026-10-24.tap`、`beta-demo-unit-final-2026-10-24.tap` 位于主站证据根目录；没有把首轮失败改写为159/159单次通过。

## 接续项

- [x] 首次真实全量执行423文件：376通过、8全环境跳过、38失败、1超时；5056用例中4834通过、180失败、42环境跳过，137.809秒。证据beta/all-2026-10-24T12-47-40-798Z.json/.tap，不能写成全量通过。
- [x] M4全UI失败66项在拆分前原源逐项同名复现；规则/成就组在21e6076外部隔离基线也复现，继续逐组分诊。
- [x] 修复本轮真实HTTP bridge边界回归：HTTP handler恢复原有Oracle错误status/JSON，direct invoke仍抛错；Oracle与同库UOW17/17通过，fresh窄审通过，见外部review-bundle-boundary-fixtures-final.md。
- [ ] 继续分诊剩余fixture、规则与UI失败；账号和狮子规则中断改动另行复验，不删除行为断言、不skip失败。
- [x] 已修15份非UI夹具：14完整文件269/269，reflection25/26仍保留普通狮子分叉红断言；合计恢复99旧失败，冒烟423/423、21.809秒。beta-fixtures-executor-final.tap与beta-full-triage-resumed.md有完整原因、主站权威依据及勘误，未改业务规则或增加skip。

- [x] 核心冒烟全部通过且小于60秒。
- [x] 狐狸测试的失效夹具、监听泄漏与超时保护验证。
- [x] 启动快照与迁移参数fixture通过。
- [ ] 内测全量测试单独运行与逐项分诊（本轮没有用主站结果代替）。
- [ ] 真实八人局覆盖、Parser退出、身份桥等后续里程碑按总进度实测。
