# ingest-v2 协议与数据边界

## 职责

- 链路为 `Power/LoadingScreen → Core → Agent durable queue → HTTP ingest → frames → SourceReducer → RoomAggregator/EvidenceRules → room_events → website adapter → tournament engine`。
- Core 只从真实日志提取上下文和可见事实；Agent 管理 seq、本地队列、上传开关、重传与归档。服务器禁止重新解析上传的原始日志。
- ingest 使用独立 Node 26+ 进程及受忽略的 `data/ingest/`。网站流式转发 `/ingest/v2/*`，保留内容编码和背压，不预先解析压缩 JSON。
- SourceReducer 按 capture 和回合维护摘要；RoomAggregator 合并房间来源，EvidenceRules 只读摘要；只有网站适配层调用领域动作。
- 当前摘要版本为 `source-v2-17`；固定规则快照的内部 `extractionRevision=6`，共13个section，独立进入输入签名，同水位旧head也须重建，旧快照ID内容保持固定。
- 技能语义以主站 `lib/tournament.mjs`、`lib/skills.mjs` 为准。动物使用稳定 `animalKey`，数字身份只在对应版本适配边界解释。
- 设备活性、采集状态与领域效果分开；心跳或流量不得产生领域 revision。公开摘要禁止包含令牌、账号 hi/lo、私有商店和手牌。

## 事件与顺序

- 帧为 `{protocol:1,captureId,firstSeq,lastSeq,events}`；事件形状见[采集协议表](../protocol/event-schema.md)。
- seq 为 capture 内从 1 开始的单调安全整数，联网前持久化，分配后不复用；物理游戏按 `game_started` 与真实 gameUuid 分区，禁止跨 capture 复用 ACK。
- gameRound 为 1–100 或 null；phase 为 unknown、hero_select、recruit、combat、complete。观测时间与接收时间分开，不用时间戳判定身份或覆盖顺序。
- evidence 须保留稳定 eventId（captureId+seq）、文件指纹、byte/line 范围、来源语法、质量及完整性。
- `coin_cap_snapshot` 是默认采集的本人私密最小事实，进入固定快照 `coinCaps`；只含铸币上限及证据状态，不能携带余额、商店或手牌。上限只取一致的 `3148/BACON_MAX_GOLD`，缺证、冲突或缺口后未刷新为未知。
- 铸币上限区分当前值和本人真实终点值，不取历史峰值；首次真实终点无论已知或未知都固定采样，之后标签及观战不得补写，未知留给裁判。可靠终点自动登记成就，未知或冲突撤回自动批准，人工登记优先，确认归档后冻结。原始数值及审核记录始终仅本人和裁判可见。
- visibility 为 public 或 owner_private；私有事件须有明确 owner playerId。未知 owner 不可由最新视角倒填，未知字段用 null 和 missingReason，禁止填零。
- 状态 patch 省略表示不变，显式 null 表示清空；capture 首帧和 reset 须完整。发生类事件与边界快照不得合并为最后值。
- 规范 hash 针对还原后 JSON：对象键排序、数组顺序保留、禁止 NaN；不得用传输压缩字节或整帧边界判断重复事件。
- 同 seq 同 hash 幂等；重叠相同前缀只追加连续后缀；同 seq 异值返回 409 并隔离。gap 返回 200、当前 ACK 和 expectedSeq，不推进 ACK、不丢客户端队列。
- 协议版本不符返回 426；未知 kind、未声明或类型不符的字段、超限返回 422，禁止静默忽略。默认解压请求上限 4MiB、每帧最多 1024 事件；归档另走专用端点。
- status 使用同一请求上限（默认 4MiB，配置最高 16MiB）；内部 resolve-capture 接收完整 capture 上下文、当前选择快照和设备信封，边界共用 `src/main/server/ingest/integration/ingest-body-limits.mjs`。

## 允许上传的事实

