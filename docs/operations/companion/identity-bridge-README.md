# Windows 身份桥

## 调用与身份

- 独立外部只读适配器，一次读取后退出；不运行 HDT/bg_tool，不调用游戏方法、不注入插件、不联网查询身份或消费网络包队列。
- 使用与游戏匹配的 x64 HearthMirror/Scry；用户允许先随伴侣提供该库再用自有读取器替换，分发许可仍须逐项确认。
- 运行要求 .NET Framework 4.7.2+；参数为 `--library-dir <目录> --process-id <PID>`，`--metadata-only` 跳过本机完整身份、combatCache 与原生种族摘要，只取大厅和评分；`--party` 只输出组队名单（schema 1），`--party-watch --interval-ms 500 --parent-pid <PID>` 常驻且只在名单变化时输出（见 [姓名补全](collector-IDENTITY-BRIDGE.md)）。默认 x64 构建，需 x64 依赖。
- 无游戏返回 not_running 且不加载库；query/read 拒绝、加载或 API 不兼容须明确诊断，不自行改变权限。父进程超时 10 秒，失败继续日志采集。
- 输出单行 UTF-8 JSON：battleTag、account、gameUuid、players、rating、source、observedAt、diagnostic；Hi/Lo 是十进制字符串，未知为 null，真实零分保留。
- 名单通过完整账号键映射实际 playerId，不按昵称、英雄或榜位猜测；名字不剥离 #数字，不归并重名。
- 姓名补全仅查询同一 GameAccountId 与 owner 的 presence 缓存，映射各层账号必须一致；空、冲突或超大集合失败降级。
- rawName/nameSource 保留本地核验来源；diagnostic=ok 不保证八人完整，缺标签时报告 lobby_battle_tags_incomplete。
- 单排与双打评分使用明确字段，不以无模式的 NewRating/RatingChange 猜测模式；单项失败不清空其他成功值，局末缓存未刷新时不得声称新分数。
- UUID 保留已有文本表示，不能因补充成功改变格式触发同局冲突。

## 公开战斗缓存

- combatCache 读取 PlayerLeaderboardManager 的公开历史；最多八玩家、每人 32 条，校验有效槽、集合版本、当前 UUID、非观战状态并重复比较。
- 账号通过实际 Map 键、Hi/Lo 与 playerId 对应；读取或名单冲突只放弃该次补充，诊断不泄露原生异常数据。
- 仅输出 ownerId、opponentId、listOrdinal、可空 damage、damageTarget、isDefeated；序号不是可信回合，当前 UUID 校验不能证明缓存每条来自当前局。
- isDefeated 不确定死亡方，不能据此补本人死亡或淘汰回合；双方受伤分别保留 owner 视角。
- Core 再以 Power 本机账号锚定，输出独立 public_combat_memory，标记 supplementary、observed_current_game、list_ordinal_unverified、autoAdjudication=false。
- 内存缓存不得转为原始 public_combat_history、覆盖日志，也不得据此裁定扣分、击杀、死亡或名次。
- 服务端把第 k 条映射为第 k+1 回合，生成各玩家的公开对位和伤害（见 [ingest-v2](../../architecture/ingest-v2.md)）。实测本人对手与日志、伤害与生命护甲变化全部一致。
- Agent 仅在配置桥路径与依赖目录、实时追平日志且非模拟时调用；源码支持不代表已部署，实际兼容性与开销须实机验证。

## 原生种族摘要

- `warbandSummaries` 独立读取原生榜单 Map，不依赖 combatCache 成功。当前团队实际成员、旧头像列表均按有效长度读取，过滤未初始化项；每个头像以 PLAYER_ID 绑定原始账号 roster。
- 只保留 `playerId` 与 `races[{raceId,count}]`，空 Map 表示未知；不读取 UI 文字、不推导总数。未知种族、损坏字段和两次不一致读取只放弃该次补充。
- Core 经 Power 本机账号锚点及实时非观战检查后，输出独立 `native_warband_summary`；来源回合始终未知，变化去重，身份心跳剥离原始摘要。服务器处理与显示边界见[摘要协议](../../protocol/native-warband-summary.md)。

自写桥许可见 [LICENSE](../../../src/main/companion/Zoo.Collector.IdentityBridge/LICENSE)，不覆盖 HearthMirror、Scry 或 VC++；Newtonsoft.Json 为 MIT。详细边界见 [身份采集约定](../../product/no-bepinex-identity.md)。
