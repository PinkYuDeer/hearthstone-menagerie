# 本地回放格式 v1

## 顺序与边界

- replay.jsonl 保存实际观察顺序，不运行卡牌脚本、不预测战斗；保留 sourceId、offset、historical 与 logTime，业务事件另存 events.jsonl。
- 按 CollectorEvent.sequence 推进，以 sessionId/game_started 分局，不按 logTime 或 observedAt 恢复动画时长。
- raw CONTROLLER 可被复用，使用 board_snapshot/perspective 判断实际对位。
- 历史状态不可回写；晚到姓名、定义和来源产生新事件，不提前暴露后续信息。
- 开战快照仅认 combat_setup_complete，同局同回合最多一次；late_snapshot 不能充当开战阵容。
- definitionComplete 为 true 才能解释完整定义省略的默认零值，旧记录缺字段保持未知。
- 仅还原本机或观战视角已揭示信息；隐藏清除当前可见值，覆盖缺口、隐藏手牌、商店中间状态不得补猜。

## 事件

- replay_delta：实体创建、更新、揭示、变形、隐藏、标签及前后值。
- replay_block/replay_attack/replay_metadata：块嵌套、明确攻防实体与原始 META；Target=0 可结合 PROPOSED_DEFENDER，CLR EffectCardId 不能当卡牌 ID。
- shop_snapshot：稳定招募边界的报价与冻结；按钮 PLAY 不能独自证明冻结方向，商店自动变化不能当手动刷新。
- shop_action/tavern_upgraded：按钮操作与已知英雄实际星级变化分别记录。
- recruitment_snapshot/recruitment_trace：阵容、可见手牌、商店、Before/After/Changes/Effects；未知输入来源标 observed_position_change。
- combat_trace：攻击或实际效果的行动者、目标、前后阵容和变化，内层块结束即可记录；父子块共享 steps 按 order 去重。
- trinket_trigger/trinket_gain_card：实际饰品触发或来源链明确的新卡，未知来源不归为给予。
- selection_snapshot/selection_picked：同局按 choiceId 配对候选与选择，候选不代表结果。
- player_snapshot/player_changed：观察时玩家状态与前后变化，初见等级、单张金卡或身份补全不冒充升本、三连或血量变化。
- log_observation/log_packet：可见字段变化与原始包摘要；动画、候选和 PowerTaskList 重复历史不重复推进伤害或状态。
- unused_log_entry：完整保留未利用字段、未解析行、来源与上下文；保存未知标签不等于已解释其用途。
- entity_origin：明确来源链，CREATOR_DBID 只识别卡牌，不猜具体实体；购买/发现追加获得方式，不删除出生来源。
- dark_gift_opportunity：只在确认主动按钮时保存余次，实际次数来自 TAG_SCRIPT_DATA_NUM_2，不用候选等级或等待回合代替。
- game_started、round_changed、perspective_changed、combat_result、coverage_gap 提供阶段与可信度上下文。

## 状态恢复

- ReplayState.Apply 按序接收 typed 或 JSON 事件；GetEntities/GetPlayers 仅暴露当前序号已知状态，后退须 Reset 后重放。
- EntitySnapshot.effects 的定义关键词与实际实体 tags 分别保存；说明提到关键词不代表已获得或已触发。
- Recruitment 状态在进入战斗或新局时清空，不把旧商店当当前状态。
- 运行已构建 Replay，使用 `--events <replay.jsonl> --at-sequence <序号> --out <zoo-work分类目录>` 输出 replay-state.json；省略序号恢复到末尾，中间空缺落在前一事件。
- 未利用日志界面最多缓存 5000 条，界面截断不裁剪离线完整记录。
- 回放只能播放已记录结果，不能恢复原版音效、镜头、动画、隐藏操作或随机种子。
