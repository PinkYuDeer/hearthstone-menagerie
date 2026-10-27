> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../../../docs/architecture/architecture.md)和[runbook.md](../../../docs/operations/runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# 真实游戏测试房接入发现

日期：2026-10-15。范围：只读核对现有规则、赛事引擎、旧站鉴权、平台桥接和赛事页面。本文是根实现的接入依据，不表示下列新增 API 或自动判定已存在。没有修改实现、旧 collector、正式房间、账号或线上数据。

## 结论

可以先准备一个持久、隔离、空出本人席位的本地测试房，使用原 `TournamentEngine` 计算真实动物规则。本人仍以真实账号登录并占据选手席位，另七席是服务器托管的参赛记录；它们映射真实对手的观测资料，但无需对手安装插件、登录网站或执行动物操作。

最小接入需要新增一个受限测试房控制器，把已关联到本次授权游戏的 Parser 事实转成现有领域 action。现有平台 0.1 只有运输、解析与技能通知确认链，尚无自动主持。不要以既有 `/api/demo/rooms` 的“测试视角”代替此测试房。

## 现有接入点与持久化

- `lib/tournament.mjs:1207`：`TournamentEngine` 的 `serialize/restore` 已能保存房间、会话及附加房间元数据。`publicRoom` 会删除选手 session token，保留其余普通房间字段。
- `lib/tournament.mjs:1405`：`createRoom` 只允许 judge，默认创建 workflow 2、3 局；现无测试模式参数。默认首局抽签不重复，并排除狮子 1 和猴子 14。
- `server.mjs:288`：房间默认持久化至 SQLite WAL；`dataFile` 可设置为专用路径，`sqliteFile` 默认为 `${dataFile}.sqlite`。`transaction` 提供同房间串行、失败恢复和持久化回调。
- `lib/demo-rooms.mjs:17`：`DemoRooms` 明确不进入 live engine/SQLite，内存 Map 默认 30 分钟 idle 清理，浏览器轮询才推进，无法支持持久真实测试与既有平台 membership。
- `services/platform/rules.ts` 的规则清单仍标记 `automationStatus: manual-adjudication`、全部 `automaticScoring: false`。新自动测试能力应另行明确其覆盖范围。

建议的最小持久方案：

1. 启动配置或本地 CLI 调用一个服务内部的测试房工厂，使用真实 `TournamentEngine` 创建固定单局测试房，保存 `mode: live-test` 等不可由普通客户端随意写入的标记。创建时即可准备七个托管席及一个未认领的本人席，不需要用户先提供账号。
2. 保存稳定测试房 id/短码、本人席 id、托管席 id、测试配置、参与者映射、最后已消费 fact 水位、每条自动 action 的去重凭据与原因。重启恢复同一个房间，不能每次重启创建新房或重新抽动物。
3. 本人登录后按原账号链创建 player session，原 `join/rejoin` 或受限“加入测试席”命令只把这个真实 token 绑定到保留席。保存 owner account id 后限制该房只有本人可认领；内部 judge/bot token 始终不返回页面。
4. 初始动物应由测试房工厂设置受限固定选角，或由仅适用于 `live-test` 的 draw 配置完成。现公开 `pick` 仅允许 `pick` 阶段；首局 `draw` 是随机动物，不能先随机再从任意客户端覆写 picks。
5. 设置 `plannedRounds: 1`，结算后显示“新一局测试”以建立新的游戏关联及新测试房/新测试轮。已有 session/game 的映射不能复用于下一场真实游戏。

部署隔离可选择：本地专用进程使用 `--data-file <专用目录>/rooms.json`，且平台使用专用 PostgreSQL 数据库；这能物理隔离全部统计和账号数据，但真实账号必须在该本地站按正常流程认证。若最小实现使用现有旧站账号库与主引擎，则必须在所有正式统计入口过滤测试房，详见后文。两种方案均不可关闭旧站账号鉴权来模拟“本人已登录”。

## 真实账号与席位授权约束

- `lib/account-http.mjs:53` 的 cookie 认证使用 HttpOnly `zoo_account`；`verifyActor` 会核对 bearer session 的名字与已认证账号一致，judge 还需裁判资格。
- `server.mjs:1191` 的 `/api/session` 不允许客户端把另一个战网名填为本人身份；正式接口创建 judge session 仍受教程资格约束。测试控制器可拥有内部系统 judge 能力，但不能把该能力交给本人或设备。
- `lib/platform-bridge.mjs:9` 说明桥接独占旧站账号/席位授权。`membership` 要求账号名对应 active、1–8 座位且存在 player session token，并校验 session role/name。
- `/internal/platform/v1/principal` 从 cookie 查询真实账户；`validate` 每次重验 accountProof 与 active membership；它不信任客户端 userId/playerId。
- `services/platform/app.ts:116` 的 pairing approval 拒绝客户端提交 userId/accountId/playerId。设备最终固定绑定本人 account/room/player/capture；移出席位、退出账号或撤销设备会失效。
- 因此可以在未登录前完成房间与入口准备，实际读本人采集资料和配对必须等其真实登录、入座、批准设备后进行。

### 托管席与真实对手的名字

托管席只需内部身份，不需要注册七个账号，也不需要七个客户端。`set_seat` 创建的是 `sessionToken: null` 的手动席；`request_skill` 强制 `ownedPlayer`，所以仅 `set_seat` 无法提交托管席的赛前声明。可由控制器创建仅服务内部可用的 bot player session，或新增等价的受限托管能力，仍走原技能验证器。

优先保留 bot 的内部唯一名字，另外保存 `observedBattleTag`、本场 `gamePlayerId`、必要时 account key，并在测试房 UI 渲染观测标签。**不要直接把真实对手名作为可授权的 bot 名字。** 旧引擎存在按名字恢复席位，bridge 也按账号名寻找 active player；若必须重命名，需同步禁止普通 `join/rejoin` 认领 managed 席位，禁止 bridge 为 managed 席位发 principal，并保持 owner 真人席独立。

参与者稳定主键应为“已关联本场游戏 + 游戏 PLAYER_ID/account key”，显示名仅用于呈现。英雄实体会被复用，战斗 CONTROLLER、英雄名、数组位置都不能替代真实 PLAYER_ID。名称缺失/冲突时显示待识别，不能随意把未知人贴到第一个空位。本人身份必须先与原授权 player/account 对上，其他七人才映射到托管席；这不授予对方账号权限。

## 推荐七席动物

默认使用以下七个不同动物；本人选角发生重合时从纯积分备选池替换。现有正式选角禁止重复，无需为测试放宽这一规则。实际动物描述来自 `dist/js/roles.js`，运行校验来自 `lib/skills.mjs`。

1. **大象 2 · 庇护**：第 4–8 名自动按上浮两位的初始名次积分计算，实际名次不变。`PASSIVE_ROLE_IDS` 包含 2，无需申请；自动出局与名次记录可直接触发。若上帝首局效果需要时点，仍须真实淘汰回合。
2. **乌龟 5 · 玄甲回响**：自动生效，动物技能额外加分减半、技能扣分免疫，基础名次与裁判修正不变。不需要场内动作或对手配合，适合验证积分组合。
3. **熊 11 · 巨型**：自动免疫作用于自己的动物技能，不能成为技能作用目标；真实战斗事实照实登记。托管策略必须避免让小鹿/臭鼬/鸳鸯等技能选择熊。
4. **熊猫 20 · 团宠**：自动生效，最终名次低于自己者 +1、高于自己者 −1；自己第一名额外 +1。只影响积分。相同回合淘汰不能凭到达顺序推定先后，应保留实际时点或待核对状态；必要时使用原 `adjudicate_panda`。
5. **小鹿 4 · 联动**：赛前绑定一人，自己不为第 8 名时采用对方初始名次积分，目标不变。控制器赛前选一名非熊其他席位自动 `request_skill`；这是 `SCORE_ONLY_ROLES`，默认自动确认。开局后无需执行动作。
6. **臭鼬 12 · 反弹**：赛前可指定自己，逐条反转动物技能分；给自己时没有额外收益。默认让托管臭鼬选择自己，减少未知目标依赖，仍可验证熊猫等积分与反弹。纯积分声明可自动确认；此七席配置不引入需在炉石执行的反转场内限制。
7. **鸳鸯 19 · 连锁**：赛前绑定非熊其他选手，在其他技能与修正结算后双方最终分平均；分列第 7、8 名各先 +1。纯积分赛前声明可自动确认，不改变游戏操作。

备选：鼠鼠 3（赛前纯积分互换，连续两局目标限制）、黄鼠狼 6（局后指定目标自己 +1、目标 −1）、锦鲤 28（局后服务器掷骰，不接受客户端/裁判自报点数）。若使用黄鼠狼或锦鲤，控制器须真实进入 postgame 后自动提交托管席申请，不能无事实直接跳结算。猴子 14 也是纯积分，但首局正式抽签排除它，不宜作为默认首局选择。

不选七席的原因：狮子/小猫/兔子/狐狸/穿山甲/苍鹰要求实际淘汰、升级、布阵或黑赐限制执行；河豚会重排爆炸出局，不应强行改写一场普通真实游戏；狗/刺猬/雄鸡依赖额外战斗事实与局后核对，单一玩家日志不能保证看到所有七人的完整触发。孔雀/猫头鹰/白狼/蜘蛛/火烈鸟可作为后续专项测试，但需明确局部视角覆盖，不能自动补齐看不见的记录。

## 上帝门槛

默认 `createRoom` 保存 `settings.godWorkflowVersion: 2`，`start_game` 强制先选上帝能力。若测试房没有真人裁判参与，必须明确处理：

- 最小配置可以只在 `live-test` 创建时使用现存的 `godWorkflowVersion: 1` 兼容设置，不选借用技能，不产生首局第 8 回合绑定要求。不要改变正式房间默认值。
- 若本次也测试上帝，控制器先选择未被 BAN、未被选用的纯积分能力（臭鼬 12 唯一允许重复借用），赛前声明；第 8 回合开始依据完整真实在场排名调用 `bind_god`，从第 9 回合生效。不能用最终名次倒推出 R8 共生对象。
- 上帝绑定与各场技能 timing 是正式引擎守卫；不应为自动完赛而跳过或伪造。

## 从可信观测到现有 action

赛事 `room.roundNumber` 是本次赛事第几局，不是炉石游戏回合。游戏回合仅出现在技能和战斗 payload；测试控制器应另存当前已观测游戏回合/阶段及来源 fact，不能反复增加赛事 roundNumber。

所有自动 action 都应：绑定当前 owner/room/capture/interpretation/game；检查观察的正反方、本地选手和质量；在服务器读取当前 revision 后通过同房间 `transaction` 调用 `engine.action`；去重键和 action 原因与房间更新原子持久保存。失败保存阻塞原因，重试不得重复扣分/出局。页面看到的进度来自服务器快照，不让浏览器自己充当计时主持。

可用 action 与条件：

- **赛前初始化**：内部 judge 执行 `draw`/`advance` 或受限固定测试 draw；托管 player session 执行 `request_skill`。`start_game` 只在赛前申请/通知等守卫全部通过，并确认本场授权游戏已开始时调用。不能对未知真人技能自动声称“全部已执行”。
- **显示回合**：精确关联本场的 `round_changed` 可更新测试房的 observed round/phase；现引擎没有通用 `next_game_round` action。重复、旧轮或未关联 facts 不回退当前游标。
- **自动出局**：`record_elimination {playerId}` 按从第 8 名向前填充，七人出局后自动补唯一赢家。只有已知真实淘汰顺序时按此调用；同回合多人无顺序时不要按 fact 接收顺序排序。
- **最终名次**：可信终局快照包含完整互异 1–8 名时，可逐一 `rank {rank,playerId}` 补齐/纠正；应核对既有出局记录，冲突进入待核对。`PLAYER_LEADERBOARD_PLACE` 活人即时排名不是最终名次，不能仅看到数值 8 就登记淘汰。
- **淘汰回合**：judge `set_elimination_round {playerId,gameRound}`。`record_elimination` 本身不保存游戏回合，必须在事实存在时单独记录。历史回补只在能够证明时写入。
- **真实击杀**：judge `record_combat` 接受 killerId/victimId/gameRound 等。仅明确真实击杀时用，`combat_result` 普通 win 或 lethal 候选不等于全局已淘汰。默认七席无需此自动链即可完成排名积分。
- **专项战斗技能**：具备完整双方身份/回合/数量或伤害事实时，judge `record_skill_battle`、`report_skunk_damage`（刺猬旧命名）、`resolve_*` 等可走原验证器。缺事实应显示“未观测/待核对”，不能补“未触发”。
- **局后与结算**：完整实际名次、必要淘汰时点、上帝绑定及所有申请/协作等守卫满足后 judge `finish_game`；存在局后项则自动处理托管的合法局后申请/核对，再 `prepare_settlement`；最后 `confirm_settlement` 锁定测试结果。不得用 `settle_match` 试图绕过同一套门槛，源码明确它仍检查守卫。

### 当前 Parser 事实的实际限度

`tools/zoo-platform/src/Zoo.Parser.Worker/StreamingParser.cs` 将 `round_changed` 映射为 `game.phase.v1`、`game_ended` 为 `game.end.v1`、`combat_result` 为 `battle.outcome.v1`；保留 `player_state/player_snapshot` 等一般事实。每条普通事实的 coverage 仍写 `windowComplete: false`，有 gap 则质量为 incomplete；正向观察不能证明“整局没有发生”。

旁路 `identity_observation` 固定产生 `identity_candidate`、`pending_association`，不会直接修改当前 Core 身份或关联 session。它只能提供候选，不应赋予账号/房间权限。

`capture_closed` 是运输封口，源码明确不是 game end，不调用 FinishInput 合成结果。真实 `game_ended` 来自游戏 STATE COMPLETE；仍应验证它是否只代表本人视角结束，以及是否得到所有八人的最终名次。本人提前出局、客户端关掉或停止采集时，不能合成剩余七人的最终顺序。可继续接收仍有证据的观测，或停留“等待完整结果”。

Core `Models.cs` 已有 PlayerSnapshot 的 PlayerId/Name/Account/Health/Armor/Placement；`CollectorEngine.HistoryPlayers` 保留持久英雄状态，避免战斗 copy/controller 复用污染。自动判定应使用服务器 Parser 对这些字段的结构化事实，不修改旧 collector 以在客户端计算动物分。

## 防止污染正式数据

独立测试存储最直接；若测试房留在主引擎，建议增加集中谓词 `isRealMatchRoom` 并用于所有正式数据消费者：

- `server.mjs:389` 的 `accountHistory()` 合并 `account_match_history` 与 `engine.rooms`。此处过滤测试房可同时保护个人统计、动物统计、裁判真实参赛局数要求及启动/注册成就重扫。
- `server.mjs:1312` 的 action 持久化回调直接对 `confirm_settlement/settle_match/finish_match/add_overtime` 调用 `accounts.grantGameplayAchievements`，也必须单独跳过测试房。
- `dissolve_room` 会把房间归档至 `account_match_history`，测试标记必须随归档保留，或测试归档独立存放。
- `accountStats` 的 `accountMatches()` **没有**检查 `room.demo`；因此仅设置 `demo:true` 不足以隔离个人统计。
- `accountPlayerRounds` 与 `animalStats` 已跳过 `room.demo`，`gameplayAchievementEvents` 跳过 `demo/tutorial`，但尚不认识新的 live-test 标记；应统一语义，避免只补一个入口漏掉其他路径。
- 测试房自己的 standings、skill trace、room totals 可正常展示以验证引擎；这些属于测试内数据，不能进正式个人分数、战绩、成就、邀请奖励或裁判资格。
- 正式房间列表/历史大厅默认排除测试房，保留单独测试入口。切勿把测试设为普通完赛房再靠 UI 隐藏来隔离统计。

## 网页最小显示和控制

`dist/js/tournament.js` 已集中处理真实房间入口、SSE、席位和领域动作，可复用这些路径，不需要复制整个演示渲染器。

- 入口：`identityMarkup`、`lobbyListMarkup` 旁增加“真实游戏测试”卡片。已登录真人显示“一键加入测试席”；未登录保留含测试 room 的 returnTo，完成原登录后回到入口。不显示需要用户先提供账号才能创建房间。
- 明确状态：房间头部持续显示“真实游戏测试 · 结果仅供本次测试”；展示本人席、七个托管动物与已识别对手名。
- 连接状态：采集器未配对/已配对、本场是否关联、当前游戏回合与招募/战斗、最后观察时间、是否缺失数据。可以链接既有 `/collector-pairing.html`，由原批准流程选择此房间。
- 自动记录：席位卡标记“待识别/已识别”“存活/已确认出局”，展示实际名次和淘汰回合。自动操作列出简短原因及时间，例如“R10 已确认淘汰 → 第 7 名”；不要把未观测显示为未触发。
- 本人操作：保留本人动物选择、本人实际技能表单与真实待知晓任务；托管七席的声明和纯积分确认由服务器完成。测试主人可“暂停自动同步/继续”“重新测试”，这些权限按 owner account 验证，不能获得任意 judge action。
- 完赛：展示测试积分明细与未自动覆盖项；资料不足时显示具体等待原因。不得用假数据凑满八名或静默人工确认。
- 页面复用点：`enterRoom`、`rejoinPlayerMembership`、`connectRoomEvents`、`acceptRoom`；`playerName` 与席位卡显示需要识别测试观测标签；大厅 `roomListMarkup` 隔离测试条目。现 DemoObserver 的换视角、翻步骤功能不应成为此房间控制入口。

## 最小验收边界

本任务只产出发现记录，未执行应用变更。根实现可优先验证以下闭环：

1. 未提供本人账号即可持久准备测试房和可点击入口；重启后仍是同房同席。
2. 本人未登录不能被视为采集授权人；实际登录后能正常 player session 入座并按原流程配对。
3. 一份本场可信结构化事实能适配七名对手标签，推进游戏回合显示，并自动登记可证明的出局/淘汰回合。
4. 托管席无需真实账号、客户端或炉石操作；动物声明、计分仍走原规则，不直接硬编码最终分。
5. 重放同事实不重复出局/计分，旧游戏事实不改变新测试，缺名次/同回合顺序不捏造。
6. 测试结算、重启重扫及解散归档后，正式统计/成就/裁判资格均无变化。