- `session_context` 保存 gameUuid、原始类型、format/scenario/build、本机角色、localPlayer、perspectiveOwner、能力及绑定依据。
- `role_changed/perspective_changed` 保存 before/after、reason、watchedPlayer、intervalId；`game_state` 只在进程、场景、阶段等状态变化时发送。
- `identity_observed/player_registered/player_name_observed/player_names_restored` 保存 playerId、实际可得名称与账号；恢复名称须验证 expected gameUuid。
- `game_started/game_ended/round_changed` 保存真实边界与终止依据，不由 HTTP 批次虚构边界；`coverage_gap/session_interrupted/spectator_ended` 保存缺口范围及最后完整 seq。
- `player_snapshot/player_changed/player_outcome` 保存边界快照、字段变化及 playState/rank/明确终止依据；即时健康、边界健康与最终名次须区分。
- 升本活动保存实际kind/evidence与前后本数；升本能力保存有符号差额、冻结边界及已采实体复算的最小私密resourceProof。手牌不进入固定快照或公共room/SSE；上传同名resourceProof不被信任。跨回合/未知回合的角色、视角与上下文变化按来源seq参与否定窗口检查。
- 即时公开榜位 `player.leaderboard_current` 投影为 `leaderboardPlace`，用于同生命加护甲时的显示排序；`player.leaderboard_place` 与 `roundStartPlaces` 只保留回合开局榜位，规则读取不混用。
- 英雄候选私有语义字段 `heroSelectionLocked` 为可空布尔：按客户端 `BACON_LOCKED_MULLIGAN_HERO/3877` 的 `HasTag` 判断；完整实体定义缺标记为可选，不完整、非法或冲突为未知。`3896` 只控制被锁英雄重掷按钮，不作礼遇拥有证明；压缩上传保留语义字段而不上传原始标签。
- 网页保留全部展示候选并区分锁定与实际可选数，不按数量或左右位置推断礼遇；仅同时间、同实体和候选的未知锁态可补充明确证据，显式冲突继续隐藏。
- 真实致命攻击及其持久英雄扣血生成 `player_snapshot(boundary=lethal_combat,victimPlayerId)`；完整八人当前名次与生命值映射为原子公开事实 `leaderboard.snapshot`，与回合开局名次独立。
- 河豚使用已确认真实击杀、出局轮、同源攻击后的即时完整榜单及可信因果存活集合分别核验死亡和爆炸；缺失触发证据等待明确补齐或裁判核对。熊免疫、臭鼬源反弹倒序、目标反弹幸存仍由主站规则引擎计算。
- `combat_pairing/combat_result` 保存配对、战果、伤害、致死、打尸体标记（`ghost`）与来源质量。开战边界的排定配对不被 DUO 接替的实际参与者覆盖。
- `next_opponent_player_id` 在招募期保存 `boundary=next_opponent_observed,pairingScope=scheduled_in_recruit`，战斗期同标签为 `observed_in_combat`；LastBattle 来源为 `last_battle/observed_battle_result`。旧 `scheduled_at_combat_boundary` 不能证明招募期已获知对手。
- 战斗期 `NEXT_OPPONENT` 可能已指向下一轮，保留原观测但不生成本轮 `battle.pair`；本轮采用招募期或明确开战边界的配对。
- `public_combat_history/public_combat_memory` 区分 observedRound 和 targetRound，保留 pair、结果、击杀与来源。
- `native_warband_summary` 为原生种族计数补充证据；独立身份事件核对真实游戏 UUID，兼容已鉴权的 `agent-*` 传输别名。服务器仅投影 `player.tribe_native`，来源回合未知，不进入自动判分；字段见[原生种族摘要](../protocol/native-warband-summary.md)。
- `public_combat_memory` 第 k 条为该玩家第 k+1 回合的战斗，只取读取前已结束的回合。每条生成该玩家的 `battle.public`，含对手、承受伤害与造成伤害。同一次读取中双方互相矛盾则两条都丢弃；对手在同一次读取中没有对应条目则为幽灵战，生成 `battle.ghost`。isDefeated 不能判定死亡。
- `board_snapshot/combat_start_protection` 保存 setup 边界两侧完整度、实体、卡牌、族、星级、catalog build/hash 及健康、护甲、免疫、冰箱、伤害上限。
- `recruitment_snapshot` 只保留可见招募阵容与完整度：实体/controller/cardType/cardId/zone/position/definitionComplete、HAS_DARK_GIFT、darkGifts、dark_gift effect 和 keywordFlags；禁止包含商店或隐藏手牌。
- HAS_DARK_GIFT 不能推断具体 gift ID，阵容不完整不能证明没有赐福。
- `tavern_upgraded/player_activity` 只保留规则读取的升本、获甲、打出随从等动作及前后值；`tavern_upgrade_affordability` 的资源与能力证明只属本人私有。
- `selection_snapshot/selection_picked` 保留 choiceId、类型、来源、选项、确认选择及质量，禁止丢失选择前快照；`game_build_observed` 保存元数据版本和匹配状态。
- 禁止恢复 shop/economy/recruitment trace、combat trace、dark_gift_opportunity、combat_started 和旧 selection 别名上传；规则只读取必要边界、动作与紧凑摘要。

## 上下文与采集开关

