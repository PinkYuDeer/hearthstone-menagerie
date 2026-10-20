# 固定本机日志示例

伴侣的“日志模拟”页使用固定示例清单。原始日志保存在工作区的 `data/live-test/replay-samples/`，不在采集后台缓存目录，不随客户端打包，也不发送到服务器。服务器仍只接收本机解析出的事件。

在项目根目录运行 `node tools/live-test/prepare-replay-samples.mjs`，随后在伴侣“日志模拟”页点击“刷新列表”。准备脚本只读以下固定来源，验证大小、SHA-256 与本机对局边界后生成三份固定单局和本机 `catalog.json`；来源不符时拒绝生成。清单、日志均由 `data/` 的现有 Git 忽略规则覆盖。

- `baseline-20261016-10-rounds`：10 回合，32,757,744 字节。来自 `data/live-test/saved-games/20261016T205100Z-three-games/baseline-source.Power_old.log`。已有独立十场战斗审计，包含冰箱阻挡。SHA-256 为 `aaeb0dd63dba926d6508b7a5545e2449922f48d3b7a7fe2e572be2c7f62acb23`。
- `combat-20261019-10-rounds`：10 回合，30,500,963 字节。来自 `C:/Program Files (x86)/Hearthstone/Logs/Hearthstone_2026_10_19_17_14_18/Power.log` 的完整文件。对应英雄攻击与血甲结算审计。SHA-256 为 `a2c7788687fba659c0530f5e77d897228450317a4cea29924d17a0a8427051f9`。
- `full-20261018-13-rounds`：13 回合，51,543,125 字节。来自 `C:/Program Files (x86)/Hearthstone/Logs/Hearthstone_2026_10_18_16_51_00/Power_old.log` 的首局，从文件开头到下一次独立 `CREATE_GAME` 之前，未改写字节。对应多局淘汰/最终名次审计的首局。SHA-256 为 `44ca39186e1b18aa1ac5e14b3c172b8cec88740c318a70e51510f1d413fadf7b`。

三份样例均观察到一个独立开局、结束状态、从 1 开始的连续 TURN、无重连标记及完整末行。这里的“完整”仅表示这些本机边界检查通过，不能证明客户端输出了所有事件，也不表示本机玩家退出后仍观察到其余七名玩家的全部比赛。

三份旧 `three-games` 归档清单实际均为 `games: []`、`completedGames: 0`，因此没有把它们声称为已保存的三局。第一项使用的是其中独立保存、明确不计入后续三局的基线。

Agent 的 `simulationSamples` IPC 提供标题、回合数、字节数、完整程度和文件是否可用。列表刷新仅查看元数据；显式选择和开始时才进行 SHA-256 检查。`simulationSelect { sampleId }` 只解析本机清单里的单纯文件名，拒绝绝对路径及目录穿越。示例仅对回环地址的本机测试网站开放；普通网站禁用，缺少本机清单时不提供示例。

本次修改涉及伴侣的模拟输入选择，没有修改正式局中控件、弹窗或动画；选手教程、裁判教程、网页自动演示和测试视角继续复用原正式局中 UI，无需添加模拟控件副本。
