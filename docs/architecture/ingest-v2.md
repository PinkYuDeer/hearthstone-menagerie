# ingest-v2 架构与实施契约

状态：C1 设计通过第二次独立审查，三项意见经两轮修订关闭（外置round-20261026e/c1/review.md）；C2实测决策见第12节。规则权威为主站 `lib/tournament.mjs`、`lib/skills.mjs`；本文不改变技能语义。
输入仅为 Core 从真实 Power.log/LoadingScreen.log 产生的事件。旧七来源样本仅估算体积，旧 Replay/动物参考仅对拍，truth 仅验收；它们均不作新链路输入。
主站不部署 ingest；本设计在内测实施。数据留受忽略的 `data/ingest/`，过程证据在 `$ZOO_WORK_ROOT`；不迁移或写入主站生产数据。

## 1. 拓扑与职责

`Power + LoadingScreen → Core → Agent durable queue → HTTP → ingest gateway → frames → SourceReducer → RoomAggregator/EvidenceRules → room_events → website adapter → tournament engine`。
Core 解析上下文、状态及本人/他人公开事实；Agent 负责本地 seq、上传开关、重传和原始日志归档。服务器不再解析游戏原始行。
ingest 为独立 Node 26 进程；网站4175流式转发 `/ingest/v2/*`，保留内容编码和背压，不先把压缩体解析成JSON。未来单独映射 ingest 隧道无需改变协议，不修改 frp 配置。
SourceReducer 每 capture 常驻，只查询对应回合；RoomAggregator 每房间至多9个来源，负责身份、公开补全、一致性和覆盖率。EvidenceRules 只读摘要；只有网站适配层可以调用领域动作。
设备状态、采集状态与领域效果分开：心跳/流量不增加领域 revision。浏览器使用现有逐viewer鉴权；公开摘要不含设备令牌、账号hi/lo、私有商店或手牌。

## 2. schema v2 与事件类别

帧为 `{schema:2,captureId,firstSeq,lastSeq,events:[...]}`；解码后的事件为 `{seq,kind,gameRound,phase,observedAt,payload,evidence,visibility,subjectPlayerId}`。
`seq` 是 capture 内从1开始的安全整数，单调、落盘后不重用；`gameRound` 为1–100或null，`phase` 为unknown/hero_select/recruit/combat/complete。时间是观测时钟，不能作唯一身份或覆盖顺序。
`evidence` 至少含稳定eventId（captureId+seq）、日志文件指纹、byte/line范围、TAG/来源语法、quality及完整性。服务端收到时间另记；不把收包时间当游戏时间。
`visibility` 为 public/owner_private，private须带owner playerId。未知可见性一律不可跨所有者补全；缺字段用null并附missingReason，禁止以0填未知。
逐事件哈希及帧哈希使用解码后规范JSON（对象键排序、数组顺序保留、禁止NaN），与gzip/brotli传输字节分开；不同压缩、不同切帧重试仍按每个seq内容比较。重叠前缀相同则仅追加ack后的连续后缀，不以整帧hash误判同seq冲突。

| v2 kind | 类别及key | 必需payload/边界 |
|---|---|---|
| session_context | 发生；context generation | gameUuid、gameTypeRaw、formatType、scenarioId、build、gameType、localRole、localPlayer、perspectiveOwner、capabilities、bindingEvidence |
| role_changed / perspective_changed | 发生；切换seq | before/after、reason、watchedPlayer、intervalId；支持反复进出 |
| game_state | 状态；capture | processRunning、scene、stage、round、spectating、basis；同值不重发 |
| identity_observed / player_registered / player_name_observed / player_names_restored | 发生；player+seq | playerId、name/fullBattleTag/account（可得才记）、observed roster；restored需expected gameUuid |
| game_started / game_ended / round_changed | 发生；边界seq | gameUuid、round、boundary、terminalEvidence、players（若有）；不由批次虚构边界 |
| coverage_gap / session_interrupted / spectator_ended | 发生；区间seq | reason、from/to、lastCompleteSeq、可证明范围 |
| player_snapshot / player_changed / player_outcome | 发生；player/边界seq | 快照players+boundary；变化before/after+field evidence；outcome含playState/rank/明确终止证据 |
| combat_pairing / combat_result | 发生；round+pair+seq | playerIds、outcome、damage、lethal、ghost、source、quality；未知战果不猜；本轮安排的配对由scheduled_at_combat_boundary确认，DUO队友接替后的实际战斗参与者在combat_result单独保留，不覆盖本轮配对 |
| public_combat_history / public_combat_memory | 发生；历史条目seq | observedRound、targetRound、pair、结果/击杀及证据；区分发生回合和后来可见回合 |
| board_snapshot / combat_start_protection | 发生；round+setup边界 | 两方阵容完整度、实体/卡牌/族/星级及catalog build/hash；保护含health/armor/immune/iceBlock/damageCap |
| recruitment_snapshot | 发生；round+观测seq | viewPlayerId、round、board、quality；公开招募阵容保留entityId/controller/cardType/cardId/zone/position/definitionComplete、tags.HAS_DARK_GIFT、darkGifts[]、effects中kind=dark_gift的kind/cardId及keywordFlags；缺字段为null/unknown，不能由HAS_DARK_GIFT推断具体gift ID，完整度不足不可证明没有赐福；不含商店或隐藏手牌 |
| tavern_upgraded / player_activity | 发生；动作seq | subject、action、from/to、phase；仅保留upgrade_tavern/gain_armor/play_minion等规则所读动作 |
| tavern_upgrade_affordability | 发生；round+招募边界 | canUpgrade、tier、gold/费用、必要手牌/资源证明、quality；仅本人私有 |
| selection_snapshot / selection_picked | 发生；choiceId+seq | category、origin、offered/selected、server-confirmed quality；不丢选择前快照 |
| game_build_observed | 状态；gameUuid | build、metadata catalog/hash/status，用于卡牌元数据校验 |