- localPlayer 是本机实际玩家，perspectiveOwner 是当前数据视角，pairedAccount 只来自鉴权会话；禁止相信客户端自报网站账号。
- 游戏 playerId 只在 gameUuid/capture 内有效。权威绑定只接受完整 BattleTag、明确账号映射或裁判确认，不模糊匹配显示名。
- 伴侣绑定网站账号；明确本人视角将本机游戏账号映射到该账号的座位，不要求游戏名与网站名相同。已固定来源的八人游戏账号指纹确认物理对局，其他来源须同指纹；重复账号、座位或明确绑定冲突隔离。未接入席位可用唯一且未占用的完整 BattleTag 补充映射。派生绑定仅限当前房间局次/尝试，纳入聚合与规则快照签名。
- 网站默认显示登记 ID；本人收到游戏 ID 差异提示后可选择切换，仅作用于当前房间，不改账号名或登录资料。动作核对当前采集证据，其他人不能代选。
- 选手确认自己的英雄前，API、SSE、心跳与演示仅显示自己的英雄和生命护甲；确认后才显示其他选手，裁判不受此门槛限制。
- 原始 GameType 优先，FormatType/ScenarioID 仅作版本化辅证；矛盾进入 review，禁止从网页房间类型反推日志类型。
- 仅 `web.in_room && gameType∈{normal,friendly} && role/perspective已确认` 时上传内容；DUO、非酒馆及未知类型仅发上下文和状态，DUO 不参与领域判定。
- 玩家账号与本人视角一致时为 player_primary；观战在座选手时为 spectator_corroboration。capture跨物理游戏保留有界紧凑视图，原本人区间与终点保留，后续观战同房选手作为独立补充来源；多人可同时观战同一席位。历史规则section按原事件区间与当时角色重建，区间更正同步重算历史权限。
- 观战目标不在房间时 ignored_spectator；账号与视角冲突时 isolated_review，禁止静默换席；无活动房间时 paired_idle。
- 角色须结合明确观战标记、本机出局与结构依据确认。非零账号不单独证明玩家角色，结构推断不得升级为账号绑定。
- 角色和视角与游戏阶段正交。文件静默不证明游戏退出；未知保留 unknown，明确退出才 not_running。
- 不上传时 Core 仍解析并保存当前局；局中入房从 seq1 补传，离开或移出立即停发内容，保留队列以便同局续传。
- 网页状态含 revision、state、roomId、roomRound、roomStarted、memberRole、archiveEnabled；握手、ACK 与 status 均返回最新状态。Agent 空闲或等待 ACK 时每五秒查询 ingest status。
- 迟到数据按发生的回合收：终局回合已知后网页状态保留 `in_room` 并返回 `terminalRound`，上传继续；终局之后发生的事件（下一回合只保留招募开始与本局结束两种时点）在帧响应的 `rejected` 里写明 `after_terminal_round` 与序号，仍按序存入采集以保持连续，规则快照把它们截掉。本局归档（结算确认或测试局重开）后，该局 `gameUuid` 的采集返回 `uploadRequired=false,uploadReason=game_archived`，Agent 持久停止该物理 session 入队；网页投影不以物理游戏后续结果覆盖动物名次。
- 每条 claim 保存当时 sourceSeq/sourceContext。区间更正须给 appliesFromSeq、appliesThroughSeq、intervalId，显式 null 清空视角；只重算相交回合，不将历史私有事实归给后来观战目标。
- 桌面须分别显示网页状态、游戏状态、上传/暂停原因、类型、角色与服务端分类；断连不证明出局。
- 上传错误由上传 worker 保有，成功原生握手不得遮蔽；上传完成或健康心跳确认队列已空后清除，本地落盘错误独立保留。

## claim、覆盖率与领域效果

