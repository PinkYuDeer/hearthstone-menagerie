> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 八人真实语义日志样例留存 checklist

验收日期：2026-10-23。此次归档保存的是服务器已经收到的客户端语义 facts，不是 Power/Zone 原始日志。归档不会修改正式数据库，也不向正式房间重放。

## Checklist

- [x] 核对本次不同 owner 的实际输入：七路、5,898 facts；八人名单和八个账户不作为八路输入证明。
- [x] 保存七路真实匿名样例，独立于旧 raw catalog；记录 expectedOwners=8、eventOwners=7、startOwners=7。
- [x] 以可靠的本人淘汰及最终名次或本人的 `game_ended` 判定 owner 终结，不要求八个 `game_ended`。
- [x] 本次两路本人终结已证明；另外五路仅能标记已接收语义中未观察到本人终结，不能推断玩家原始日志没有收尾。
- [x] 无可靠最终名次的本人淘汰信号单独标记 `observed_elimination_unconfirmed`；他人成绩不能收尾本 owner。
- [x] 明确缺第八路、有四个 session interruption、未证明共享游戏 UUID、没有服务器 raw。
- [x] 分别保存当前 reducer 的完整重放结果和终结证据来源；保留一条末尾观战导致整批拒绝的实际行为。
- [x] 只读 SELECT 必需 journal、房间和会话匿名依赖，不复制数据库、登录 token 或账户配置。
- [x] 统一匿名化显示名、owner/account/player/session/capture/run/fact/source 等标识，保留对应关系；输出限定在私有样例根目录并拒绝符号链接。
- [x] 手动归档按内容 hash 创建不可变目录，原子发布；重复导出不重复保存，逐文件字节数及 SHA256 可核验。
- [x] `--watch` 每 15 秒读取；每个 room/round 仅保留当前和上一版工具自有快照，手动归档与外来目录保留。
- [x] 滚动指针原子更新；完整覆盖可标记 `frozen:true`。仅删除目录名、所属工具、scope 和内容 hash 均匹配的旧快照。
- [x] 同进程 watch 缓存数据库/输出目录/room/round 输入摘要；journal、房间或会话依赖未变时直接跳过 reducer 与文件重写。
- [x] 14/14 专项测试通过，涵盖七路识别、本人终结语义、末尾观战、匿名化、只读、不变去重、篡改拒绝、两版保留及缓存依赖；脚本语法检查通过。
- [x] 真实样例 `--verify` 通过，facts=5,898；重复执行手动归档返回 `created:false`。
- [x] 对真实导出内部扫描：8 个姓名值、2 个可匹配姓名主体、11,845 个原始标识及 8 个账号数值均零残留。
- [x] 主 Agent 独立复跑 14/14 专项测试、语法检查及真实样例 `--verify`，确认七路、5,898 facts；未要求八路 `game_ended`。
- [x] 实际长期监听器已于 2026-10-23 00:25（UTC+8）隐藏启动，PID 40500；确认命令匹配、进程存活、首轮快照为七路/5,898 facts，stderr 为空。未启动游戏或伴侣，也未重启现有服务。

## 已保存样例

私有根目录为 `tools/battle-collector/samples/collected-games/`，目录内 `.gitignore` 只允许自身入库。样例目录：

`room-995916c787d4880008ee-round-1-887f1df7afd650709439`

`manifest.json` 的内容 SHA256 为 `887f1df7afd650709439f887248d490b506e867c6277141ee3f71a33ae7937fb`，内含七个逐源文件的 hash 和重放摘要。本次 `terminalOwners=2`、`gameEndedOwners=2`、`ownFinalOutcomeOwners=2`、`unconfirmedOwnerTerminals=5`、`complete=false`。

同级 `room-995916c787d4880008ee-round-1-7972399619db131ab9fd` 是本任务早期生成的旧中间样例，未包含修正后的观战前缀终结判定，不能用于当前验收。删除操作遭自动审批以 `blocked by policy` 拒绝，因此保留该目录；正式验收与命令仅引用上述 `887f1df7afd650709439` 最终样例。

七路完整 journal 中，六路 reducer 身份状态为 `verified`；915-fact 路的第 914 条为本局结束、第 915 条为进入观战，当前 reducer 整批重放会返回 `spectating_session_rejected`。归档保留该拒绝结果，同时使用观战前 914 条已验证前缀证明本人的第 5 名终结；另一可靠终结为第 8 名。四路 `session_interrupted` 在 reducer 中会形成 coverage-gap issue，这与输入原始 `coverage_gap` 事件数为零并不矛盾。

五路未确认的结论限定于已接收的语义证据。归档保存所有已收到 facts，但不能证明 raw 日志完整性，也没有补造第八路、共享 UUID 或终结事件。

## 命令

在正式内测工作区根目录执行本次手动归档（相同内容会去重）：

```powershell
node tools/formal-beta/archive-collected-games.mjs --room ed0f461e-b882-454a-bde3-7109c7b8de02 --round 1
```

独立离线核验已保存样例（总是重新计算 hash 并完整重放）：

```powershell
node tools/formal-beta/archive-collected-games.mjs --verify tools/battle-collector/samples/collected-games/room-995916c787d4880008ee-round-1-887f1df7afd650709439
```

专项验收：

```powershell
node --check tools/formal-beta/archive-collected-games.mjs
node --test tests/formal-game-sample-archive.test.mjs
```

主 Agent 已启动以下长期监听，自动观察源库中所有已持久化 room/round，不只本次房间。运行状态及专用日志路径记录在 `outputs/formal-beta/semantic-archive-process.json`；本机进程运行期间有效，未配置开机自启，重启后需再次启动，启动前应检查避免重复进程：

```powershell
node tools/formal-beta/archive-collected-games.mjs --watch
```

滚动结果位于私有根目录的 `.watch/<匿名room>-round-<轮次>/`；`latest.json` 指向当前和上一版。手动命令生成的固定样例不参与滚动清理。新输入将触发新快照；没有变化时保持安静。停止后再启动会重新核验已有快照一次，然后恢复摘要缓存。
