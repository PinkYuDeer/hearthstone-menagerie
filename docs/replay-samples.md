# 固定本机日志示例

H7TU7N 后续全桌取证旁证保存在 `data/live-test/saved-games/20261024-013639-h7tu7n/table-combat-recovery.json`，以同名 manifest 核对来源与产物哈希。运行 `node tools/live-test/recover-table-combat.mjs` 可重建。它补充 38 场双方明确且有直接战果来源的记录、5 人确定死亡回合、3 次明确击杀归属；另两人仅保留候选死亡轮。R11 两条远端致死结算只有净损、没有已证明的攻击者。旁证不会注入原事件流，不修改第四例原始文件、目录清单及完整性契约，仍为单视角带重连缺口的诊断例。详见 `outputs/table-combat-2026-10-24-acceptance.md`。

伴侣的“日志模拟”页使用固定示例清单。原始日志保存在工作区的 `data/live-test/replay-samples/`，不在采集后台缓存目录，不随客户端打包，也不发送到服务器。服务器仍只接收本机解析出的事件。

在项目根目录运行 `node tools/live-test/prepare-replay-samples.mjs`，随后在伴侣“日志模拟”页点击“刷新列表”。准备脚本优先核验并保留已经准备的本机样例；新增来源先全部验证大小、SHA-256 与各自审计契约，再写入日志并原子替换本机 `catalog.json`。清单、日志均由 `data/` 的现有 Git 忽略规则覆盖。

需要从另一工作区导入原三例时，可运行 `node tools/live-test/prepare-replay-samples.mjs --import-complete-from <原工作区的data/live-test/replay-samples目录>`。只接受下列固定 ID、文件名、大小、SHA 与完整审计；保留原三项记录和字节，在 `imports` 记录来源清单路径、清单 SHA 和各样例 SHA。已有样例不重写，来源或证据不符时不替换清单。历史样例尚未准备且未指定导入时，才读取下列原历史来源。

- `baseline-20261016-10-rounds`：10 回合，32,757,744 字节。来自 `data/live-test/saved-games/20261016T205100Z-three-games/baseline-source.Power_old.log`。已有独立十场战斗审计，包含冰箱阻挡。SHA-256 为 `aaeb0dd63dba926d6508b7a5545e2449922f48d3b7a7fe2e572be2c7f62acb23`。
- `combat-20261019-10-rounds`：10 回合，30,500,963 字节。来自 `C:/Program Files (x86)/Hearthstone/Logs/Hearthstone_2026_10_19_17_14_18/Power.log` 的完整文件。对应英雄攻击与血甲结算审计。SHA-256 为 `a2c7788687fba659c0530f5e77d897228450317a4cea29924d17a0a8427051f9`。
- `full-20261018-13-rounds`：13 回合，51,543,125 字节。来自 `C:/Program Files (x86)/Hearthstone/Logs/Hearthstone_2026_10_18_16_51_00/Power_old.log` 的首局，从文件开头到下一次独立 `CREATE_GAME` 之前，未改写字节。对应多局淘汰/最终名次审计的首局。SHA-256 为 `44ca39186e1b18aa1ac5e14b3c172b8cec88740c318a70e51510f1d413fadf7b`。
- `reconnect-20261024-13-rounds`：“十三回合·七次重连诊断”，13 回合，73,571,047 字节。来自已保存的 `data/live-test/saved-games/20261024-013639-h7tu7n/Power.log`，01:36:39—02:01:10 的同一局连续原始字节。SHA-256 为 `99d232d109635c2356bd29dd39c2d0e51ec498e385c9cc9ee8b86a38ab613562`。

原三份样例均观察到一个独立开局、结束状态、从 1 开始的连续 TURN、无重连标记及完整末行。这里的“完整”仅表示这些本机边界检查通过，不能证明客户端输出了所有事件，也不表示本机玩家退出后仍观察到其余七名玩家的全部比赛。

第四例使用独立的 `single-perspective-reconnect-diagnostic` 契约：`localGameComplete=false`、1 个原始视角、1 局、7 次重连，绝不标为八路全桌完整。8 个 `CREATE_GAME` 各含两路日志流，表示 1 次原开局和 7 次恢复，不计为 8 局。原始 `TAG_CHANGE Entity=GameEntity tag=TURN` 缺 19、20、21、25；即使恢复定义的初始 TURN 含有相同数字，也不能据此填平事件缺口。末段观察到 2 次 `STATE=COMPLETE`，末行完整。