- 规范 key 为 `roomId/roomRound/gameUuid/gameRound/kind/subject[/pair|requestId]`；pair 按稳定网站 playerId 排序，未知回合使用 game。
- claim 保留 value、evidenceRefs、sourceId、perspectiveOwner、visibility、quality、completeness、bindingRevision、observedRound；动物 key 还须含 animalKey、声明 requestId 与 effectRound。
- 来源优先级为本人、观战本人、其他公开观察；私有字段仅原 owner 可用。服务端须按 kind/字段白名单检查，禁止只信 public 标记。
- 人工修正是独立 authority，采集不得覆盖。同 key 同值合并依据；即时展示采用本人、目标观战、其他公开观察的优先级，同级异值仍须 review。结算事实跨级异值也须 review，不以多数票或到达顺序覆盖。
- 单一有效来源可以生效并标 single_source；本人缺席时可由有依据的公开来源补全。结算事实与已应用值不同时须经网站复核动作确认，禁止静默撤销领域效果。
- `battle.actual` 只接受真实英雄攻击造成的生命加护甲损失，或双方战场清空证明的平局；攻击值、伤害上限、未知零伤害不作实际损失。网站通过领域动作登记刺猬与猫头鹰，不在展示层计算分数。
- 普通真实击杀须有同轮真实配对、明确致命归属、死亡轮和完整八人轮初存活榜。登记溯源防止重放或重启复活裁判撤销；雄鸡仁仍须额外证明首杀范围和该回合末存活名单。
- 已登记的击杀或战斗遇实质反证时，生成摘要绑定的裁判复核并阻止结算；保留或撤销均须裁判说明。新证据使旧复核摘要失效，人工明确修正优先。
- v2 技能时钟只读取聚合器发布的单一 `game.clock`；以来源 seq 和可靠语义边界排序，单人结束不代表整局结束。持久服务器心跳二十秒过期撤销该来源，心跳本身不能恢复旧阶段，须新可靠边界。
- 浏览器仅获得允许的展示字段；内部来源复核、游标、seal、实际损失证明及登记溯源不公开。击杀/战斗裁判复核摘要仅裁判可见，历史遵循同一权限。
- 六状态判定契约为 `pending_evidence/satisfied/violated/no_trigger/not_applicable/conflict`，绑定规则版本、声明、有限窗口和证据摘要；否定事实须真实闭窗及完整覆盖。契约本身不代表逐动物规则已经接通。
- 服务端规则输入使用 seal 固定的 `rule.snapshot`；公共事件只含内容寻址的 snapshotId/digest。私密快照仅经 loopback 与内部 Bearer 接口读取，不写房间 JSON 或 SSE。
- 私密 section 保存事件时 sourceContext，按本人主来源、配对账号、实际 owner 和同局绑定授权。真实 `combat_start_protection` 无 owner 字段时，须有唯一与事件时本机本人匹配的 players 记录才允许受限保护摘要；此例外不扩展到其他私密 section。
- 固定快照 `sections.pairings` 保留事件时配对依据；狐狸绑定须本人招募期预告、唯一实际真人对手与双方存活证据，打尸体、未知或连续性缺口不得补作可靠对手。
- ingest 快照与 seal、通知及帧 ACK 同事务；网站私密缓存与领域登记、去重及游标同事务。快照以不可变回合分块和 manifest 存储；旧 ID 不读取后来摘要。身份/attempt 更正重映射，纯 revision 更新不循环通知。
- 网站通过内部固定 ID 的 `/manifest` 和 `/internal/v2/rule-snapshot-chunks/:digest` 只读取缺失分块，校验每块及完整快照摘要后消费；读取阶段不写缓存。分块与房间登记同事务落库，完整 GET 保留固定历史兼容。
- 网站在消费固定快照和本人声明修改后重新判断穿山甲；仅内部专用能力调用真实执行登记。完整开战阵容计唯一 MINION/PLAY 实体，反射方向由领域引擎决定；未知不罚，迟到实质差异由裁判保留或撤销，人工裁决优先。
- 狐狸由可靠招募配对绑定目标并生成真实通知；只核验实际受限方的完整开战阵容，反射与免疫沿领域方向。下一招募闭窗不替代缺失开场；目标更正暂停旧处罚，经当前摘要撤销旧绑定后重绑，新通知不继承旧回执或完成状态。
- 孔雀将可靠指定轮次的双方开场数量经真实战斗登记写入既有计分器；非空阵容使用同来源、开场前已观测build的服务端验签目录，完整空阵容为零。目录来源、revision与摘要进入规则依赖，客户端自报catalog hash不能授予权威。
- 固定快照 `sections.outcomes` 将原有placements与同来源、同seq、同事件玩家观察关联，保留显式死亡轮与嵌套Core结算组；未知时点不以观察轮替代。原生产摘要及旧快照ID保持不变。
- 结算proof同时核验accepted事实与固定快照；完整Core组须满足全成员、旧到新名次、真实观察顺序和来源连续性。跨来源旧组仅在可证明的连续更正链上失效；未被完整覆盖的冲突保持阻塞。
- 最终名次与出局轮由真实领域动作原子登记。私有结算账本记录自动/人工所有权；同值人工修正也夺权，后续采集不得覆盖。裁判复核绑定当前digest，可采用服务器完整候选、保留或撤销。
- 当前狮子声明由服务器固定 `last_survivor_at_recruit_start` 策略；纯proof只读取同scope下已接纳的生效轮 `round_start/recruit` 完整八人原子榜，按生命大于0的真实末位选对象。缺证保持等待，裁判可用正式完整榜动作补齐；最终榜、最近榜、独立榜位及旧出局流均不作回退。
- 狮子私有 `ingestLionLedger` 按请求保存证据摘要与自动/人工所有权，内部能力经真实领域动作登记；与来源消费、游标及网站状态同事务提交。人工同值认可、完整旧榜保留和请求撤回锁优先；证据或身份/实际作用人变化先暂停旧派生，裁判只凭当前digest复核，不能上传目标或候选榜绕过重算。
- 狮子自动绑定与真实通知、收到及执行分开；更正后的通知须重新知晓，原始实际出局/击杀历史保留。私有榜、来源与账本不进入API/SSE，裁判复核及本人登记只投影安全摘要。旧狮子请求保持原固定策略，不因当前消费者接入而重算。