状态类可做key级patch：省略不变字段，显式null表示清空；每capture首帧和重置帧必须完整。发生类永不合并；边界player/board/selection快照不能被“最后值”优化抹去。
删去上传kind：shop_snapshot/shop_action、recruitment_trace/recruitment_counters、economy_snapshot/economy_changed、combat_trace、dark_gift_opportunity、combat_started及旧selection_opened/updated/resolved/chosen别名；当前规则依赖由上表边界/动作提供，C5逐项对拍后删除旧路径。recruitment_snapshot因formal-roster-status的公开dark gifts依赖保留，提取器只保存必要阵容证据。
未知kind/schema、超限数组和不合法字段返回422，capture不推进ack；保留错误摘要，不静默忽略。请求解压后上限4MiB、单帧≤1024事件；归档不走事件端点。

## 3. 上下文与来源分类

`localPlayer` 是实际打游戏的本机玩家；`perspectiveOwner` 是当前数据视角；`pairedAccount` 只由设备会话确定，不信客户端传入的网站账号。
人物结构为 `{playerId,name,fullBattleTag,accountHi,accountLo}`，未知可空；匹配用完整BattleTag/明确账号映射或裁判已确认绑定，不模糊匹配显示名。游戏内playerId仅在gameUuid/capture内有效。
GameType以原始明确GameType优先，FormatType/ScenarioID只作版本化辅证；矛盾记review，不能从赛事房间类型反推日志类型。上下文纠正产生新generation并重算受影响key。

| 日志/账号/视角条件 | 分类和处理 |
|---|---|
| GT_BATTLEGROUNDS 或 GT_BATTLEGROUNDS_FRIENDLY | 可上传内容；仍须网页in_room和以下身份分类 |
| GT_BATTLEGROUNDS_DUO | unsupported_duo；仅上下文/状态，不参与任何房间判定 |
| 明确非酒馆 | not_battlegrounds；每上下文generation一条说明，不上传对局内容 |
| 类型、角色或视角尚未确认 | unknown；状态可报，本地记录，暂缓内容，确认后从本局开头补传 |
| player，配对账号=在座选手，视角=该人 | player_primary；本人来源 |
| spectator，视角所有者=在座选手 | spectator_corroboration；低于本人，显示伴侣账号的裁判/观众/选手身份 |
| player_eliminated_watching，随后视角切到在座选手 | spectator_corroboration；原本人出局证据保留，观战区间按实际目标划分 |
| spectator/出局后观战，目标不在房间 | ignored_spectator；显示“观战对象不在本房间”，不投影事实 |
| player但账号A、打游戏视角B，或绑定冲突 | isolated_review；隔离来源，发review，禁止静默换席 |
| 未在进行中的网页房间 | paired_idle；只报状态/上下文，不上传游戏内容 |

Begin/Start/End Spectating 与本机明确出局联合判定角色；出局后继续观看不等于新游戏。C0原始前缀缺失时结构推断带quality，不升级为已确认账号证据。
真实匿名片段覆盖已有类型/角色；缺少出局后持续观战与双人观战等组合，保留待用户测试项，C4分类输入组合测试仍覆盖全部分支。
每条claim保存sourceSeq与当时sourceContext；来源最新状态仅用于状态显示，不能将历史私有证据改归后来的观战对象。未知owner不由最新owner倒填。迟到区间确认使用appliesFromSeq、appliesThroughSeq和targetIntervalId（或retroactive intervalId），只重提取相交回合；省略区间的旧全局纠正仅保留既有行为，新生产者必须给定明确范围。显式null清空视角，快照恢复保持同样边界。
C4最小Core前置保留CREATE_GAME前原始GameType/FormatType/ScenarioID与观战标记，按物理source隔离；仅唯一real+dummy战棋结构可确认player，非零账号本身不足以确认。完整客户端状态机、采集开关与桌面验收仍属于C7。 原始日志未证明gameUuid时保持未知；C7必须接通已确认identity UUID或网站显式绑定契约，不以模拟identityOverride代替真实入房分类验收。

