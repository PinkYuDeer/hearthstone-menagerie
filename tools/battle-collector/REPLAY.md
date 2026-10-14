# 本地回放记录格式（版本 1）

0.1.4 在采集目录保存 replay.jsonl。它是客户端实际观察到的顺序记录，不运行卡牌脚本或预测战斗。与 raw.jsonl 保留同一 sourceId、offset、historical 和 logTime，方便核对原始日志。events.jsonl 继续保存业务事件，高频 replay_* 只写 replay.jsonl。

## 推进顺序

按 CollectorEvent.sequence 推进。不同游戏由 sessionId / game_started 分开。不要用 logTime 排序：一个完整战斗的服务端结果可能在同一时间戳打印。observedAt 是采集到该行的时间，也不是原版攻击动画时间。

事件包括：

- replay_delta：实体 create/update/reveal/transform/hide/tag。tag 包含全部已观察标签、原值与新值；CardId、Name 与 PlayerId 为该次观察值。
- replay_block：效果块 start/end、类型、嵌套深度与当时可识别的行动者/目标。
- replay_attack：明确攻击方和受击方实体。Target=0 时结合 PROPOSED_DEFENDER 记录实际目标。
- replay_metadata：原始 META_DATA / Info 行；保留效果结算证据，不把 CLR 类型名 EffectCardId 误当卡牌 ID。
- shop_snapshot：招募阶段外层效果块结束后观察到的酒馆报价，包含随从和 BATTLEGROUND_SPELL，保留冻结等标签。
- shop_action / tavern_upgraded：按钮 PLAY 操作与已知英雄的实际星级增加分别记录。
- recruitment_snapshot：稳定招募边界的己方阵容、可见手牌、商店、冻结和酒馆等级。
- recruitment_trace：操作/实际效果/位置变化的 Before、After、Changes 与 Effects；法术关联外层操作内已观察的 PLAY/POWER/TRIGGER，保留实体目标及实际属性前后值。同一状态的快照和轨迹在界面合成一行，磁盘仍保留完整事件。
- 0.1.15 的 recruitment_trace.action 增加 trinket_trigger / trinket_gain_card：实际饰品触发，或新进己方可见手牌 / 棋盘且来源链明确指向该饰品的卡牌。嵌套同来源 POWER 合并；未知来源不会归为给予。效果刷新继续保存 refresh_shop_effect 和 Refresh 信息。
- combat_trace：每次攻击或可见战斗效果的行动者、目标、前后阵容及实际属性/词条变化；攻击自身块结束即记录，不等待外层块完成。
- 0.1.15 的 combat_trace.action 增加 trinket_trigger，包含嵌套饰品激活的实际状态和步骤，在战斗过程展开详情中展示。父子块共享的步骤继续按 order 去重。
- 0.1.9 的 combat_trace.steps / recruitment_trace.steps：按观察顺序保存随从状态前后、掉血/治疗、破盾、死亡/离场、明确复生或召唤、属性和词条变化；context 保存当时的效果块、来源实体与原始 triggerKeyword，timing 为有据的时机标注。相同步骤被父子效果块引用时保持相同 order，整段过程展示按该编号去重。新增字段可选，旧记录可继续读取。
- player_activity：已确认玩家的升本、护甲增加、三连计数增加；保存玩家、旧值、新值、来源及证据。首次观测或仅出现一个金色随从不能产生三连事件。
- log_observation：资源、任务进度、下轮对手、伤害上限或英雄技能状态的可见字段变化，fields 保留该次观察时的相关字段；first_tag_observation 只代表初次读到值。
- 0.1.14 的 log_observation 增加可选 cardId 和已验证字段分类；秘密神明使用 objective 类别，完整定义可观察初始 0/4，实体移除清理时不输出进度。其他技能、饰品、战斗、金币费用、回合计数和效果参数的动态变化保留原始字段及前值。
- log_packet：按客户端数据包聚合的 META_DATA / Info、SUB_SPELL、DebugPrintOptions 和任务队列摘要。category、operation、summary、context、rawLines、details 保留解释与原文；details 包含关联实体、候选及限制原因、残包完整性。动画与候选不推进游戏状态或重复伤害。客户端 PowerTaskList 仍只读取调度摘要及名称，不重放属性。
- selection_snapshot / selection_picked：日志明确揭示的选择来源、候选及确认选择。按同局 choiceId 配对，不将候选当作最终选择。包括饰品和黑暗之赐发现。
- player_snapshot：初始稳定观测、回合招募/战斗边界、回合内变化和结束时的玩家状态。包含当时的名字、英雄、当前/最大生命、DAMAGE、护甲、星级与名次；后续观察不会修改历史。
- player_changed：单名玩家的 Before / After 与观察原因，逐条保留同一回合内的治疗、生命上限增加和护甲变化。名字和身份信息补全也产生新状态，不能视作生命变化。
- player_changed.source / combat_result.source：有据的英雄攻击来源或当前效果块关联。来源未明确时不从以前回合沿用。
- player_names_restored：严格匹配同一日志开局后恢复旧采集确认过的姓名绑定；接下来的 player_changed 记录补全时刻，不改写以前的状态。
- game_started、round_changed、perspective_changed、board_snapshot、combat_result、coverage_gap 等提供阶段和可信度上下文。