- revision5 战斗快照保存同局配对、明确胜负、实际生命与护甲损失、开战生命及终局护甲。私有战斗 proof 按主体、声明窗口和逐轮完整性判断；未知、缺轮、中断或冲突不证明无触发。
- 战斗账本经私有领域能力登记普通真实击杀、刺猬单次损失、猫头鹰胜负及雄鸡勇/武/仁；白狼、蜘蛛与火烈鸟消费同一真实击杀。仁先查开局以来首杀，再核生效窗口与同轮全部死亡后的存活集合；武只认规则终局护甲，包括0。
- 自动战斗遇实质更正先暂停旧计分影响，裁判凭当前摘要采用、保留或撤销；明确人工同值、无触发或撤销保持权威。待审批的选手申报不能接管自动事实，可靠事实可替代其审批等待并保留 superseded 审计。
- 无触发判断所需窗口闭合后自动核对，缺证范围及待复核阻止准备和确认结算。私有账本、来源和所有权标记不进入 API/SSE；历史及河豚派生只读取当前有效真实记录。演示使用隔离引擎的同一复核动作。
- 狗使用同build已验签目录、完整对手阵容与本数、明确保护/冰箱/伤害上限及真实战后存活判断；单轮可靠正向事实即时登记，否定须完整存活窗口。与本次判断无关的来源切换导致seal变化时保留同值登记；实质保护、阵容或目录更正仍进入复核。
- 苍鹰用同事件八人开局初甲确定实际作用人，按choiceId核对主动黑赐；超过两次可即时登记唯一处罚，零至两次须真实终点和完整范围。初甲与执行事实的人工权威分别保存。
- 河豚的真实击杀与爆炸触发证据分别拥有权；只有同源攻击后的完整即时榜及可信因果存活集合才能自动触发。终局后的下一回合招募开始榜仍可闭合终局回合，多幸存者继续保留后续相对名次。
- 裁判可补录首次缺失的开战数量、完整招募升本与冻结资源；服务端按真实作用窗口推导规则结论。战斗触发须先登记实际明细，再明确核对完整有限范围；真实淘汰或完整终局名次及终止回合关闭人工窗口，不改写原始采集证明。声明、目标、终点或依赖改变使旧完整范围确认永久失效。
- 首局共生生效前缺终局采集时，裁判须补齐全部人工名次和淘汰回合，再显式核对真实提前终局；后续真实边界矛盾或依赖改变使旧确认失效。旧伤害登记可由裁判按当前版本更正或撤回，保留原ID和原值审计，重新核对完整范围。
- 结算补充事实记录提交人、类型、作用人、对象、回合、实际数值及同轮次序。待核对、退回及旧版本只向提交人与裁判显示；核对后公开，修改重新待核对，保留操作去重与版本历史。此登记供后续AI上帝使用，补充或核对本身不改变技能登记和积分，未处理提案阻止最终确认。
- 蝮蛇只用指定招募轮完整初始八人榜自动定目标；未来轮等待，可靠终局早于声明轮时无需适用。实质更正暂停旧目标分数，人工目标冲突交复核。熊猫同轮先后只接受包含双方的可信完整组，未知须逐人裁定，撤销自动裁定不能使未知变为零分。
- 结算账本、proof、来源和争议历史不出公共房间/API/SSE；裁判只获得白名单候选。自动目标及同轮裁定展示给本人和裁判，终局准备保留真实本人决定与最终确认。
- 多来源冲突消失且候选回到原accepted同值时，聚合器一次重发该事实以清除旧复核；恢复重放后续accepted事实同步清旧review，空闲及再次重启不重复发出。
- 开场实质反证暂停自动登记及其分数并阻止结算；裁判按当前摘要保留、撤销，孔雀还可 `use_current` 经真实writer撤旧并登记当前完整结论。人工裁决优先，可靠早停只将未发生的后续指定轮标为不适用。
- 服务端目录异步准备在房间事务外完成，事务内固定不可变目录视图；无新事件时目录更新或验签失效仍重评已缓存快照。领域、显示、待证据项、缓存与游标原子提交，重复空闲消费不增长状态。
- review 只含候选、来源分类、缺口、受影响范围等摘要，禁止泄漏私有 payload。
- 最终名次须同局八个唯一已绑定真人、逐人明确终局依据、合法名次及并列规则、有效终止边界且无冲突；COMPLETE 标签或动态排行榜不足以证明。
- 身份修正用反向索引重算相关 key，移除旧映射候选并复核已应用差异；未知 UUID、身份或不完整依据保持 missing/review，禁止拼接不同游戏。
- 身份/英雄覆盖分母为在座八席；回合分母只减去已证明此前出局者，禁止因缺观测缩小分母。
- pending、missing、not_applicable 分开；未明配对仍保留待补 key，明确轮空才可 not_applicable 并附依据。人工值另标 manual，最终名次只在终局到期。
- “没有发生动作”须完整观察窗口，空数组不能证明。catalog build/hash 不匹配时相关动物依据缺失，交人工补录。
- 即时健康不替代 health_end，酒馆等级不替代最终星级，动态排行不替代 placement.final；不能承诺少量来源必定补齐所有席位。