准备工具同时核验已保存的 `manifest.json`（SHA-256 `b3605fe164a3d9982fe66962900091ad25f2748aaff5094857a94033c8763003`）及脱敏 `connection-boundaries.json`（SHA-256 `1b6217bb3509e675d18ebb522bfacf3436b5422068d5834fb2cd72b29242a799`）。8 条连接证据具有相同哈希，首条 `reconnecting=false`，其余为 true，且时间对应各 `CREATE_GAME`；只允许时刻、连接哈希、恢复标记三个字段，不保留 spectator key。证据副本和固定 hash 一起放入样例目录。`Zone.log` 作为原始归档保留，不作为本次模拟输入。

诊断类型允许显式暴露真实缺口；原 `complete-local-game` 契约仍只接受单 `CREATE_GAME`、连续 TURN、无重连标记及完整末行。模拟从原始文件头读取，通过现有 `restoredGameSnapshot` 和 `previousGameSessionId` 分支把恢复段绑定到同一模拟房。隔离 AgentHost 已验证真实文件头到末行、全部恢复绑定、事件队列与结束行为；这不证明全桌事件完整。

三份旧 `three-games` 归档清单实际均为 `games: []`、`completedGames: 0`，因此没有把它们声称为已保存的三局。第一项使用的是其中独立保存、明确不计入后续三局的基线。

Agent 的 `simulationSamples` IPC 提供标题、回合数、字节数、完整程度和文件是否可用。列表刷新仅查看元数据；显式选择和开始时才进行 SHA-256 检查。`simulationSelect { sampleId }` 只解析本机清单里的单纯文件名，拒绝绝对路径及目录穿越。示例仅对回环地址的本机测试网站开放；普通网站禁用，缺少本机清单时不提供示例。

本次修改涉及伴侣的模拟输入选择，没有修改正式局中控件、弹窗或动画；选手教程、裁判教程、网页自动演示和测试视角继续复用原正式局中 UI，无需添加模拟控件副本。

本次接入 checklist：

- [x] 保留本局原始 Power 字节、固定 SHA、8 个定义边界及真实 TURN 缺口。
- [x] 新增独立重连诊断契约，原三例严格完整性契约不放松。
- [x] 核验并导入原三例；原子追加第四例和证据，不改写原三例内容。
- [x] 现有模拟列表可提供第四例标题与单视角中断说明，选择时仍校验路径、大小和 SHA。
- [x] Node 契约/准备测试及隔离 C# 目录选择与安全拒绝测试通过。
- [x] 隔离 AgentHost 端到端验收确认从文件头读完全部 73,571,047 字节并发送真实解析事件，8 个 CREATE 绑定、7 次恢复前驱链沿用同一模拟房和 capture，第 13 回合 complete，待传队列为 0。
- [x] 三类选择的候选和确认最终仍在开发视角；恢复缺口、核对状态保留。返回实战等待、重新模拟产生新房/新 capture、旧证据不可变及 compact-only 传输通过。
- [x] 同一 0.1.24 候选复验重连后消费继续更新：第 13 回合 34、聚合最大观察下限 68、`gameComplete=false`、`quality=partial`，保留 7 条缺口和各原始会话计数证据。
- [x] 局中 UI、自动演示、测试视角与两类教程未发生变更；未操作游戏、真实伴侣、正式服务器或生产数据库，只启动隔离临时服务。

可复验命令：`node --test tools/live-test/replay-sample-contract.test.mjs`。C# 的 `ReplaySampleCatalogChecks.CuratedSelection` 属于现有 Agent 测试套件；本次另用 `data/live-test/replay-catalog-check-harness/` 的隔离入口运行相同检查，并对全部 4 个本机文件实际调用 `Resolve` 核验大小和 SHA，未修改正式测试入口。

2026-10-24 最终隔离端到端报告为 `outputs/current-match-2026-10-24-agent-e2e-report.json`，状态 passed，SHA-256 `1d0a17d8faffcf36cbe31b3b090efd8006fc78a503b56deb29035b3382aa3feb`。实际运行 0.1.24 Release 候选 `data/formal-beta/build-stage/client-7220e4c8d09b4e8aa242b42efc7c66c4/app/Zoo.Agent.exe`，DLL 文件版本 `0.1.24.0`、产品版本 `0.1.24+9d99c8e174c29f997a21475cca9cc107b1bdcf7b`，exe SHA-256 `8eef85f7f9dc4c7aaa4db4742bac25417524becb56ef8715787cfceca165f5c7`、DLL SHA-256 `7a1e8f00bfad870cd8e044f1032ee2aa532f97250b54c838265a2f70926041f6`；使用独立 worker 构建，精确采集核心与 worker SHA 均在报告。临时随机 PostgreSQL 库与三个随机回环服务均已销毁。