## 4. 双状态机和采集开关

```mermaid
stateDiagram-v2
  [*] --> unpaired
  unpaired --> paired_idle: 配对成功
  paired_idle --> in_room: 进入进行中的房间
  in_room --> paired_idle: 离开/结束/被移出
  paired_idle --> unpaired: 解绑或令牌撤销
  in_room --> unpaired: 解绑或令牌撤销
```

```mermaid
stateDiagram-v2
  [*] --> unknown
  unknown --> not_running: 进程观测确认
  not_running --> login: 启动
  login --> hub: LoadingScreen HUB
  hub --> bg_lobby: BACON
  bg_lobby --> hero_select: CREATE_GAME
  hero_select --> shop: 招募边界
  shop --> combat: combat setup/STEP
  combat --> shop: 下一招募边界
  combat --> game_over: 明确终止
  shop --> game_over: 明确终止
  game_over --> bg_lobby: BACON
  game_over --> hub: HUB
```

角色/观战是与stage正交的状态，观战时仍有shop/combat；任意状态可因未知证据转unknown、进程确认退出转not_running。仅文件静默不证明游戏未运行；LoadingScreen FATAL_ERROR作为异常状态原因。
网页状态快照为 `{revision,state,roomId,roomRound,roomStarted,memberRole,archiveEnabled}`；游戏状态为 `{generation,stage,scene,round,role,perspectiveOwner,gameType,observedAt,evidence}`。
握手、每次ack、状态接口返回最新网页状态；Agent空闲/等待ack时每5秒访问ingest status，不另轮询网站。游戏状态仅变化时发送，离线心跳仅connection字段，不伪造阶段变化。
`uploadContent = web.in_room && gameType∈{normal,friendly} && role/perspective已确认`；未知/DUO/非酒馆只发上下文和低频状态。服务端分类再决定接纳、忽略或隔离。
Core在不上传时仍解析并把当前局事件保留本地；局中进房从seq1补传，离开/被移出立即停止内容发送，旧队列不丢，回到同一局可续传。新局新capture，不能混用ack。
桌面显示两状态、上传中/暂停原因、类型、角色、观战对象及服务端分类；网页显示“在线 · 第5回合 · 战斗中”“在线 · 酒馆大厅”“离线”“无伴侣”。断连阈值15秒，仅影响来源可用性，不证明玩家出局。
测试：C7状态时间线对truth；不在房间/局中进入/离开三个开关场景；C6正式房间、演示、测试视角和选手/裁判教程共用正式控件/动画，模拟资产独立。

## 5. 摘要提取器与旧kind依赖覆盖

下表依据旧 `formal-*.mjs` 与 `live-test-automation.mjs` 的实际kind读取；名字为迁移模块职责，不保留旧journal扫描接口。

| 提取器 | 输入kind | 每回合/跨回合紧凑摘要 | 旧消费者/新claim |
|---|---|---|---|
| identity | game_started、identity_observed、player_registered、player_name_observed、player_names_restored、perspective_changed | roster、绑定版本、账号/视角、局UUID | live-test-automation、formal-companion/god-binding/roster-status/shared-player-evidence；identity.* |
| continuity | coverage_gap、session_interrupted、spectator_ended、game_started/ended | 完整区间、缺口、终止和重入边界 | formal-companion/game-coverage/shared-player-evidence/hero-selection；coverage.* |
| clock | round_changed、player_snapshot、board_snapshot、combat_start_protection、game_ended | round/phase及确认边界 | formal-skill-timing、live-test-automation；clock |
| publicPlayer | player_snapshot、player_changed、player_outcome、board_snapshot | health/armor/tier/hero/power/trinket的值及变更；动态排行与最终名次分离 | formal-roster-status/shared-player-evidence/target-evidence；player.* |
| battle | combat_pairing、combat_result、public_combat_history、public_combat_memory、player_changed、board_snapshot | pair、win/loss/tie、伤害/保护/ghost、证据与质量、击杀关系 | live-test-automation、formal-game-coverage/shared-player-evidence/elimination-order/animal-automation；battle.*、kill.* |
| elimination | player_outcome、player_snapshot、player_changed、combat_result、public_combat_history | 明确出局、同时出局偏序、终局八人证明 | formal-elimination-order/final-placements/placement-reconciliation；elimination.*、placement.* |
| combatOpening | board_snapshot、combat_start_protection、game_build_observed | immutable setup两侧完整阵容、数量/族/星级、保护与catalog版本 | formal-dog-evidence/animal-automation/roster-status；animal.* opening |
| recruitment | player_snapshot、player_changed、recruitment_snapshot、tavern_upgraded、player_activity、combat_start_protection | 招募起止armor/手牌数量、升本事件、打出随从计数、完整能力标记、公开招募阵容dark gifts及完整度 | formal-roster-status/animal-automation/shared-player-evidence；player.dark_gifts、animal.* execution |
| affordability | tavern_upgrade_affordability | 边界可升本结论及必要资源证明 | formal-upgrade-affordability、formal-animal-automation；animal.* upgrade |
| selection | selection_snapshot、selection_picked | choice生命周期、hero/trinket/dark gift选项及确认选择 | formal-hero-selection/animal-automation；animal.* selection |

