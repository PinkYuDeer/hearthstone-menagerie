# HsAiAssistant 内存采集能力调查（2026-10-23）

## 结论和证据范围

除原生战团种族摘要外，插件确实直接读取了玩家头像对应的生命、护甲、伤害、攻击、本数、三连数、榜位，以及公开战斗历史。这对自动裁判比继续扩大完整日志上传更有价值。

这里“确实读取”指已在本机安装的 DLL 中核对调用和字段，**不是已经从当前运行游戏成功取得数据**。此前只读桥接检查收到 OpenProcess win32=5；本轮没有提升权限、执行该插件或重试读取。八人覆盖率、刷新时机、国服与私人房间差异仍需现场验证。

研究对象为用户提供的 HsAiAssistant.dll，SHA256 为 `7A6CACFB18367CB8EDD1CDFD86173EFF73F17C46A63FFC6AE9F13D12A58A8C33`。本轮仅静态检查，不复制插件实现进入产品。研究导出位于被忽略的 `outputs/previous-board-2026-10-23/`，未引入 HDT、BepInEx 或任何游戏内插件依赖。

## 一、插件已经直接读取的内容

入口为混淆类 `aa.ao()`，原日志方法名 GetBattlegroundsInfo。`ab` 通过 ScryDotNet 连接 Hearthstone 进程，定位 Mono 中的 `PlayerLeaderboardManager.s_instance`。先枚举 `m_playerTiles`，兼容分支枚举 `m_teams → m_playerLeaderboardCards`。双打分支存在只说明作者考虑了这种布局，不能证明当前版本所有玩家均可读。

### 玩家身份与英雄

- 英雄实体 tag 30（PLAYER_ID）：用于关联榜单、战斗记录和摘要。
- 英雄卡牌 ID：`m_entity.m_cardIdInternal`。
- 玩家显示名：`m_overlay.m_heroActor.m_playerNameText.m_Text`。这是 UI 显示文本，**不能证明有完整 BattleTag，也不能解决好友缺少 # 后缀的问题**。

应使用对局 UUID + PlayerID 作为局内关联键，账号 hi/lo 用于跨来源身份印证。英雄 ID 和显示名不能作为唯一玩家键；榜单顺序变化也不能改变身份映射。

### 全员公开状态的候选来源

针对每个能成功枚举到的玩家，读取：

- `m_realTimeHealth`、`m_realTimeDamage`、`m_realTimeArmor`：生命基值、已受伤害与护甲字段。
- `m_realTimeAttack`：该英雄实体攻击字段，不能误作战团战力、随从总攻击或最终对人伤害。
- `m_realTimePlayerTechLevel`：酒馆等级。
- `m_recentCombatsPanel.m_triplesCount`：累计三连次数。
- `m_realTimePlayerLeaderboardPlace`：客户端当前榜位，不能在未结算时当最终名次。

当前客户端 `Entity.GetRealTimeRemainingHP()` 使用 `health + armor - damage`。因此不能把 health 字段直接命名为当前剩余血量，也不能把 damage 当成上一场战斗伤害。数据协议应保留原始字段与规范化后的生命／护甲语义；血量变化也不能单独证明恶魔扣血、血铸币或治疗的原因。

本数与三连计数很适合做基础同步；但轮询只能观测计数变化，不能凭快照确定每次操作的精确时刻。缺字段必须返回未知，不能照搬插件中的 0／1 默认值触发误判。

### 原生种族摘要

读取 `m_overlay.m_raceCounts`，兼容直连 `m_raceCounts`；是原生玩家摘要数据，非具体随从统计。混编的无数量显示分支、隐藏控件旧值、种族数不等于随从总数等限制，见 native-warband-summary-2026-10-23.md。

插件自己的 `minionCount` 是种族数量求和后封顶 7，**不是独立读取的原生随从总数，不采用**。摘要没有独立回合号，不能未经验证标成“上一回合阵容”。

### 公开战斗历史

插件读取 `PlayerLeaderboardManager.m_combatHistory` 中每名玩家的记录：

- `ownerId`、`opponentId`：交战双方玩家 ID。
- `damage`、`damageTarget`：客户端公开历史中的伤害及受伤目标。
- `ownerIsFirst`、`opponentIsFirst`：记录中的出战顺序标记；应按模式验证，不能直接解释成每次随从先手。