此前 source-build-v4 的通过报告已原字节保存为 `outputs/current-match-2026-10-24-agent-e2e-before-final-report.json`（SHA-256 `394cbe484c9f5def527811f8eebd4b306554a64b461fd84e2222c1039b4df60f`）。首轮暴露的开发视角恢复后丢失早期选择问题保留在 `outputs/current-match-2026-10-24-agent-e2e-first-run-report.json`；采用平台已保存的同设备/capture 会话关系后修复复验通过。最终候选还纳入已认可恢复范围的计数和原始 provenance 投影修复。

服务端按原始解析会话隔离单调计数检查前的候选报告原字节保存在 `outputs/current-match-2026-10-24-agent-e2e-before-counter-fix-report.json`（SHA-256 `169f2b5f530a0ab1d19086dc1258b21e2dff9f61307d7025242dd8f5ee05b3fd`）；该报告第 13 回合消费投影为 null，不能作为计数修复后的验收。后续复验使用相同客户端二进制，修复只涉及服务端投影。

最终候选开发视角与数据库的英雄选择均为 3 条事件 / 1 条确认，饰品为 8 / 5，普通发现为 59 / 38；本次数据库与开发视角中的三类事件数量逐类相等。前一次候选报告普通发现为 60 / 39；两次按选择标识去重均为 20，事件次数差异未用于推断选择次数。该报告不把确认事件次数当作去重的实际选择次数。7 条 `restored_game_snapshot` 缺口仍存在，网页为第 13 回合 complete、`review_required`，观察战斗回合不含第 10 回合，不补造缺失胜负。`independentCombatAudit=false`。

消费计数证据原样保存在 `counterEvidence`：恢复段的 `coinsSpentThisGame` 会重新从该段计数；末段第 13 回合的回合值和分段累计均为 34，开发视角按已观察客户端结论取最大下限为 68，不求和恢复片段。68 来自第 11—12 回合的同一原始解析会话：回合值分别为 24、44，该段累计 68。报告保存各回合语义来源与完整性标记、最新原始语义事件、开发视角的 17 份原始会话/回合 report 和 coverage breaks。最新语义与聚合均为 `roundComplete=false`、`gameComplete=false`、`quality=partial`，原始语义证据包含 `totals:observed_lower_bound`；全部 7 次恢复缺口保留。早期未中断时的客户端 report 原始 quality 可能是 `observed_complete`，该历史声明按来源保留，但服务端已将这些 report 的 `gameComplete` 降为 false，聚合结果明确为 partial。34 和 68 均不能当作整局完整消费总额。本诊断例不进行独立消费审计，不沿用基线的 102 枚断言。

语义结果、模拟房的观察参与者以及开发视角的 `matchPlayers` 均保留了八人 final 名次；模拟房正式 `rankings` 仍有 0 人，网页席位 `rank=null`。这是本轮实际验收结果：缺口守卫要求核对，不能宣称八人正式名次已自动应用，也不能据此还原断线期间的完整击杀与淘汰过程。

守卫位于 `lib/live-test-rankings.mjs:19`（接受会话中有 gap 即不产生完整终榜证明）、`lib/live-test-automation.mjs:217` 和 `:634`（有缺口或未知真实死亡回合不生成自动名次效果）。`lib/live-test-room.mjs:296` 会重新验证证明，`:477` 的终榜效果还会登记淘汰回合并触发相关规则刷新，因此不能仅取消 gap 检查，把第 13 回合的终榜观察时刻当成此前玩家的死亡回合。现有 `tests/live-test-automation.test.mjs:742` 明确保护“恢复后 final 结果不补造原始死亡回合”；`tests/live-test-rankings.test.mjs` 的 5 项专项复验通过。未来如需单独应用已观察终榜，必须另设不填写未知淘汰回合的规则契约，本次未更改此行为。

端到端脚本默认仍验证原十回合基线的独立胜负与 102 枚消费。显式设置 `ZOO_E2E_SAMPLE_ID=reconnect-20261024-13-rounds` 才采用本诊断契约；仅允许已审核的基线与本例两个 ID/SHA，其他输入在启动进程或连接数据库前即拒绝。数据库授权信息只通过进程内环境传递，报告不保存密码。