## 增量与确定性

- 每 capture 按 seq 归约。跨来源以稳定 eventId 和来源排序，不用当前时间决定规则结果。
- 只重提取 dirty 回合及依赖 key；关闭回合释放内存原始事件，保留摘要和 frame 索引。迟到事实只从 SQLite 载入该回合，不加载整局。
- 上下文区间使用断点索引；身份变化由聚合器重映射相关玩家，不反复提取无关历史。冻结事件和 claim 可复用引用，不复制全部历史。
- 领域事件只在持久 semantic seal 发布，不按 HTTP 切批 flush。seal 保存 roomRound、阶段边界、context revision、各来源 seq 水位与已确认不可用集合。
- 已接纳活跃来源均到边界后生成普通 seal；超时释放须保存 source_unavailable 控制记录。无伴侣席位不进入等待集合，单一有效来源可独立封存。
- 相同持久输入和控制序列须生成逐条相同 room_events；重放不能重新按 wall clock 判断来源不可用。
- 关闭回合、终局后的连续补传及迟到更正持久化后立即生成 correction seal，不等待下个边界或其他来源心跳；capture 结束不能拒绝合法重传。
- seal 按稳定 key 顺序只追加值或状态变化；review 按 key/reason 去重。预览状态可即时变化，但不产生领域效果或 room_events revision。
- 不同在线可用性历史可有不同暂态轨迹，最终有效结果须收敛，差异经复核更正。
- 验证须同时覆盖固定控制输入重放，以及从同一原始来源重新生成 seal 的不同切批/到达顺序；verify 从头重算仅供测试。

## 授权与内部接口

- 公网入口使用短期一次性配对、网站账号批准、设备凭据换会话和 capture 绑定；设备、账号、会话、gameUuid 不能跨归属复用。
- 设备秘密只存本机受保护存储，SQLite 只存 hash，日志禁止打印；撤销/重配通过 generation 失效会话。
- 公网 `POST /pairings /sessions /captures` 建立关系，`POST /captures/:id/frames` 上传，`POST /status` 返回网页状态、分类和归档请求；无房间也可报状态。`POST /update-access` 为设备会话签发最长 10 分钟的伴侣更新下载票据。
- 内部接口只监听 loopback，校验独立 internal token；网站上下文、身份解析和领域消费权限分开，公网代理禁止访问内部路由。
- `POST /internal/ingest/v2/resolve-capture` 由 deviceAccount/context/captureId 获取权威房间、席位、绑定、归档开关及 contextRevision；无匹配为 paired_idle。
- `PUT /internal/v2/rooms/:id/context` 使用单调 revision；同 revision 同 hash 幂等，异值 409，旧 revision 拒绝。
- 测试房重开本局后，上下文带 `attemptId`。房间投影只合并最后绑定到同一尝试的 capture；旧尝试迟到的帧会照常 ACK，但不进入新局。
- `roundStartedAt` 优先取本次重开时间、其次抽签时间、最后房间创建时间；早于此边界的对局不进入名单、事实或规则快照。状态重绑、缓存复用及服务恢复共用此门控，边界改变即重建来源。
- `GET /internal/v2/events?cursor=` 返回有序持久事件并支持分页续传；`GET /internal/v2/rooms/:id/status` 只返回脱敏来源、状态、覆盖率与 review 摘要。
- `POST /internal/v2/rooms/:id/archive` 只接受裁判授权的当前局开关，禁止追溯上传未开启归档的局。
- 网站逐房间校验 roomRound/contextRevision，以窄权限动作应用事件；去重记录、领域效果和 cursor 在同一 SQLite 事务，提交后才发 SSE。
- 未知/私有 kind 须整批回滚，过期局次隔离；上下文落后先刷新再重试。禁止删除尚未消费的 room_events。
- 帧路径可缓存 in_room 解析，默认两秒；idle/失败不缓存，推送上下文或归档开关须失效缓存。status、capture 与归档请求仍读取网站权威状态。