还读取近期面板 `m_recentCombatEntries` 中双方 ID 和 `m_splatAmount` 作为补充。它们是客户端已接收和应用的历史，不是全量战斗逐击事件，也不保证在战斗结束瞬间更新。

当前游戏源码进一步证实：GameRoundHistory → UpdateRoundHistory → m_incomingHistory → m_combatHistory。转换时 `damage` 优先取本方 PlayerDamageTaken，否则取对手；`damageTarget` 依据受伤一方设置，双方均无伤害使用 NO_DAMAGE_TARGET。不能直接把一个 UI 字段照搬成所有特殊机制下的权威胜负；应与回合阶段和本地结算交叉核对。

同一客户端结构还有插件未读取的候选字段：`winStreak`、`loseStreak`、`isDefeated`、双方队友 ID、`friendlyIsDizzy/enemyIsDizzy` 和 `ownerIsOddManOut/opponentIsOddManOut`。

注意语义：连胜／连败由**游戏客户端**根据历史累计；`isDefeated` 是“任一交战方死亡”的或运算，不能直接归到 owner 身上。Dizzy、OddManOut 等模式标记需核对实际机制再命名。这些字段是追加研究线索，尚未验证可读。

### 本机交互和时间

- `TurnTimer.s_instance.m_countdownEndTimestamp / m_countdownTimeoutSec`：倒计时相关值，可帮助悬浮窗展示。插件另外填入的 CurrentTimestamp 来自本机时钟，阶段判断也含计算，不能称为服务器精确回合时钟。
- `GetBattlegroundsLeaderboardHoveredEntityId()`：鼠标悬停玩家头像的实体 ID，适合切换轻量悬浮窗详情，无需持续上传。
- `GetIsBlurActive()`：本地界面模糊状态，可用于减少悬浮窗干扰。

## 二、HearthMirror 上游额外提供的候选能力

以下核对了本地 HearthMirror.dll 的实现，**不等于 HsAiAssistant 已调用，更不等于动物园已接入**。

1. **房间身份**：GetBattlegroundsLobbyInfo 读取对局 UUID、玩家 m_name、账号 EntityId 的 high/low 和英雄 ID。用于隔离会话和补全名单更合适；原始姓名是否含 #数字、选英雄阶段是否全八人齐全仍待实测，不能用 UI 名称代替证明。
2. **当前发现／选择界面**：GetCardChoices 读取非隐藏、激活的选项卡牌 ID、显示状态和商店选择标记。GetSpecialShopChoices 另读取特殊商店选择区域。它们可用于“本机玩家正在选择什么”，不能直接等同于普通酒馆每回合全部商品或已经选择的结果。
3. **当前可见场面**：GetOpponentBoardState / GetBoardState 从当前界面 PlayZone 读取卡牌、实体 ID、位置和悬停状态。范围是当前可见区域，不能据此承诺其他七人的实时完整场面或手牌。
4. **双打队友视图**：GetBattlegroundsTeammateBoardState 读取队友查看器中的英雄、随从、奥秘、手牌实体与 tags/attachments，以及可见选英雄选项和 ViewingTeammate。仅限客户端实际提供给队友视图的内容，可能为空、未揭示或缓存，不能外推为所有敌方信息。
5. **本局卡池配置**：GetBattlegroundsMinionPool 返回卡牌 DBFID、星级、类型、种族、禁用状态、本局可用种族以及部分服务端卡牌参数。适合规则兼容与展示；**不是共享卡池剩余张数，也不是未来商店预测**。
6. **本机评分和赛后变化**：GetBattlegroundRatingInfo 提供本机单人／双打评分；GetBaconRatingChangeData 提供赛后新评分及变化。不是全部对手的隐藏 MMR。

## 三、插件功能里不能混作“内存原始事实”的部分