raw CONTROLLER 只是游戏的控制侧，可在战斗时被重用为其他玩家。对阵和被观战者使用对应 board_snapshot/perspective，不把控制侧数字直接当整桌固定玩家 ID。

0.1.8 的界面将每回合 combat_trace 折叠为一行“战斗过程”，点击展开碰撞。汇总行实时更新且保持相同的回合标识；展开的明细按 sequence 倒序，磁盘事件不折叠，后续播放器仍按 sequence 正序还原。

EntitySnapshot.effects 保存已明确关联的黑暗之赐：kind、entityId、cardId、name、text、definedKeywords 与 evidence。通过 DARK_GIFT_ENTITY 或明确的战斗复制链关联；定义晚到时生成新的状态，不补写过去。definedKeywords 是卡牌说明中的定义，实际生效的圣盾、复生、嘲讽等仍读取对应实体当时的 tags。ReplayState.GetEntities() 仅暴露当前序号已揭示的效果和关联，不提前显示后续信息。

0.1.13 的 EntitySnapshot / replay_delta 增加可选 definitionComplete。完整实体定义结束会产生 update 增量并置 true，新的 FULL / SHOW / CHANGE 定义期间为 false；旧记录未包含该字段时保持未知。此标记用于解释完整定义中省略的默认零值，不把只有部分 TAG_CHANGE 的实体当成完整观测。累计受伤可由已知最大生命减当前生命取得；UI 不显示不存在的入场前状态或空来源说明。

界面中黑暗之赐的候选与已选事件按同局 choiceId 合为一条“打开黑暗之赐”。下方仍展示全部候选的赐福，后到定义产生新的选择状态，过去事件保留其当时已知值。

0.1.6 的 board_snapshot.trigger 明确保存采样边界：combat_setup_complete 才是进入战斗时的阵容；late_snapshot 是缺少开战信号后的诊断快照，不能充当开战阵容。开战快照每局每回合最多一次，不受质量字段（身份未知、观战或日志缺口）影响。玩家界面按回合整理入口；磁盘继续保留每次真实状态变化。

## 本地还原

0.1.12 新增 `unused_log_entry`，单独完整写入 `unused-logs.jsonl`，同时保留在 events / replay 中。data 包含 category（unused_tag、unresolved_tag、metadata、unparsed_line）、operation、可确认的 entityId / playerId / name / cardId、tag / value / previousValue、rawText、reason、context；外层事件保存对局、回合、阶段、时间、sourceId、offset 及补读标记。原文不截断。未知字段继续进入 replay_delta，并按每次出现保留审计条目；审计不会推断新游戏行为，ReplayState 可以忽略审计事件继续正常还原。