formal-target-evidence另读招募player_snapshot、出局player_outcome及combat_pairing/board_snapshot，分别落publicPlayer/elimination/battle。formal-game-coverage的开局与回合快照完整性落continuity。formal-dog-evidence读两种setup快照及build星级，不能只留阵容数量。
formal-automation/conflict-review/native-context/demo-adapter/registration-visibility保留网站动作/复核/视图职责，只读claim摘要；formal-matchmaking/pregame-readiness/release-pool/public-origin不是原始事实消费者，继续留网站。formal-final-placements保留终局补录动作，不从动态排行榜推断最终结果。
摘要必须保留规则所需的起点/终点、动作序列、完整性和证据引用；“没发生某动作”的结论要求完整窗口，不能由空数组证明。卡牌build/hash不匹配时相关动物证据缺失，交人工补录。

## 6. claim、key、一致性与补全

事件引用游戏playerId；绑定后key使用稳定网站playerId，动物使用animalKey，禁止新增数字动物编号判断。规范key为 `roomId/roomRound/gameUuid/gameRound/kind/subject[/pair|requestId]`；pair按playerId排序，null回合使用game。
基础key：identity.name/fullBattleTag、player.hero/health_end/tavern_tier、battle.pair/result/damage、kill.actor、elimination.round、placement.final；动物key含animalKey、声明requestId与effectRound。
claim为 `{key,value,evidenceRefs,sourceId,perspectiveOwner,visibility,quality,completeness,bindingRevision,observedRound}`；来源优先级本人 > 观战该人 > 其他公开观察，private仅原始owner可用；服务端按kind/字段可见性白名单校验，不能只信客户端public标记。人工修正作为独立authority层保留，采集不能覆盖。
同key同值合并证据，保留独立来源数，单一来源可生效且标single_source；低优先级异值也必须review，不以多数票、收包先后来覆盖。最高优先级缺席/掉线时可用低优先级有证据值补全。
重连补传相同值幂等；与已生效值不同，生成review及候选更正，网站通过现有复核动作确认后修正，不能静默撤销领域效果。review摘要含key、现值/候选、来源分类、证据类型、缺口、受影响回合及声明，不泄漏私有payload。
完整八人终局证明须同局8个唯一已绑定真人、每人明确最终名次/终止依据、名次合法且包含并列规则、有效终局边界和无冲突；单纯GameEntity COMPLETE或排行榜1–8快照不足。可采用多来源逐席终局证据；不强制每席都有伴侣。
身份迟到/人工绑定修正以反向索引重算涉及玩家key，清除旧映射候选并review已应用差异；不全房扫描历史。未知UUID/身份或不完整证据保持missing/review，不拼接不同局。
覆盖率按当前应有key集合计算：身份/英雄为在座8席；回合席位从房间名单减去已明确在此前出局者生成，不能因某席位没有观测就删除分母。参与尚未知的席位在可见边界前为pending，边界到期后为missing；对阵未明也保留该席位的对手/战果待补key，明确轮空才标not_applicable并附证据。最终名次仅终局需要。每key分本人/他人补全n来源/缺失，人工另标manual；覆盖率=有有效值的到期key/到期key，pending和not_applicable分别列出数量与理由，分母随摘要返回。
C0当前非本人英雄/健康/等级有直接证据；非本人姓名、直接对手、明确出局缺少原始标签；战果/伤害/击杀覆盖未知。缺项只能由本人或观战者提供，否则裁判录入，不承诺8来源以外事实必然齐全。
健康区分即时观测与health_end（下一招募边界确认）；等级不替代最终星级，动态排行榜不替代placement.final。单人已证实对阵可反向补pair，须保留推导规则证据，DUO不得套用。
补全验收：C4缺1/3伴侣、掉线重连/永久掉线与truth/可见性逐key核对，断连重传不同值必review；C8在实际网站展示同一覆盖率分母。

## 7. 增量、确定性与恢复语义

