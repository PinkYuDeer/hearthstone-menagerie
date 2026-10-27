> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../../../docs/architecture/architecture.md)和[runbook.md](../../../docs/operations/runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# 真人单机采集陪测：现有事实契约

核对日期：2026-10-15。只读核对当前仓库 Core、StreamingParser、平台存储与旧赛事引擎；未打开用户日志，未启动游戏、采集器或身份桥。本文中的解析产物来自仓库 6 个 `.powerlog` 样例。样例本身不构成当前炉石版本实机验证。

## 可直接实现的结论

1. 可以自动展示真实游戏回合/招募或战斗阶段、本地观察席位、当前实际对手、已经观察到的完整战网名、持久英雄生命和护甲。可以把已证明的局部事件送入旧赛事引擎，保留证据及幂等命令。
2. 单台机器不保证一次看到 8 个完整 BattleTag，也不保证拿到所有远端对局、所有出局先后、全局冠军或全部最终名次。7 个陪测席位可以进行赛事网站上的声明和确认，不能为其捏造炉石操作和比赛事实。
3. 身份必须区分 `gamePlayerId`、完整 `BattleTag`、`account.hi/lo`、网站 `roomPlayerId`。`PlayerID=16` 等 dummy 是复用的场景控制器，不能当实际远端玩家。裸名只可展示，绝不可自动补后缀或当完整身份匹配。
4. 首期有证据即可自动登记的动物候选：猫头鹰 23 的明确胜负、刺猬 21 的单次达标伤害、雄鸡 24 的“勇”；本地对局中的明确致命英雄攻击还可作为白狼 17、蜘蛛 18、火烈鸟 25 等的正向击杀证据。所有候选仍须经过动物生效窗口、实际目标、复制/共生、免疫/反弹等旧引擎规则检查。
5. 首期不应自动给出的结论：未知结果当平局、未观察升级当没升级、未观察击杀当零击杀、当前榜位当最终名次、空数组当完整空阵容、本地结束当全房间比赛结束。

## 数据外壳与消费顺序

`tools/zoo-platform/src/Zoo.Parser.Worker/StreamingParser.cs:9` 定义：

```json
{
  "factId": "稳定摘要", "kind": "combat_result",
  "payload": {
    "eventId": "Core稳定事件ID", "sequence": 104,
    "kind": "combat_result", "sessionId": "CREATE_GAME会话ID",
    "gameRound": 2, "phase": "combat",
    "observedAt": "2026-10-15T08:00:00+00:00",
    "sourceId": "sourceEpoch", "offset": 5948, "historical": false,
    "data": { "round": 2, "localPlayerId": 8, "opponentPlayerId": 4,
      "outcome": "loss", "damageApplied": 3, "healthLost": 0,
      "armorLost": 3, "lethal": false, "quality": "partial",
      "issues": ["log_local_binding"] }
  },
  "capability": "battle.outcome.v1", "status": "observed",
  "evidenceRefs": { "inputSeq": "2", "sourceEpoch": "sourceEpoch", "offset": "5948" },
  "coverage": { "hasGap": false, "windowComplete": false,
    "perspective": "source_observation", "inputSeq": "2" },
  "parserVersion": "0.1.0", "revision": 1
}
```

上例是 `live-bg-controller.powerlog` 的真实解析字段形状，省略了若干可选字段。**绝大多数事实的数据在 `fact.payload.data`，不能误读成 `fact.payload`。** `identity_candidate` 是例外，见身份段。

`services/platform/store.ts:324` 在同一事务写事实、推进 checkpoint、写 `facts_committed` outbox。`platform_facts.input_seq` 是整批提交的 `throughInputSeq`，不是每个事件发生时的 inputSeq。一个批次内许多事实共享该列，SQL 无额外排序时不能依赖行返回顺序。应按 run 内 `payload.sequence` 处理 Core 事件，并以 `(runId,factId)` 去重；身份候选用 `evidenceRefs.inputSeq` 排入独立候选流。`sequence` 会因 Worker 过滤 replay/trace 而跳号，跳号不是丢失证明。

Core 稳定事件 ID 来源是 sourceId、字节 offset、该行内事件 ordinal 和 kind；会话来源是 CREATE_GAME 的 sourceId+offset。新 CREATE_GAME 建新会话；不得把上一会话名字/阵容/回合延续到下一局。不同 parser run 或解释版本不得混成一个事实流。

Worker 过滤 `replay_*`、`combat_trace`、`recruitment_trace`、`shop_snapshot`、`recruitment_snapshot`（`StreamingParser.cs:155`）。不能在平台端假设这些详细事件存在。它保留 `unused_log_entry`、`log_packet`、`log_observation`，但这些原始观察不能直接等同已完成的语义判定。

## 确定存在的 kind 与字段

- `game_started`：`payload.sessionId`；`data.identityPending=true`。该事件只证明 CREATE_GAME，尚不证明身份或回合。Core `CollectorEngine.cs:145`。
- `player_registered`：`data.entityId, playerId, account:{hi,lo}`。BG 常只有本地真实账号与 dummy 两个 Player 声明；Account 两段都是十进制字符串，不能转 JS Number。`CollectorEngine.cs:167`；`Models.cs:20`。
- `identity_observed`：`data.battleTag?,account?,gameUuid?,players[],source,observedAt,diagnostic?,isSpectating?`。平台通常能得到的 Core 自动来源是 `battlegrounds_log_local`，其 BattleTag 仍可能不存在/只有裸名。`CollectorEngine.cs:489`。
- `player_name_observed`：`data.playerId,name,source='combat_player_tag'`。来自 `TAG_CHANGE Entity=对手名 tag=BACON_CURRENT_COMBAT_PLAYER_ID value=实际玩家ID`，可逐个补齐相遇对手；不保证全体 8 人，名字也须单独验证完整格式。`CollectorEngine.cs:240`。
- `round_changed`：`data.turn,round,phase`；`round=(turn+1)/2` 取整数，奇数 TURN 为 recruit、偶数为 combat。`payload.gameRound/phase` 已同步。`TURN=0` 不推进。`CollectorEngine.cs:411`。
- `combat_started`：`data.round`，旧 marker 2022 从 1→0 产生；它没有双方身份和布阵，不足以独立判技能。`CollectorEngine.cs:426`。
- `player_snapshot`：`data.boundary='initial'|'round_start'|'intra_round_change'|'game_end'`、`players[]`、`perspective`、`quality`。每个玩家为 `playerId,name?,account?,heroEntityId?,heroCardId?,health?,armor?,placement?,tavernTier?,maxHealth?,damage?`。这是持久英雄状态的首选输入。`Models.cs:42`；`CollectorEngine.cs:620,688`。
- `player_changed`：`data.playerId,before?,after,reason,source?`。`before/after` 是上述 PlayerSnapshot，`source` 只有生命变化且可定位来源时才出现。`CollectorEngine.cs:707`。
- `player_state`：`data.entityId,tag,value,players[]`。这是即时、逐标签观察，其 Players() 可暂用战斗拷贝；不应用它覆盖持久生命或立即裁定出局。`CollectorEngine.cs:438`。
- `board_snapshot`：`data.round,phase,localPlayerId?,opponentPlayerId?,friendlyBoard[],opponentBoard[],players[],quality,perspective,trigger`。`trigger='combat_setup_complete'` 是 3533 从 1→0；`late_snapshot` 是缺少开始阵容时的降级结果。实体含 `entityId,cardId?,controller?,playerId?,zone,position?,cardType?,attack?,health?,maxHealth?,armor?,tags,definitionComplete?` 等；tags 为原始字符串。`Models.cs:28,51`；`CollectorEngine.cs:741`。
- `combat_result`：`data.round,localPlayerId?,opponentPlayerId?,outcome,attackerEntityId?,defenderEntityId?,attackValue?,damageApplied?,healthLost?,armorLost?,damageCap?,lethal?,quality,issues[],perspective,source?`。`damageApplied=实际生命损失+实际护甲损失`，不能拿 `attackValue` 代替；`lethal` 指被攻击英雄的结算生命≤0。源为 `hero_attack` 时携带实体引用。`Models.cs:55`；`CollectorEngine.cs:756`。
- `shop_action` / `tavern_upgraded`：`data.action,observation,playerId?,targetEntityId?,targetCardId?,targetName?,fromTier?,toTier?,evidence,playerName?`。`shop_action.action='upgrade_tavern'` 是按钮 PLAY 记录；`tavern_upgraded` 是持久英雄已知等级上升，后者更直接证明完成升级。还有买/卖、刷新、锁定记录。`Models.cs:61`；`ShopActionParser.cs:22`；`CollectorEngine.cs:395`。
- `player_activity`：`data.playerId,name?,action,fromValue?,toValue?,evidence,source?,cardId?`，动作包含 `upgrade_tavern,triple,gain_armor`。升级可与 tavern_upgraded/按钮同义重复，须按 `(session,round,player,fromTier,toTier)` 合并。`ProcessTracing.cs:86`。
- `log_observation`：`data.category,entityId,playerId?,name?,tag,beforeValue?,value,fields,evidence,cardId?`。`category='next_opponent'`, tag `NEXT_OPPONENT_PLAYER_ID` 可显示预期下轮对手；第一次定义常不发该事件，不保证每次都有。它是预告，不应替代实际开战对手。`UsefulLogObservations.cs:30`。
- `game_ended`：`data.players[]`；GameEntity `STATE=COMPLETE|3` 触发；前面还会有 `player_snapshot(boundary=game_end)`。前者 Players() 仍可能战斗拷贝，优先读后者 HistoryPlayers。这里只证明该观察客户端的游戏结束，不证明七个远端都已完赛。`CollectorEngine.cs:440`。
- `coverage_gap`：`data.reason`，可能还有 `disconnectIntent='unknown'`。`session_interrupted`、`spectator_ended` 也不是完整完赛证明。

capability 映射只有：`combat_result → battle.outcome.v1`；`board_snapshot → battle.startBoard.v1`；`round_changed → game.phase.v1`；`game_ended → game.end.v1`；`shop_action/tavern_upgraded/player_activity → recruitment.action.v1`；其余 Core kind 都为 `game.observation.v1`。不能只按 capability 丢掉 player_snapshot 和身份事件。

## 身份绑定的硬边界

`ResolveLocal()` 在明确 BG bartender 标记、恰好两个 Player 账号、一个非 0/0 且非 dummy、一个 0/0 dummy、不是已知观战会话时，按日志视角确定本地 playerId。它识别的是观察视角参与者，不是操作系统用户已登录战网账号的独立验证。例中本地 PlayerID=8、dummy PlayerID=16、实际对手 PlayerID=4。

`Opponent()`（`CollectorEngine.cs:552`）优先读 dummy 上 `BACON_CURRENT_COMBAT_PLAYER_ID`，其次本地 Player 上 `NEXT_OPPONENT_PLAYER_ID`。`Owner()` 把 dummy 的阵容所有权归给实际对手。因此 `board_snapshot.opponentBoard[].controller` 可能已经是 4，但 `tags.CONTROLLER` 仍为字符串 `16`。判断对位应使用显式 `opponentPlayerId`。不能拿 dummy 的 Account=0/0、名字或位置下标匹配网站席位。

完整标签可用仓库既有 `^.+#\d+$` 形状检查，再做网站统一清洗；缺后缀保留为 `displayName`，状态 `identity_pending`。`RecruitmentTracing.cs:34` 的 ParticipantName 只是优先显示完整标签，没有把所有名字变成完整标签。两个同名不同 # 后缀是不同人；两个 account.hi 相同但 lo 不同也是不同人。

平台的 `identity_observation` **不会调用** Core.ObserveIdentity。`StreamingParser.cs:113` 只输出：

```json
{"kind":"identity_candidate","capability":"identity.candidate.v1",
 "status":"pending_association",
 "payload":{"kind":"identity_observation","observedAt":"...",
   "relatedSourceWatermarks":[{"sourceEpoch":"...","offset":"..."}],
   "payload":{"gameUuid":"...","players":[],"provider":"..."}},
 "coverage":{"windowComplete":false,"association":"unresolved"}}
```

候选 payload 保留整个 observation，无 Core sessionId，业务数据在 `fact.payload.payload`。即便 provider 自称 verified，也不可按到达时间把它挂到当前游戏；必须以采集 source watermarks、唯一 CREATE_GAME 区间、GameUuid/Account 等证据完成显式关联。现有 `Zoo.Agent.AgentHost` 的常规 Tick 路径只采集文件并上传，没有实际调用旧身份桥来发布该 observation；SpoolStore 仅允许存此类型，不能据此称已经接入全员身份。

旧身份桥 `Zoo.Collector.IdentityBridge/Program.cs:181` 可尝试读取本地 BattleTag 的 Name+Number，读 lobby Players 的 Name/Account/HeroCardId；`ParticipantIdentityFallback.cs:11` 可按同一个账号查 presence 缓存补后缀，失败就保留裸名。该能力不保证八人全成功，也尚未连到新 Agent 的身份上传路径。Core 的旧式大厅映射允许 playerId/Account 唯一匹配，或双方英雄 CardId 唯一时匹配；绝不按裸名或列表位置匹配（`CollectorEngine.cs:607`）。

陪测房建议维护 `bindings[sessionId][gamePlayerId]={roomPlayerId,fullBattleTag?,account?,evidenceFactIds}`。设备配对的本地席位先与本地完整身份吻合；七个自动席位可以在**测试房限定模式**按新观察到的真实远端完整标签逐一认领空闲陪测席位，记录这是一种房间映射；已有绑定绝不因新局 playerId/显示名恰好相同而静默继承。仅观察到裸名时保留待识别席位，不能宣称该完整标签已匹配。

## 覆盖与缺失语义

- Worker 对所有 Core 事件始终写 `coverage.windowComplete=false`（`StreamingParser.cs:172`）。`status=observed` 只代表正向观察。
- transport source_gap/partial bootstrap/invalid UTF-8 会把 Worker hasGap 置真，而且当前实现它在新 CREATE_GAME 后也不清零。消费端仍应按会话管理缺口原因和受影响窗口，不能自动把整 run 的旧缺口忽略。
- **重要实测问题：Core 自行发出的 coverage_gap 不会把 Worker.hasGap 置真。** 例如 replay-battle 缺 CREATE_GAME，事实是 `kind=coverage_gap` 且 `data.reason=missing_create_game`，但外壳仍 `status=observed,coverage.hasGap=false`。消费端必须监听 kind，不能仅看外壳。
- `combat_result.quality='partial'` 不一定所有字段都不可用。例中只有 `issues=['log_local_binding']`，伤害与真实对位均明确；可以在完整标签及网站席位已绑定后使用其正向伤害。`missing_health_or_armor/local_identity_unknown/coverage_gap/hero_attack_not_observed` 则影响相应证明。
- 没观察到英雄结算时 `outcome='unknown'`，不会输出 tie；`EndCombat()` 也可能在下一回合或会话中断时产出 unknown。不能把未知自动填平局。
- capture_closed 只是运输封口，active 时仅输出缺口 `capture_closed_before_verified_game_end`，不会调用 FinishInput 造游戏结束或战斗结果（`StreamingParser.cs:127`）。

## 出局、名次与击杀

`PlayerSnapshot.placement` 来自 `PLAYER_LEADERBOARD_PLACE`，是当时榜位；活人也有榜位。不存在独立 `player_eliminated`/`player_final_placement` 语义 kind。Core 没有把 PLAYSTATE 实现成出局事件；它可留在 `unused_log_entry`，该原始字段不能在未验证实体归属时当远端淘汰。

可优先形成带证据候选：持久 `player_changed` 已知正生命→≤0，或明确 `combat_result.lethal=true` 的英雄攻击（outcome win 时被害者为实际对手；loss 时为本地）。如果还拿到同一持久英雄的明确有效 placement，可按**该名次**填席位并补回合。致命结果未携带 placement 时只能自动记击杀/出局候选，不能凭到达顺序指定速八、速七等。自伤、投降、技能强制淘汰、清理归零不能反向造对手击杀。

`HistoryPlayers()`（`CollectorEngine.cs:620`）专门过滤战斗拷贝、临时/移除实体，保留持久英雄状态，防止新战斗拷贝把生命重置。`player_changed` 同一轮的输出顺序是遍历玩家 ID 的顺序，不能证明真实出局先后。榜位=0、null、冲突或同回合顺序不明须保留待确认。

旧引擎 `lib/tournament.mjs:1854 record_elimination` 按收到次序填最后空名次，会对同时出局造成错误；有证明名次时用 `rank`（1824）精准填 `{rank,playerId}`，另用 `set_elimination_round`（1904）填有证明的回合。`rank/record_elimination` 会自动推定最后一名存活者为冠军，接入层必须确保全部七个出局来源确实完整，不能用 7 个模拟席位的默认状态触发。

`game_ended` 不是完整 rankings。全员最终名次必须有 8 个唯一 website playerId 和 1–8 唯一有效名次；本地先出局后停止日志时，远端后续名次保持未知。用于全局技能的“零击杀”“首个全局击杀”“最后出局者”“整轮存活名单”也需完整全局证据。

## 首期动物与事实动作

### 可实现正向自动登记

- **猫头鹰 23**：已批准声明、当前生效窗口内，`combat_result.outcome=win|loss` 且 local/opponent 均绑定，转 `record_skill_battle` `{skillRequestId,opponentId,gameRound,outcome}`。如果技能主体是对手，win/loss 反转。旧引擎 `lib/skills.mjs:1033` 负责黄昏和白昼/黑夜规则；不造 tie、不补未观察回合。
- **刺猬 21**：`damageApplied>=10`，来源英雄攻击且受伤者恰为技能实际主体，可转既有达标伤害登记或非致命 `record_combat`（明确 `lethal:false`）。同一人同一反甲去重。伤害取实际生命+护甲损失，不取 attackValue。若 damageApplied 缺失，或仅知道 healthLost 而护甲损失未知，不自动达标。规则 `skills.mjs:588,1403`；赛事动作 `tournament.mjs:2344,2588`。
- **雄鸡 24 勇**：同一 session/round 的 `board_snapshot.trigger=combat_setup_complete` 上双方英雄 health 均已知且对手 health>主体 health；同一对位明确胜利并造成实际伤害≥10，转战斗记录 `{metric:'courage',selfHealth,opponentHealth,damage,opponentId,gameRound}`。生命比较不含护甲。late_snapshot 不证明开战生命，后续 player_snapshot 也不能回填开战值。`skills.mjs:1049`。
- **真实击杀正事件**：明确 hero_attack、双方绑定、伤害>0、lethal=true、无杀伤字段/身份歧义时，按 outcome 决定 killer/victim，转 `record_combat` 并明确 `lethal:true`；可触发已有白狼/蜘蛛/火烈鸟等结算。不能附带臆造 `alivePlayerIds`、killable、全局击杀总数或全局首杀。`skills.mjs:1011`。
- **小猫 8/兔子 9 的已发生升级事实**：tavern_upgraded 或有效 player_activity 的 upgrade_tavern 证明该玩家该轮确实升本。可用于“必须升级”的局部执行完成；在“不得升级”要求下可提确定违规证据。反弹/熊免疫先交旧引擎求实际要求。未看见其它七人升本不能给他们判违规或通过。

### 只给证据候选或保持人工

- **狐狸 10**：开始快照实际对手/阵容可显示；观察到 7 个明确上场实体可证“最多6只”违规。6个或空数组不自动等于完整阵容通过；缺 combat_setup_complete、定义未全、缺口时需降级。
- **穿山甲 15**：前两轮观察到受限玩家有明确上场随从可提违规；空阵容不证明整个招募阶段从未上场，七席不可凭本机默认通过。
- **苍鹰 16**：`player_snapshot.boundary=initial` 明确只是首次稳定观察，源码已说明并非原始开局生命/护甲证明。需要完整开局八人初甲证据；不能拿加入中途第一帧凑表。selection_picked 的 active_dark_gift/server_confirmed 可以逐次证明本地明确选择，但 offered、剩余机会、展示效果不等于使用；远端整局≤2无法从本地证否。
- **孔雀 22**：现有 `CardDefinition` 没种族字段，Core 没有稳定的按卡牌解析种族/双种族/中立能力；Entity.tags 仅保留可能存在的 CARDRACE，缺失不是中立。首期保持人工或单独加入有版本的权威种族表与标签映射；不能从名字/文本猜。
- **狗 27**：现有事实没有可靠“战斗开始时可被击杀”语义；damageCap 有时存在但不是完整击杀可能性证明，不能仅从低血/本次伤害/最终活着推出 killable=true。保持人工。
- **雄鸡 武/仁**：武要已证明冠军+最后回合剩甲；仁要该技能主体本局真正首次击杀与回合结束全员存活。主体为本地且从开局完整采集时可证明其个人首杀；远端主体的首次相遇击杀不能证明是其本局首杀。单机终局也不一定冠军。
- **狮子 1、河豚 26、熊猫 20 特殊时点、火烈鸟25零击杀罚分、猴子14八人名次、鼠鼠3/小鹿4/鸳鸯19结算**：依赖真实全局顺序/完整名次/否定窗口的部分保持待证。熊/乌龟/臭鼬/鹦鹉及锦鲤中的网站规则、声明、骰子可由既有引擎自动执行，但不能宣称是炉石采集证明了其场内操作。

## 建议的确定性投影接口

使用纯函数 `projectFacts(previous,orderedFacts,{runId,roomId,roomRoundNumber,bindings}) → {state,proposals}`；业务动作另行事务执行。

state 至少包含：`activeSessionId`、每会话 `round/phase/ended/gapReasons/perspective`、`playersByGameId` 的持久状态、`names` 与独立 `fullBattleTag`、`boardsByRound`、`resultsByRound`、`seenFactIds`、`evidenceByProposal`。不得把 HTTP 请求当前时间当事实时点；用 observedAt/inputSeq/sequence 与显式 round。

1. 只读当前 run/当前 interpretation；先去重，再按 Core sequence 消费。CREATE_GAME 重置本局投影，并保存旧会话审计。新会话是否接入当前网站局，要由房间明确活动 capture/session 关联决定，避免用户刚创建测试房即消费之前对局。
2. `player_snapshot`/`player_changed` 维护持久状态；`player_name_observed`/identity 只补有证据名字与绑定。`board_snapshot` 是不可变的当轮快照，不被之后属性变化覆盖。
3. `round_changed` 只推进到观测 round/phase，不自行按时钟增加；实际 gameRound 与网站多局 roundNumber 分开。允许中途加入从第N轮展示，但此前缺口不补默认值。
4. 对每个技能输出 `proven`、`pending_evidence` 或 `conflict`，保留至少一个 factId；不支持的条件可具体列缺失字段。这里只生成提案，不调用模型补事实。
5. 提案 ID 建议 `sha256(roomId,roomRoundNumber,sessionId,ruleKey,effectiveRequestId,gameRound,actor,victim)`；每个已执行 ID 持久去重。技能登记引用 board/result 两个 factId；同一升级的多种 kind 合一。
6. 消费事实和调用 TournamentEngine 要有原子消费标记或可幂等命令；失败不推进消费游标。重复 worker commit/outbox、重启重放不得重复扣分、重复出局或重复发战斗报告。
7. 仅测试房的机器人可自动完成网站声明/接收通知；真实采集对缺失对手和出局保持待证。UI 显示实际已匹配人数、当前对手、采集回合及待证原因，避免展示“8人已识别”而实际只有2人。

## 已运行的仓库样例

运行命令（只写 outputs/facts-discovery）：

```powershell
dotnet run --project outputs/facts-discovery/harness/FactsDiscovery.csproj -c Release -- 'C:\Users\pinky\Documents\ChatGPT\动物园里有什么'
```

Harness 把真实 Core 全部源码、StreamingParser 和相同嵌入卡牌资源编进独立 net10 程序；读取每个仓库 fixture，source_opened(from_start) 后以 32768 字节 frame 喂入，未调用 FinishInput，也未追加合成游戏结束。输出每个 `.facts.jsonl`、`.status.json` 与 `summary.json`。

- `armor-combat`：34 facts，2名完整同名标签（同名#1111、同名#2222），round2 complete；平台路线未注入 identity，所以 local=null/outcome unknown；仍正确得到 damageApplied9=healthLost4+armorLost5、lethal=false。游戏结束没有凭空出现8人最终名次。
- `live-bg-controller`：33 facts，local8、对手4，完整名本机#1000/对手#2000；round2 combat → round3 recruit；阵容双方各1只；loss，damage3=healthLost0+armorLost3，lethal=false，issues只有 log_local_binding，active=true。证明“quality partial”须按字段/issue解释。
- `unknown-combat`：19 facts，local未知，一名只有裸名 Player；round2 recruit；unknown + hero_attack_not_observed，damage/lethal均缺失，不能填平局或零伤。
- `real-shop-freeze`：14 facts，能观察1次锁定，无session/round/玩家绑定，不应把孤立动作挂到当前网站局。
- `real-shop-refresh`：466 facts，仅日志片段，玩家/回合缺失，出现 missing_create_game；可观察1次刷新，但不能全自动判技能。
- `replay-battle`：68 facts，片段未含CREATE_GAME/回合/账号；coverage_gap 外壳仍 observed/hasGap=false，消费必须识别 kind。

完整产物：`outputs/facts-discovery/summary.json`。现有样例没有8人完整BattleTag/8人最终名次/全局出局顺序/狗killable/孔雀双种族计数的实证覆盖，后续需有针对性的 fixture 与实机验收再扩自动判定范围。