- 对手天梯排名、分数：读取外部排行榜缓存，按名字等字段匹配；不能当成直接取得的对手账号身份或精确隐藏 MMR。
- 胜率、预估伤害：来自 BobsBuddy 等模拟；可以辅助玩家，不能作为技能自动判定的事实。
- 当前回合／战斗阶段：插件部分代码使用 HDT 的 TURN、英雄状态等推算；采集时必须注明来源。
- 血宝石、酒馆法术增益、饰品、任务奖励等：大量取自 HDT `Core.Game` 的实体、计数器和日志模型，不能因为插件能显示就宣称全部直接读内存。
- 黑暗之赐：该插件检查 PowerLog、按钮实体和选择事件，不是新发现的全员内存接口。
- 恶魔扣血、治疗、额外对人伤害等：生命差分、累计和模拟不能独立证明原因。
- 历史对手随从：缓存此前观察到的阵容不等于读取当前全员阵容。

本次**没有找到能证明全员实时金币、刷新次数、铸币数量、黑暗之赐次数、全部商店、全部手牌均可直接读取的实现**；也没有证明完整八人 BattleTag、独立随从总数、原生摘要的准确所属回合。需要这些能力时，应优先由各玩家伴侣上报本机可验证事件，服务端按来源和对局合并。

## 四、动物园建议接入顺序

优先验证全员原生摘要、本数、三连数、生命／护甲与公开历史。其中公开历史最有希望减少“需要第九人”的胜负确认，但特殊胜负、死亡与回合边界必须有实测样本后才能自动结算。其次接入对局 UUID／账号映射，悬停与倒计时仅供本机悬浮窗。发现、队友面板、卡池配置留作按动物规则启用的扩展能力。

技术方案沿用已有外部隔离读取桥接，作为 Windows 日志采集的可选补充。按能力声明、游戏版本和字段可用性选择来源；Mac 独立实现，不承诺同一个读取后端通用。无需玩家安装 HDT 或该插件。

- 初始建议仅局内约 1 Hz 采样小规模公开快照，阶段转换附近可短暂调整；这是工程起点，尚无性能实测数据。
- 对局前后读取 UUID 校验一致；切局清空缓存。记录来源、采样时间、字段可用性、观测序号和 PlayerID。内存失败不得填零、重复弹通知或阻塞日志采集。
- 只上传变化字段和历史增量，按能力订阅事件；不上传内存转储、完整对象、全部日志或每秒重复快照。小事件按短窗口合批，真实字节数应连同协议与传输开销测量，不能先许诺流量指标。
- 只读桥接进程设置超时、熔断和恢复退避。当前读取被拒绝的问题需单独解决，不能在失败时悄悄升级为其他数据来源。
- 规则引擎区分直接事实、客户端计算、应用推导和模拟。只有证据充足的能力自动判定，其余标记待局后共同确认。

现场验收至少覆盖：普通单人／私人房间／双打；选英雄至开战名单补齐；好友 BattleTag；混编与单族摘要；本数三连变化；战斗历史与真实结算；重连与切局；进程读取失败；CPU、内存、上报字节数。此后才决定网页新增哪些可用字段。

## 证据索引

以下行号对应本轮研究导出，不是产品源文件：

- `outputs/previous-board-2026-10-23/hsai-source/aa.cs`：1242 玩家映射；1271 主入口；1331–1346 玩家状态；1349–1368 推算总数；1370–1426 战斗历史；1481 玩家枚举；1530 倒计时；1558 原生种族 Map；3132 模糊状态。
- 同目录 `ab.cs`：进程连接和 Mono 定位。
- 同目录 `HsAiAssistant.Controls/BattlegroundsLeaderboardControl.cs`：845 悬停；2113 起外部榜单；2220 起倒计时使用；2453 附近模拟；`BattlegroundsDarkGiftControl.cs` 为日志来源。
- `outputs/previous-board-2026-10-23/mirror-source/HearthMirror.Reflection.decompiled.cs`：1372 房间；2761 本机评分；2922 赛后评分；3016 特殊商店选择；3069 选项；3122/3137 场面；3543 悬停；3570 队友；3653 卡池配置。
- `work/game-opponent-rating/current-source/PlayerLeaderboardManager.cs`：965 历史更新；992 应用历史；1034 按玩家拆分；1050 转换语义。
- 同目录 `PlayerLeaderboardRecentCombatsPanel.cs`：RecentCombatInfo 字段；`Entity.cs:2612` 剩余 HP 计算。

仅新增研究文档；未修改服务器、伴侣、网页、教程、演示或测试资产。