每capture按seq归约，重复seq不重复应用，gap帧不越过ack。跨来源到达可乱序，摘要集合以稳定eventId及证据排序归约，禁止使用当前时间决定规则结果。
本批更新回合索引，仅dirty回合重提取及依赖该key的规则重算；关闭回合清除内存原事实，只保留摘要和frame范围。迟到事实从SQLite载入该回合，不载入整局；身份/游戏上下文改动使用反向索引限定影响。
为避免“一条一批”和“整局一批”产生不同中间领域事件，领域发布只在显式semantic seal上发生，不按HTTP批次flush。seal记录roomRound、phase边界、room context revision、每来源seq水位与已确认缺席/掉线集合，作为持久控制输入。
正常seal在已接纳活跃来源都报告该游戏边界后产生；缺席/断连超时由持久source_unavailable控制记录释放，不由重放时钟重新判断。无伴侣席位不进入来源等待集合；唯一有效来源也能独立完成seal并发布公开事实。
控制记录及输入cut保持相同，四种切批与跨来源到达次序必须得到逐条相同room_events；这要求测试重放同一逻辑控制输入，不能在每种切批时重新生成wall-clock超时。在线接纳/离线控制变化本来就是不同输入，报告须区分。
seal内按key稳定顺序比较上次判定，只追加值/状态变化。已关闭回合或终局后的补传、迟到身份/权威上下文纠正一旦持久化且连续seq齐备，直接生成correction seal，引用被修正seal与相关来源水位，不等待下一游戏边界或其他来源心跳；相同输入去重，异值必须review。最终capture结束不是拒绝合法重传的条件。活跃状态预览可立即变化，但不触发领域动作或占用room_events revision。
切批/跨来源排列测试还必须自行从同一原始来源事件与上下文生成seal，比较最终摘要、有效claim、领域结果和review集合，不可只固定旧seal而掩盖乱序差异；同一持久输入及控制序列的崩溃恢复要求room_events逐条相同。不同在线可用性历史产生的暂态事件轨迹可不同，但最终有效结果必须收敛；差异及更正不得静默覆盖，C4/C8分别保留两类断言。
verify模式每批从头重算受测capture/room并深比较摘要、claim与最终seal事件；仅测试启用。C4覆盖原样/单条/随机/整局批、传输乱序、迟到身份；C8中途kill后与同输入不中断运行逐条比较。

## 8. API、授权与上传

公网均`/ingest/v2`：`POST /pairings`领取短期一次性配对码；网站已登录用户确认配对；`POST /sessions`用设备凭证换短会话；`POST /captures`携上下文建立capture并返回ack、服务端分类与网页状态。
设备令牌只在握手验证并缓存会话身份，撤销/重配通过generation失效缓存；每capture绑device/account/session及gameUuid，不允许复用到其他账号。设备令牌仅本机受保护存储，SQLite存hash，日志不打印。
`POST /captures/:id/frames`要求capture会话授权；连续帧提交后返回 `{ack,webState,classification,archiveRequests}`。gap返回200及当前ack/expectedSeq（不丢客户端队列）；同seq同规范hash返回相同ack，不同内容409并持久隔离capture。
`POST /status`接受变化的game_state和capture连接状态，返回网页状态/分类/归档请求；无房间时可用。断连由ingest心跳推导，设备不得自称在房间。
内部接口只监听loopback并校验独立internal token（环境变量，不入库/仓库）；网站上下文、设备身份解析与领域消费为不同权限，公网转发禁止访问内部路径。

| 方向和内部路由 | 请求/响应契约 |
|---|---|
| ingest → website `POST /internal/ingest/v2/resolve-capture` | deviceAccount、context、captureId → roomId/roomRound/memberRole、roster/bindings、archiveEnabled、contextRevision；无匹配返回paired_idle |
| website → ingest `PUT /internal/v2/rooms/:id/context` | 单调revision、名单/完整标签、局次、animalKey、批准声明/效果时间、人工修正；相同revision相同hash幂等，异值409，旧revision拒绝 |
| website ← ingest `GET /internal/v2/events?cursor=` | 持久全局cursor、roomId、roomRound、roomRev、eventId、key、value、evidenceSummary、contextRevision；游标后有序流，支持分页/断线续传 |
| website ← ingest `GET /internal/v2/rooms/:id/status` | source分类/角色/owner、席位双状态、coverage各项分母、lastAck/lag、review摘要；无私有详情 |
| website → ingest `POST /internal/v2/rooms/:id/archive` | 裁判授权的启停、roomRound、revision；仅本局有效，不能追溯上传未开启归档的局 |

website adapter逐room消费：校验局次/context revision，经窄权限battle/elimination/placement/effect/review动作写领域状态；eventId去重记录和消费cursor在同一SQLite事务提交。崩溃重试不能双应用；context滞后先补上下文再重试，过期局次隔离不写当前局。
网站重启从已提交cursor续读；ingest不能删除尚未消费room_events。浏览器初连完整快照，后续最多每2秒合并一次；不同权限视角独立投影缓存，不能跨viewer共享私有切片。可选阵容订阅最多1Hz。