“未利用”依据当前功能支持清单；已保存在实体标签中的未知字段仍属未利用。通用脚本参数和费用按具体实体用途判断。元数据只保留原文而未解释时单列；无解析分支的输入另列未解析行。重复 PowerTaskList 历史沿用既有忽略规则，仅 raw.jsonl 完整保存。窗口只缓存最新 5,000 条，磁盘不随窗口截断，新对局不删除本次运行历史。

0.1.10 新增 `entity_origin`（entityId、origins）与 `dark_gift_opportunity`（playerId、buttonEntityId、remaining、used、evidence）。EntitySnapshot.origins 保存来源类型、实体、卡牌、名称、回合、观測行序和依据；购买 / 发现是追加的获得方式，不删除出生来源。明确 CREATOR、DISPLAYED_CREATOR、COPIED_FROM_ENTITY_ID 沿链解析，CREATOR_DBID 只识别卡牌；未知来源不补猜。已确认来源卡牌不会因源实体后来变形而改变。后到定义写新事件，不回填旧事件。

SelectionFrame.origin 表示主动 / 技能 / 饰品提供者；opportunity 只在已确认具体主动按钮时保存选择当时余次。实际次数变化单独保存，字段 `TAG_SCRIPT_DATA_NUM_2`，不是候选等级或等待回合。RecruitmentTrace.refresh 提供 kinds、buttonCost、freeBefore、freeAfter、sources、evidence；多个 kinds 可并存。普通日志用户刷新为 refresh_shop；特殊效果的明确刷新块与商店更新为 refresh_shop_effect，不声称手动点击。未选饰品不能构成特殊刷新来源。

ReplayState.DarkGiftOpportunities 及 replay-state.json.darkGiftOpportunities 可按序还原主动余次，新局清空；GetEntities().origins 重建当前序号可见来源。旧录制缺少这些新增可选字段时保持空 / 未知。

Portable ReplayState.Apply(CollectorEvent) 可从 typed 数据或反序列化 JSON 顺序重建实体和标签。GetEntities() 提供当前实体列表；GetPlayers() 提供该序号的玩家状态，包括回合内变化；CoverageGap 表示覆盖缺口。后退重放需 Reset 后从开始推进。

0.1.7 的 ReplayState.Recruitment 和命令行 replay-state.json.recruitment 提供该序号的招募状态；进入战斗或新局时清空，避免把旧商店当作当前战斗状态。位置没有明确用户输入证据时标为 observed_position_change；自动买卖缩位不能当作用户换位。

开发命令可还原任意已记录序号：

```powershell
dotnet run --project tools/battle-collector/src/Zoo.Collector.Replay -- --events <采集目录/replay.jsonl> --at-sequence 500 --out outputs/replay-step
```

输出 replay-state.json，包含该序号的 entities、players 与 recruitment。省略 --at-sequence 则还原至文件末尾。不存在的中间序号落在其前一个已记录事件。程序没有动画播放器；此命令使采集数据可检查并能直接供后续播放器使用。

## 数据边界与验证

只能还原本机或被观战玩家视角实际揭示的信息。手牌/未揭示实体、中断期间变化、商店中途覆盖缺口不能补猜；隐藏事件清除当前卡牌可见值。商店快照为 observed_entities，不宣称每次都完整；过程保留在增量流中。

真实片段验证了 429 攻击 655、破盾、655 死亡及 680 复生为 1 血；刷新后还原四张随从与一张酒馆法术。补充测试头、观战测试标记与脱敏名字均只在测试文件中，不当作真实观战验收结果。

盒子本地前端显示其原生回放入口带 id/url/round 参数；末次阵容和购买/升本统计与完整回放不是同一份记录。本机未提供可验证的完整盒子回放文件。本实现自写事件格式，未复制盒子播放器或调用其网络服务。