## 私有上下文、在线状态与组队约定

- 网站由已认证账号的唯一本人活动座位生成私有 companionContext，用于 status、capture 和 frame 响应；禁止进入公共 context、ingest 来源摘要或 room_events。
- 伴侣结算总榜复用网站引擎的选手与上帝成绩，累计已归档积分和本局预览；本局归档后不重复累加。
- 无唯一活动房间或结束时返回 null；历史规则版本与当前目录不符时文案为空。技能操作仍由网页处理，桌面不自动执行。
- 网站只接收 ingest 鉴权后的设备心跳，默认二十秒失活，按账号合并多设备；重启后须新心跳才在线。ingest 权威阶段也按服务器持久心跳二十秒撤销，但设备在线与阶段恢复是独立状态。
- 在线、断开和换房边沿只持久化一次 revision 并发 SSE；重复时间戳不改变 context revision。
- 组队读取使用只读 IdentityBridge 常驻模式 `--party-watch`（每 500 ms 读一次，名单变化才输出一行）；先捆绑 x64 HearthMirror/Scry，再替换为自研。单次 `--party` 保留用于诊断。名单仅附带在 status。
- party 契约为 `{schema:1,observedAt,source:"hearthmirror_party",revision,members:[{slot,status,readied,self,accountHi,accountLo,name,battleTag,duosRating}]}`；最多八人，slot 0–7，status 为 leader/joined/joining/spectating，未知 BattleTag/分数为 null。revision 为伴侣对规范化成员 JSON 取的 SHA-256 前 32 位十六进制。
- 只在变化时发送：status 省略 party 表示不变，`null` 表示当前无组队。网站在 status/resolve 响应回显该设备保存的 `partyRevision`（被拒名单也回显其 revision，避免循环重发）；伴侣在期望 revision 与回显不同时才发送，名单变化时立即唤醒发送。网站重启、设备离线或换房换座后回显为 null，伴侣自动补发。
- 选择心跳为 `selections:{schema:1,revision,events[]}`，最多16条本局选择事件；省略保留、null清除，网站回显 `selectionsRevision`。仅在线席位所有者的上报进入内存投影，换房、换座、换局或离线后清除；裁判见全部，选手只见本人，旁观者不见。
- 普通 discover 的候选全为英雄技能时归为 `hero_power`，全为 `BG*_Reward_*` 时归为 `quest_reward`；名称、描述和图片来自锁定卡表，芬利技能可在首回合前展示。
- 匹配心跳为 `matchmaking:{stage,observedAt,attemptId,revision}`，stage为matching/connecting/waiting_hero_selection，idle发null；网站回显 `matchmakingRevision`，省略/清除/换席位/离线规则与其他心跳一致。房间仅在pregame/playing且没有本局事实或选择时投影最新在线席位的进度。
- `formalCompanion.liveStage`为`{stage,gameRound?,since}`：waiting_start、matching、connecting、hero_selection、in_game、game_over。来源依次为房间对局阶段、在线匹配心跳、本局选择/开始事实、正回合事实、明确终局；取消匹配回waiting_start，waiting_hero_selection在真正选择事件到达前仍为connecting。since在阶段/回合/尝试不变时保持稳定，不随HTTP轮询重置；只投影进度，不包含选择内容或来源账号。
- `game.ended/player.ended`为已绑定本人来源的公开显示事实，时间保存在evidence.observedAt；只有明确终局outcome能携带placement，动态排行榜不能证明终局。网站投影`formalCompanion.gameOver:{at,localPlayerId?,placement?}`并更新已证名次的行显示，不替代完整终局结算门控；game_over时rosterStatus.gameRound保留最后观测回合作历史值，rosterStatus.observedAt为该回合最早有效事实时间。
- 英雄事实只接纳正式回合的非空、非占位cardId，按gameRound独立生成；头像取最高已证回合，迟到旧轮不能覆盖。同源同回合更新采用最新观测；本人优先于目标观战和其他公开观察，同级来源异值仍复核。
- 数据来自 BaconParty memberInfo、partyPlanner dataModels，好友可经 GetBattleTag(AccountId) 补完整标签；禁止猜测 #编号。
- 网关只转给网站，网站清洗后只存设备在线内存，离线清除，不持久化或产生 room_events；hi/lo 永不进入浏览器。非法名单整体丢弃但接受心跳，capture/frame 不改变名单。
- 组队投影仅给入座选手和裁判，Duos 分数仅裁判可见；优先房主上报，否则选最新。完整 BattleTag 精确匹配或唯一短名仅用于名单展示，不放宽 capture 权威绑定。
- 赛前成员面板显示游戏内队伍，赛中显示对局信息；演示使用本房间模拟席位。名单内容变化可触发房间 revision，接收时间变化不能触发。
- 浏览器初连完整快照；之后房间内容变化即推送，静默后的首个变化立即发送，只有间隔小于 250 ms 的连续变化合并为一次最新快照（2026-10-27 用户要求按内容变化更新，取代原每两秒合并）；权限缓存与 viewer 私有切片分开，权限改变或重连须新流完整快照。可选阵容订阅最多 1Hz。