## 9. SQLite schema、checkpoint与崩溃恢复

SQLite WAL、`synchronous=NORMAL`、单写者；每25–50ms组提交，只有COMMIT成功才ack。进程崩溃恢复保证已提交帧；突然断电的NORMAL持久性局限须保留，客户端队列以server ack重核，不能声称硬件故障零丢失。

| 表 | 主键/关键列及用途 |
|---|---|
| devices | device_id；account_id、token_hash、generation、revoked_at；配对码独立pairings表含expiry/used |
| sessions | session_id；device_id、generation、expires_at、token_hash；会话授权 |
| captures | capture_id；session/device/account、game_uuid、context_json、ack、isolated_reason；来源生命周期 |
| frames | (capture_id,first_seq)；last_seq、canonical_hash、event_hashes、codec、round_index、committed_at；`events-ref-v1`不重复存事件内容（`encoded_payload`为空），内容只在events表，旧`canonical-json`帧仍可恢复 |
| checkpoints | (capture_id,through_seq)；schema/reducer_version、summary_json、state_hash、binding_revision；最近2份有效快照；schema 3的hash取自存储文本本身 |
| room_state | room_id；context_revision/json、last_rev、last_seal；seal不再写整份聚合快照（state_json保留列，仅显式传入时写） |
| control_records | control_id；room_id、type、canonical_payload；seal、source_unavailable及权威上下文输入 |
| room_events | cursor整数主键；唯一(room_id,room_rev)、唯一event_id；key/value、证据摘要、seal_id |
| archives | (room_id,room_round,source_id,archive_id)；manifest/hash、offset、state、path |

每capture每1000事件或120秒在当前已提交seq生成checkpoint，局末强制生成；frame/index/checkpoint/ack在同一提交内一致。房间seal在该帧所在组提交的savepoint内执行，帧、control record与room_events同一事务，已ack的帧必有其seal。
启动验证schema/reducer版本和checkpoint hash，选最近有效快照；损坏则退前一份，再不行从frames重放并报警。按capture seq重放尾帧，加载room context/control records和已发布rev，重建dirty/反向索引；恢复完才接收上传。
帧canonical hash不符或seq冲突隔离该capture并记录最后安全ack，不能跳过损坏帧继续归约；其他房间可服务。普通checkpoint不删除frames，晚到回合与恢复依赖保留；未来清理必须先定义可恢复保留期，不在本轮擅删。
验证：C3提交前不ack、重复/gap/冲突、checkpoint坏退回；C8 kill ingest后room_events逐条相同，网站事务故障重试效果恰一次；数据修复只用自动快照+dry-run脚本和隔离副本。

## 10. 原始日志归档协议

只在房间本局开启测试归档时，Agent记录本局Power起止byte范围及LoadingScreen关联范围；结束后才压缩，压缩方案待S1。没有开启不保存/上传归档，实时本地事件队列不受影响。
manifest含archiveId、room/round/source/capture、deviceAccount、role intervals、perspectiveOwner、gameUuid、build、原始文件/片段SHA256、byte范围、压缩codec/长度、原始长度、客户端时间和serverTimeOffset/采样误差；未知明确null。
服务端对局结束后通过ack/status下发 `{archiveId,uploadId,chunkBytes:262144,nextOffset,maxBytesPerSecond:262144}`，客户端只在实时队列空闲时上传，实时请求优先；每块≤256KiB，默认总限速256KiB/s。
`PUT /archives/:uploadId/chunks?offset=N`附chunk hash；写暂存文件、提交offset后返回nextOffset。同offset同hash幂等，不同hash409；不连续返回期望offset。重启从服务端offset继续，不能只信客户端进度。
`POST /archives/:uploadId/complete`校验压缩文件长度/hash及解压片段hash后原子更名complete；不完整/越界/解压超限保持quarantine。服务端路径`data/ingest/archives/<room>/<round>/<source>/<archiveId>`，标识经校验不允许路径穿越。
归档配额为每capture一份有效manifest，配置限制单份原始/压缩大小及room总量；申请前按声明大小预留、失败释放，超限拒绝并显示缺失，不挤占实时帧存储。具体默认值在C3按C0实际最大文件回填，不伪造已测容量。
本地仅留最近20局归档，旧的移pending-delete，不直接删除；中断上传保留状态。服务器收齐状态按预期来源显示8/8或9/9，缺伴侣席位与缺归档不同标记。
`tools/ingest/assemble-multisource.mjs`校验每份manifest/hash，按gameUuid、身份、round/STEP对齐，保留各来源原始事件/时钟偏差，不把公共事实复制成真实多视角；输出含来源与缺口的回放包。
C8验收：开启→结束→请求→分块续传→收齐→组装→重放与原运行相同；手册提供2/8/9伴侣档及归档加入外置corpus的方法。

