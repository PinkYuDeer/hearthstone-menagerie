# 他人对战记录未入库调查（2026-11-01）

用户反馈：单人实测只保存了本人的对战记录，其他七人的没有保存。

## 结论

- 内存读取正常。最新单人局（capture `56fba49f…`，对局 `1a672e5a…`）身份桥 85 次 `diagnostic=ok`，9 条 `public_combat_memory` 含八人每回合的对位、伤害与受伤方。
- 断点在服务端：
  - `public_combat_history` 只接受 `hsmod_presence_bridge` 来源，其唯一来源 GameBridge/HsMod 插件已在 `8fa3104` 移除。所以该事件一直为 0 条。
  - 现行 HearthMirror 桥输出 `public_combat_memory`，标为 `list_ordinal_unverified` 与 `autoAdjudication=false`。`services/ingest/extractors.mjs` 虽把它列入 COMBAT_KINDS，但它的载荷是 `entries`，没有 `localPlayerId`/`opponentPlayerId`，所以不产生任何 claim。
- 10-29 记录中“伴侣内存桥已读取 public_combat_history”的说法有误。

## 外部参照

- HSAI（`HsAiAssistant.dll`，HDT 插件，反编译只读）读取同一结构：`PlayerLeaderboardManager.s_instance.m_combatHistory` 的 `ownerId/opponentId/damage/damageTarget/ownerIsFirst/opponentIsFirst`。它另外读取 `m_recentCombatsPanel.m_recentCombatEntries`（`m_splatAmount`）。列表按顺序展示，不映射回合。
- AutoTavern（MCG-NJU）是 Rust 模拟器，不读取真实客户端，没有可借鉴的采集代码。其排行榜模型只记录已完成的战斗。

## 序号与回合核对（生产库只读）

- 7 个单局 capture：所有存在的条目 `listOrdinal+1` 都小于观测回合，均在招募阶段观测，无覆盖改写。本人条目与 Power 日志 `combat_result` 的对手全部一致：8/8、7/7、9/9、9/9、11/11、11/11、8/8，缺失的只是终局后未再观测的回合。伤害在未封顶的回合一致。
- A 对 B 在同一序号几乎都有 B 对 A 的镜像。不成镜像的都是对手已出局，即幽灵战，死者列表不再增长。
- 内存 `damage` 是未封顶值。日志显示 `damageCap=15`、实际 15，内存为 34/36。所以伤害不能直接使用，需按上限截断或改用生命变化。
- 日志 `hero_attack_not_observed` 的回合，内存仍有伤害与受伤方，可以补全。

## 修复（2026-11-02）

- 更正：内存伤害就是实际伤害，不需要截断。540 条可比的生命与护甲变化全部一致，其中 66 条≥15、272 条在 6–14。此前“36 对 15”是脚本把多局 capture 的战果配错了对局。
- `services/ingest/extractors.mjs` 的 `memoryCombatRows`：第 k 条映射为第 k+1 回合，只取读取前已结束的回合。每条生成 `battle.public`，含 opponentPlayerId、damageTaken、damageDealt。同一次读取中重复或互相矛盾的条目丢弃；无镜像的条目生成 `battle.ghost`。claim 去重键加入 gameRound。
- 页面投影与可见性增加 damageDealt。`roster-record.js` 在只有一方行时，用对方的 damageDealt 补全幽灵战与尸体行的胜负。
- `SOURCE_REDUCER_VERSION` 升为 source-v2-12，现有 capture 在重启后按新规则重算。
- 离线回放（只读生产库，真实组件）：同一局三个伴侣（本人分别为 7、1 及另一座位）各自得到相同的八人记录。56fba49f 截至本人局结束，每人 9–10 回合；幽灵战与尸体行都正确。
- 遗留：本人出局后转观战，伴侣按新局计，原局 capture 的摘要只剩观战部分。该行为原先就存在，未改动。
- 验证：smoke 39/39 文件、489/489；ingest 1298/1298，零跳过（`zoo-work/logs/others-combat-memory-20261101/ingest.log`）。暂存树单独运行相关 5 个文件 45/45。暂存树无 .git，无法单独跑 smoke。
- 内测已重启，公网 `/` 返回 303、`/ingest/v2/health` 返回 200。第一次运行脚本后又误触发一次重启，两次都恢复正常。已结束的房间不会补发事实；新对局生效后需用户实测。