## SQLite 与传输恢复

- 使用 SQLite WAL、synchronous=NORMAL、单写者及 25–50ms 组提交，只有 COMMIT 成功才 ACK；禁止承诺断电零丢失，客户端须重核服务端 ACK。
- devices/pairings/sessions 保存设备授权；captures 保存来源归属及 ACK；frames/events 保存规范帧和回合索引；checkpoints、room_state、control_records、room_events 支持恢复；archives 保存归档状态。
- events-ref-v1 只在 events 表保存事件内容，帧不重复存 payload；旧 canonical-json 须可恢复。
- 每千事件或一百二十秒及局末生成 checkpoint，保留最近两份。schema 3 的 hash 校验存储文本，不重新排键后校验。
- 启动验证 schema/reducer/hash，坏 checkpoint 退到前份，再退到 frames 重放并报警；恢复上下文、控制记录、revision 与索引后才接收上传。
- canonical hash 或 seq 冲突须隔离并保留最后安全 ACK，不跳过坏帧；普通 checkpoint 不删除恢复和迟到回合依赖的 frames。
- frame、索引、checkpoint、ACK 保持事务一致，seal/control/room_events 随所在帧组提交并使用可回滚 savepoint。
- 聚合器由已发布 room_events、seal 控制记录和已恢复来源摘要重建，不按每帧重写全历史快照。
- HTTP/1.1 keep-alive 批量 POST 使用 br-stream-v1、Brotli q6、epoch/chunk/reset，每六十四个非空帧 reset；不能标为独立 Content-Encoding: br。
- state-delta-v1 的 epoch 首帧含 pre-frame 完整玩家基线，后续按 playerId set/unset，新玩家 full replacement；服务端还原后才校验、hash、存储和归约。
- Agent 联网前持久化 capture/seq 与 pending baseline；只有 ACK 精确覆盖批末，才同事务推进 ACK、提升 baseline、删除 observations。
- 断连、重启、401、未知 chunk、gap 或响应不确定时重握手，读取权威 ACK，以 ack+1、新 epoch/chunk0 reset 恢复；ACK 回退、领先或无法连续映射须停止并保留数据。
- reset 同时重置 Brotli 和差量状态，持久帧须独立可读。

## 原始日志归档

- 仅对当前房间当前局已开启的归档记录 Power byte 范围和关联 LoadingScreen 范围；结束后压缩，未开启不得保存或上传归档。
- manifest 须含房间/局/来源/capture、deviceAccount、角色区间、视角、gameUuid/build、文件及片段 hash、范围、codec、长度和时钟偏差；未知为 null。
- 归档使用 Brotli q11，超过六十秒取消并用 q9 重压，保留任务状态且不阻塞实时上传。
- 服务端在局后经 ACK/status 请求归档；块大小及默认总限速均为 256KiB，实时请求优先。
- chunk 按 offset/hash 幂等，异值 409，gap 返回期望 offset；恢复以服务端 offset 为准。
- complete 须验证压缩长度/hash 及解压片段 hash 后原子完成；损坏、越界或超限隔离，路径须防穿越。
- 每 capture 只保留一份有效 manifest，申请前预留配额、失败释放；默认原始上限 1GiB、压缩上限 128MiB、房间总量 1GiB，配置边界以 `src/main/server/ingest/service/config.mjs` 为准。
- 本地归档按保留约定滚动，未完成上传须保留状态；珍贵样本与恢复数据清理前须确认用途，不能当构建副本删除。
- 归档收齐率须区分缺伴侣和缺归档；多来源组装校验 manifest/hash，保留来源、缺口与时钟偏差，禁止复制公共事实伪造多视角。

## 性能与验证

- 成本应随本批事件、dirty 回合和受影响 key 增长，禁止每帧扫描或复制整局；规则索引复用不可变摘要引用。
- 单进程容量须以实际 CPU、RSS、事件循环、ACK/领域延迟及恢复测量判断；尚无分片实现时禁止承诺千房容量。
- 受影响模块使用 `npm run test:ingest` 和对应 .NET 测试；完成修改须运行统一冒烟。
- 协议验证须覆盖重复/gap/冲突、四种切批、乱序、迟到身份、私有可见性、部分来源、崩溃恢复、网站事务重试与归档续传；原始输入和运行报告不写入事实正文。