## 11. 流量、内存与成本预算

预算均参考而非门槛。旧流量样本约787事实/来源/13分钟、JSON1.06MB、gzip估算0.2KB/s/来源，仅先验，不当v2实测。
1000房间为8000来源、约8000事实/s；若每来源1秒一帧，约8000POST/s（2秒批约4000），不能把8来源误当1房间请求；实际空批省略后按S1实测。帧最大1秒等待，关键发生/上下文/终止立即flush。
暂定上行预算0.2–1KB/s/来源；下行用S6实际投影测每viewer每局，不能用上行替代；归档体积按每局真实片段压缩大小，当前未测不给虚构MB值。
S1输入为当前Core处理外置真实语料的事件（含可见公开事实）；比较JSON+gzip、状态增量+gzip、增量+brotli4–6、跨帧压缩上下文，并比较归档gzip9/brotli9/11。记录字节、CPU、RSS、压缩时间；归档选压缩比高且单局压缩≤1分钟者。
S6用同一模拟房间revision序列、选手/裁判视角，比较每rev完整gzip流、2秒完整brotli流(lgwin16–18)、2秒JSON差量；每viewer字节最少者优先，完整与差量差<20%选完整。测试重连首快照、权限切换与flush/末帧，不能只测离线JSON。
公网C8b：10房×8来源×5viewer完整一局，至少真实Agent来源路径已在C8验证；客户端与服务端记压缩后线上上下行字节、协议头及归档另列、ack p50/p99、失败/重连与最终seq/event去重。
平均来源字节=上行总字节/80，观看者字节=下行总字节/50；`Mbps = bytes×8/durationSeconds/1e6`。100/1000房按10房实测乘10/100，上下行和归档分列，说明线性假设与突发峰值，不能冒充公网1000房实测。
内存参考：每来源8玩家×15回合×约1KiB摘要≈120KiB，8000来源约938MiB；加当前回合原事实/索引/Node对象与阵容证据需实测，不能当上限。9来源合并不重复拷贝全部原事实，rule索引用不可变摘要引用。
每批工作近似O(本批事件+dirty回合事实+依赖key/规则)，关闭回合晚到的I/O只计该回合；身份修正O(该玩家相关key)。共享投影每revision每权限类别一次，viewer鉴权和私有切片各自执行。
C9记录各进程CPU/RSS、event loop p99、ack/事实到room_event延迟、写入/恢复耗时与网站应用CPU，跑100突发/1000错峰/1000突发/错峰kill恢复；只做一轮低成本profile优化，数字不阻塞交付。

## 12. 决策、旧模块迁移和验证

已定：HTTP/1.1 keep-alive批量POST、SQLite WAL逐帧存储/NORMAL/组提交、单进程单线程。C9有实测需求才按roomId分片worker，不在C2扩增存储/传输spike。
S1选择状态增量+流式brotli q6，每64个非空帧主动reset。原选型基准为172454字节/来源/局；R2真实Desktop默认启动Agent重放同一`c83ef9235b09eec0-g001`后，18个线上frame请求体合计50862字节，ACK 1113并生成69条`room_events`。原始基准保存在外置`$ZOO_WORK_ROOT/spikes/ingest-v2/s1/`，本轮真实链证据在`$ZOO_WORK_ROOT/logs/optimization/round-20261026e/r2-desktop-e2e/report.json`。
跨POST流式chunk协商`br-stream-v1`并带epoch/chunk/reset，不能标成独立`Content-Encoding: br`。`state-delta-v1`在epoch首帧携带pre-frame完整玩家基线，后续`player_snapshot`按playerId和字段set/unset传输；新玩家用full replacement，服务端必须在验证、规范hash、持久化和归约前还原完整事件。Agent在HTTP前持久分配capture/seq及pending post-baseline；只有响应ACK精确覆盖本批末尾，才在同一SQLite事务内推进ACK、提升baseline并删除observations。断连、重启、401、未知epoch/chunk、gap或响应不确定时重新登录/重POST capture读取权威ACK，以ack+1和新epoch chunk0 reset恢复；ACK回退、领先或不连续映射均fail closed。服务端reset同时清Brotli和差量状态，存储只保存独立可读的还原后规范帧。
归档选择brotli11，42.78MB片段压为989255字节，含解码验证52.05秒；brotli9为1145837字节/0.45秒。q11尝试超过60秒则取消并用q9重压，原始范围/任务状态保留，不阻塞实时上传；大局与取消恢复留C7验证。仅测代表局，不声称43段都在1分钟内。
S6选择每2秒合并完整投影+brotli流，q5/lgwin18：实际网站projectRoom加显式状态/覆盖率测量适配器，156个revision合并为72条；裁判5530字节、选手5473字节HTTP响应（含压缩实体4876/4819字节），差量响应5563/5514字节，无20%收益，按计划选完整。逐消息flush/解码及投影重建、重连和同连接权限切换验证通过，均新压缩流+完整首快照。报告为外置`$ZOO_WORK_ROOT/spikes/ingest-v2/s6/result.md`及result.json；虚拟日志时间加速、loopback真实HTTP测量，不是尚未实现C6发布器或公网实测，C6/C8必须复验浏览器与实际端到端。

