# ingest-v2 架构草案

## 目标与边界

唯一输入是 Core/Agent 从 Power.log 与 LoadingScreen.log 产生的本地事件。服务器不接收旧 Parser、observations 或 compact events。网站仍是赛事规则和领域动作的权威；ingest 只归约来源事实并发布带 revision 的 room_events。

## schema v2

事件共有 `capture_id`、`seq`、`observed_at`、`game_round`、`kind`、`payload`、`source`。状态类按 `(kind,key)` 保留最后值，发生类逐条保留。发生类包括 `session_context`、`role_changed`、`perspective_changed`、`combat_result`、`elimination`、`placement` 和 `game_end`；状态类包括 `player_snapshot`、`game_state`、`companion_state` 与 `health_snapshot`。未知kind进入隔离表，不进入规则投影。

上下文事件明确 `game_type`（普通、好友房、双人、不支持、非酒馆、unknown）、`local_role`（player、spectator、player_eliminated_watching）、`perspective_owner` 和 `watched_player`。双人和非酒馆只上报上下文；无法确认类型时暂停上传。

## 来源分类与状态机

| 条件 | 分类 | 规则 |
|---|---|---|
| 账号、视角与在座选手相同 | player primary | 最高优先级 |
| 观战对象在座 | spectator corroboration | 低于本人来源，公开事实可佐证 |
| 观战对象不在座 | ignored spectator | 保留状态，不进入房间投影 |
| 账号与视角不一致 | isolated review | 隔离并要求复核 |

网页侧为 `unpaired → paired_idle → in_room`，in_room附房间、身份和局次。游戏侧为 `not_running → login → hub → bg_lobby → in_game`，in_game再分 hero_select、shop、combat、game_over、spectating。只有网页侧in_room且游戏侧为普通或好友房酒馆对局时上传；进入房间晚于开局时从本地seq补传。

## 补全与归档

事实key的来源优先级为本人来源、观战该选手来源、其他来源公开观察。相同值重连不生成新事件；不同值生成review并保留双方证据。缺失值可由裁判手工写入并带人工来源。测试局归档使用manifest、分块、offset和ack续传，服务器按capture隔离。

## 服务与存储

`services/ingest/` 提供配对、设备会话、capture握手、批量POST和status。每个capture要求seq连续；gap返回当前ack；同seq不同内容返回409并隔离。SQLite WAL表为frames、checkpoints、room_events、devices、sessions；组提交约50ms，提交后才ack。启动先读checkpoint，再重放尾帧。网站消费游标与领域写入在同一事务。

## 提取器和规则边界

SourceReducer按gameRound分区，只重算dirty round；回合关闭后保留摘要。RoomAggregator负责身份、冲突、覆盖率和revision。动物规则只读回合摘要并声明依赖，仍由`lib/tournament.mjs`和`lib/skills.mjs`定义效果。每批verify模式与全量重算深比较，仅测试启用。

## 流量决策

默认HTTP批量POST、状态增量编码加brotli、SQLite逐帧、单线程。下行采用每2秒合并的完整投影brotli；若与JSON差量差异不足20%，选较简单的完整投影。10房间公网只测实际连接与字节，100/1000房间以本机容量测量和10房间带宽估算。

## API与恢复

网站调用`resolve-capture`发送房间上下文，消费`events?cursor=`并提交游标；ingest返回网页身份和游戏状态。恢复时先校验schema和最后checkpoint，再按seq重放，遇到校验失败停在最后有效帧并发告警。设备令牌只在握手校验，capture内缓存会话身份。

## 旧模块迁移

| 旧位置 | 新位置 |
|---|---|
| Parser.Worker、raw frame上传 | ingest SourceReducer输入 |
| observations、compact events | schema v2 events |
| formal-companion采集状态 | ingest companion_state + 网站摘要 |
| platform桥 | ingest gateway与网站resolve |
| 旧测试房 | C0模拟房间与匿名fixture |

本文件是C1实现草案，C0.6旧规则参考与C1独立审查完成后才可勾选C1。
