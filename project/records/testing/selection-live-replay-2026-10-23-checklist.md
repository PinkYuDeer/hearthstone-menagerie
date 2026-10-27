# 三类选择未展示：真实日志链路验收（2026-10-23）

## 要求与验收

- [x] 读取项目 AGENTS 与 room-view-parity；保留本人/裁判、当前会话、capture、网站局号与 UUID 边界。
- [x] 只读本机真实 Power.log 与正式 SQLite；审计结果仅含计数、公开卡 ID 与时间，不复制原日志或账户信息。
- [x] 英雄四选一：真实日志明确公开四个候选，当前 Core 回放正确归类 round0/hero_selection。
- [x] 饰品选择：真实日志明确公开四个候选，当前 Core 回放正确归类 round6/recruit/trinket。
- [x] 黑暗之赐：真实日志明确公开三个候选，当前 Core 回放正确归类 round6/recruit/dark_gift_discover；普通金卡发现仍保持 discover。
- [x] 核对持久化事实：最新已上传来源只有黑暗之赐选择，没有英雄/饰品选择，不能把后两类归因为网页隐藏。
- [x] 在各真实快照的观测时刻截断后续 journal，当前服务端投影可向认证裁判显示已有黑暗之赐候选；13 个旧无 UUID 样本与 1 个最新有 UUID 样本均返回 3 候选。
- [x] 修复真实黑暗之赐确认中同实体转金：实体 6715 的 `BG36_332` → `BG36_332_G` 仍被识别为原候选的实际确认；保留最初候选，未匹配的实体仍拒绝。
- [x] 三类实际卡 ID × 有/无 UUID 的正式桥接回归：认证裁判看候选与确认，其他选手看不到；断连、TTL、换 capture 均清理，不产生玩法事实或评分效果。
- [x] 正式网页主进度接入 `matchmakingProgress`；匹配/连接/等待英雄阶段按真实控件显示，候选到达后共用选择控件。
- [x] 四个演示视角复用正式投影与选择控件；选手、裁判教程同步匹配三阶段、实际候选、10/5 秒候选与 5 秒结果、回游戏选择说明。
- [x] 相关 Node 回归 262/262；Core 回归 292/292。
- [ ] 运行服务加载新 capture plan/选择 snapshot 合同，真人重新开局确认三类选择；本轮没有发布客户端、重启服务或修改运行房间，此项须在约定发布窗口验收。
- [ ] 以已登录真人网页检查实际加载的脚本版本、选择 host 与 snapshot；本轮无凭据 GET 被正式鉴权保护，未取 token 或绕过鉴权。

## 分层证据与限制

最新日志目录为 `Hearthstone_2026_10_23_16_14_09`。本地时间 16:15:49.770 公开英雄候选，16:16:24.833 收到确认。当前 Core 审计产生 3 条英雄选择事件（2 快照、1 确认）、2 条饰品事件、2 条黑暗之赐事件，另有 2 条普通 discover。

同次正式 SQLite 来源从 UTC 08:15:50.108 开始，有 UUID、身份 verified；其选择事件计数为英雄 0、饰品 0、黑暗之赐 3。当前源码已经在 capture plan 的 `selectionCategories` 中提供三类；旧版仅 active_dark_gift 订阅的计划会保留黑暗之赐并过滤另外两类。这与已上传事实相符，但未读取运行进程内的认证握手，不能声称已证明具体是哪一个旧进程或旧包。

现有黑暗之赐可被当前源码投影且六组合正式桥接测试通过，因此“裁判完全没有任何预览”还涉及运行服务未加载预览合同或网页版本；不能用当前源码测试成功代替已经上线。对 4175 的无凭据只读 GET：`/tournament.html` 返回 303 到 `/auth`，三个 JS 返回 401，均 `Cache-Control: no-store`，因此这些响应不构成旧 JS/cache 的证据。

## 可复核命令

```powershell
dotnet run --project tools/battle-collector/tests/Zoo.Collector.Tests -- --audit-selection '<Power.log 的本机绝对路径>'
node --test tests/formal-companion.test.mjs tests/formal-hero-selection.test.mjs tests/ui/hero-selection-preview.test.mjs tests/demo-selection-previews.test.mjs tests/formal-demo-adapter.test.mjs tests/ui/demo-guide-ui.test.mjs tests/ui/formal-companion-ui.test.mjs tests/capture-plan.test.mjs
dotnet run --project tools/battle-collector/tests/Zoo.Collector.Tests
```

审计命令只读指定路径，不写原日志，不输出选手名、账户、会话或 token。回归日志为 `outputs/selection-live-replay-2026-10-23-node.log` 与 `outputs/selection-live-replay-2026-10-23-core.log`。没有更改 0.1.18 的版本号与发布文件。