| 旧模块/路径 | 新位置或删除时机 |
|---|---|
| Zoo.Collector.Core | 保留，C7加LoadingScreen、上下文/角色、公开信息和状态接口 |
| Zoo.Agent / Desktop | 保留，C7改为单一v2队列/上传与双状态显示；删除capturePlan与旧上传依赖 |
| Zoo.Parser.Worker、服务器raw log上传 | C6删除；解析只在Core，原始日志仅测试归档离线使用 |
| services/platform、infra/platform、PG/outbox/consumers | C6删除代码/配置/测试；PG容器stop保留，不删除用户数据 |
| live-test-automation/reducer/rankings、settled-eliminations | C4摘要/基础claim与终局证明；C6删旧实现，后者确认无消费者才删 |
| formal-companion、platform-bridge、capture-plan | C3网关会话+存储、C4来源/房间摘要、C6网站resolve/status适配；随后删旧路径 |
| formal-*-evidence、formal-game-coverage、formal-elimination-order、formal-hero-selection | C4提取器和C5 EvidenceRules依赖查询；不保留journal全历史扫描 |
| formal-animal-automation | C5只读摘要；稳定animalKey，差异写ingest-v2-golden-diff.md |
| formal-automation及正式UI/教程/演示 | 保留网站领域动作/复核与共享控件，C6消费room_events、显示状态/覆盖率 |
| 旧observations/compact上传、旧live-test页面/夹具 | C6删除；C0匿名真实片段、C4新测试和C8协议替代，不保留兼容入口 |
| tools/formal-beta/start-local.mjs | C6一条命令启动网站+ingest，不依赖PG；C10文档化开发启动/恢复 |

验收命令分级：T0改模块测试；T1 `npm run test:ingest`≤30s或changed；网站变化加`npm run test:smoke`；T3仅C6/C10；T-REAL仅C4/C5/C8；C7只跑受影响.NET并在阶段末全.NET。
C5对照C0逐回合旧参考，差异逐条附证据，不能复制旧身份门禁错误。C1/C5/C8各一次独审；C6删除旧入口后全量、UI各视角与教程、C8实际绑定/自动应用/恢复/归档验收均独立保留。
设计原则对应：dirty-round成本与摘要释放→C4增量/迟到回合；verify→C4四切批；seal/存储→C4乱序及C8恢复；单路径→C6旧路由删除检查；职责边界→C6网站事务恰一次与C5规则权威对拍。


## 13. 吞吐修复（2026-10-27，topic/ingest-perf）

结论：每帧成本不再随房间历史增长。依据：真实派生单房间从每秒3帧提升到约820帧（文件库、27帧一组提交），20房间约550帧/秒，ingest堆约2.6MB/房间；5房间room_events与修复前逐字节一致，T-REAL 43/43与C4的11项门槛在最终代码上重跑通过。验证：`tools/ingest/bench-throughput.mjs`、`npm run test:ingest`、C4工具链。
- RoomAggregator重建：重启后由room_events（applied、review、emitted、revision）、control_records（seal hash）和store已恢复的SourceReducer摘要重建，不读整份快照；在任意control序号重建，后续room_events都与不中断运行逐条相同（`tests/ingest/room-consumer.test.mjs`，以及真实派生房间的重启复核）。
- seal只检查自上次seal后候选、已应用值或人工修正有变化的key，以及被回合门控延后的key；冻结claim经引用稳定的缓存映射。review按(key, reason)分槽：同一key同时存在来源冲突和已应用值变化时，旧实现每次重查都会交替重发两条review，真实派生房间的room_events因此约翻倍，结果还依赖重建时机。
- SourceReducer：事件入库前深冻结，回合提取按事件缓存片段，只重组不复制；上下文按appliesFrom/appliesThrough断点区间记忆；身份事件不再重提取该玩家全部回合（提取不读身份，聚合器在身份变化时重映射）；有持久加载器时，关闭回合只保留claims，已应用seq的hash只留在SQLite。
- 网关：帧上传路径对in_room解析结果缓存`resolveCacheMs`（默认2秒），idle或失败不缓存，网站推送房间上下文或归档开关时清空；状态、建capture和归档请求仍每次询问网站。
- 容量边界：单进程按C9的15分钟压缩时间线（约1.48帧/秒/房间）可承载数百房间；1000房间实时需要按roomId分片到多个worker或进程，分片尚未实现，C9报告给出实测上限。
