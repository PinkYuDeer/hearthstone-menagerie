# 阶段0：基线、记录工具与测试分诊（2026-11-03）

阶段0已验收；本页是该阶段唯一短记录。日志根为 `zoo-work/logs/rule-engine/`，下列相对证据路径均从此根起算。阶段1见[授予与时间线记录](rule-engine-stage1-20261103.md)。失败、超时、跳过、取消和未运行均不计通过；隔离 gate 通过不等于原始测试全绿。

## 原始产品基线

- 干净 beta 基点 `3503ae84faa0d55e6f60ed98449b91fd8df312ef`；独立分支 `topic/rule-engine`，WT 为 `zoo-work/workspaces/rule-engine/wt`。Node v26.7.0，显式设置 `ZOO_WORK_ROOT`、`ZOO_TEST_SITE=beta`；原始基线关闭 recorder，未过滤或隔离用例。开工复核：`preflight/clean-start-20261103.json`。
- smoke：45/45文件、573/573用例，0跳过，13269ms。证据：`baseline/smoke-2026-11-03T08-28-12-514Z.json` 及同名 `.tap`。
- ingest：1403/1423通过、20失败、0跳过，476429.5417ms，退出1。证据：`baseline/ingest-baseline.tap`。
- all：507/541文件通过、19文件失败、14文件超时、1文件全跳过；5996/6032用例通过、33失败、3跳过，253572ms，退出1。证据：`baseline/all-2026-11-03T08-40-10-389Z.json` 及同名 `.tap`。未完成文件不因已完成用例通过而算通过。
- 失败、超时和跳过的精确身份以原始报告及 `tests/quarantine.json` 为准；ingest与all调度和分母不同，不合并统计。隔离只登记既有问题，不改写原始结果。

## 最终有效语料与自检

- 有效测试基准为 `zoo-work/evidence/rule-engine/golden/tests-v3`：47182条唯一输入，重复0、不支持0，28种动物均覆盖，含上帝35531条；完整输入包含真实 native/demo 引擎 profile、外部 projection 与 guard 调用观测。审计：`baseline/corpus-v3-audit.json`。
- 七个转换动作均覆盖：start_game1288、finish_game857、prepare_settlement663、confirm_settlement776、finish_match15、settle_match14、add_overtime29。首次/第二批遗漏输入或引擎配置，只是历史诊断，不合并入最终分母。
- 旧旧完整结构回放：tests-v3为47182/47182、真实归档4/4、固定组合180/180，均0差异。报告分别为 `shadow/all/self-check/tests-v3/report.json`、`shadow/all/self-check/archived/report.json`、`shadow/all/self-check/combinations/report.json`。v3以512MB堆上限逐条读取完成：`stage0-final/self-check-v3-streamed.log`。
- 归档只读副本335900672字节，SHA256 `e0ea3f43c180381c5730a7806f8aa56d75a24817aa1886ebeef02681e5c4796d`；4房间/4个1013/v2归档局，无排除。导出与dry-run：`baseline/archived-games.json`、`baseline/archived-games-dry-run.json`。真实语料不提交仓库。
- 固定组合39场景、45检查点、180条语料；39/39行为测试通过。报告：`baseline/combination-corpus.json`、`baseline/combination-unit.tap`。合成场景选用25种动物，其余三种由真实测试采集覆盖。
- v3采集原始执行514/546文件通过、19失败、12超时、1全跳过；6068/6104用例通过、33失败、3跳过，500804ms，退出1。记录模式新增 `demo-views` 90秒文件超时，隔离gate FAIL，未加白名单；采集不作为产品全绿。证据：`golden-collection-v3/all-2026-11-03T10-17-27-083Z.json` 及同名 `.tap`。

## 工具修复与独立证据

- 隔离报告曾漏报隔离失败后的顶层/异步崩溃；修复精确模块缺失分类和file-crash报告。修前55/59、修后71/71；证据：`quarantine/review-regression-before.tap`、`quarantine/review-regression-final.tap`、`quarantine/independent-review-final.jsonl`。
- 输入摘要补入externalGuard观测；迁移201条封装时保留输出，摘要回归修前9/10、修后10/10。证据：`baseline/guard-input-regression-before.tap`、`baseline/guard-input-regression-after.tap`、`baseline/guard-input-migration.json`。
- 真实兔子转换暴露formalGameProjections遗漏：`recorder-review/replay-input-review-result.json`。v2又暴露DemoTournamentEngine配置遗漏，41805/41960回放一致、155差异；因此两批测试语料均未计最终验收。证据：`baseline/corpus-v2-audit.json`、`shadow/all/self-check/tests-v2/report.json`。
- v3首次全量自检触及默认4GB堆限制，未计通过；改为流式读取后，80MiB语料/64MB堆回归修前0/1、修后完整工具15/15。证据：`stage0-final/streaming-regression-before.tap`、`stage0-final/streaming-regression-after.tap`。
- 合成路径测试曾在隔离WT生成credentials.json；按固定测试结构与普通单链接边界核对后清除，没有打开生产库。证据：`baseline/generated-fixture-cleanup.json`。

## 测试分诊与最终门槛

- 初始541文件/5305源码注册点；阶段0补工具后546文件/5396注册点，0解析失败；规则相关327文件。源码注册点不同于运行时展开用例数。
- 范围内主分类：KEEP81、REWRITE238、DELETE-LEGACY1、PARAM3、FLAKY4；DELETE-TEXT、DUPLICATE、CONFLICT均0。分类只指导迁移，不证明业务规则正确，也不授权整文件删除。
- 原583行详细分诊完整迁至 `zoo-work/logs/rule-engine/test-triage/triage-review-20261103.md`；168776字节，SHA256 `2cba1381bb60d439e1f2805e970abeaff5896742e87ea920b3e6bf9b595f3a5e`。保留逐文件处置、范围外信号及M02–M10/B04–B08待决索引；其历史状态不作为当前验收结论。
- 机器索引：`test-triage/triage-files.csv`、`test-triage/triage-files.json`、`test-triage/scope-index.csv`；断言证据 `test-triage/review-input.json`，当前索引 `test-triage/current/`。未重新生成旧索引或读取旧语料。
- 最终默认关闭recorder的smoke：45/45文件、573/573用例，0失败/跳过，15545ms，raw及隔离gate PASS。证据：`stage0-final/smoke-2026-11-03T10-21-01-638Z.json` 及同名 `.tap`。
- lint/source/check:tests通过；580份测试源码、10980既有违规，0新增/错误/例外。工具84/84、组合39/39、golden工具15/15均零跳过；证据：`stage0-final/lint.log`、`stage0-final/source.log`、`stage0-final/test-rules.json`、`stage0-final/tool-suite.tap`、`stage0-final/golden-combinations.tap`、`stage0-final/streaming-golden-tools.tap`。
- 统一运行器的ingest为1199/1216、17失败、0跳过，266100ms、退出1，隔离gate PASS、0新增；不是ingest全绿。证据：`stage0-final/ingest-2026-11-03T09-47-25-665Z.json` 及同名 `.tap`。其45秒文件期限与原直接Node基线不同，不混用分母。
- 记录模式额外超时文件默认关闭后合计79/79通过：`stage0-final/collection-timeouts-default-off.tap`；原采集失败未改写。阶段0验收只覆盖工具、输入完整性、自检与相对基线，不代表后续规则迁移、beta合并或部署完成。
