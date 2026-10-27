# 匹配进度与三类选择修复 checklist

源码验收期间未重启真人测试服务。用户随后明确授权“现在更新”，本次按 `project/docs/testing/release-0.1.19-checklist.md` 切换内测服务器/平台并发布应用内更新；保留房间、账号和已接收事实，不覆盖正在运行的客户端。

- [x] 真实日志确认匹配队列、连接对局、对局启动三个状态；单独 CLIENT_STARTED 也可能来自观战，不用它证明排队。
- [x] 客户端新增独立预局状态读取器：GameNetLogger 优先、Hearthstone 合并日志回退；授权后增量读取，只发送状态/时间/attempt/sequence，不上传原文。
- [x] 客户端处理分行、午夜、日志切换、时间水位、取消、英雄选择交接与退出；服务器负责过期隐藏，客户端保留队列连续性以支持长排队恢复。限制缓冲和单次读取量，不增加不断增长的本地缓存。
- [x] 预局状态通过已认证握手携当前 capture 发送，不伪造游戏 session/UUID，也不影响胜负与技能裁决。
- [x] 服务端校验当前房间/席位/capture/轮次，首位玩家即可推进网页；旧状态、过期与换局不串台。
- [x] 网页依次展示匹配中、正在连接对局、等待英雄选择；候选出现后交给正式选择控件。
- [x] 三类选择逐段核查真实日志、客户端输出、服务器接收和裁判投影，明确源码与运行版本差异；现场缺英雄/饰品上传，已有黑暗之赐可由当前投影显示，运行计划/页面合同仍需部署后验证，不把推断当作已证明的具体旧进程。
- [x] 英雄四选一、饰品、黑暗之赐均以真实公开候选回放和卡 ID 回归，不填造候选；二选一另外有现有解析与传输测试。
- [x] 同步四演示/测试视角，检查选手和裁判教程，共用正式控件、独立模拟资产。
- [x] 主 Agent 联合测试与最终验收：客户端 127/127，网页/服务端 288 通过、3 个 PostgreSQL 环境用例跳过；语法和限定改动 diff 检查通过。独立审查两项 P2 均修复并复核。
- [ ] 在约定发布窗口更新服务和伴侣，让真实裁判网页复验英雄、饰品、黑暗之赐及三阶段进度；本轮尚未发布，不宣称现场已经生效。

## 服务端与网页验收

- [x] 握手可带 `matchmaking: {stage, observedAt, attemptId, sequence}`，外层 `captureId` 只用于与平台数据库选定的当前绑定核对；不需要游戏 session、UUID 或 gameActive。
- [x] stage 为 matching / connecting / waiting_hero_selection / idle；同 attempt 序号递增、阶段不能倒退，idle 终止当前 attempt；新 attempt 需更新观测时间。旧 attempt 保留重放屏障。
- [x] 日志观测 TTL 为 90 秒，容许未来 5 秒时钟偏差；心跳重放不会续期观测。合法 +2 秒偏差首次广播即可展示，过期独立触发房间刷新。
- [x] 同 attempt 不能跨房间、席位、capture、赛事轮次、已经绑定的游戏；离席、名次已登记、局后、完赛、真实英雄候选/首回合出现均结束或让位。
- [x] 状态只在服务器内存中保存；无原文、无 game fact、无技能效果或分数写入。服务重启后自然清空旧显示。
- [x] 四演示仅在真实演示 start_game 之后运行独立时钟：每阶段 1.2 秒，之后用正式英雄卡控件展示；真实账户资产、币、采集完全不参与。
- [x] 独立 headless 浏览器验证 1440×1000、390×844；四视角共 24 个阶段组合文案正确、无横向溢出；英雄卡 4/32/32/4 张，展示窗口结束后 0 张并恢复名次登记进度。

回归：联合运行 formal-companion / native-matchmaking / native-sessions / demo-matchmaking / demo-selection-previews / formal-demo-adapter / formal-platform-integration，共 83 项：80 通过、3 个 PostgreSQL 测试因没有 PLATFORM_TEST_DATABASE_URL 跳过。随后新增真实 HTTP 匹配投影用例及未来时钟偏差断言，两组定向回归分别 21/21、53/53 通过。

可复现隔离网页：`node outputs/matchmaking-progress-qa.mjs`。独立测试 session 为 matchmaking-qa；fixture 从源码复用正式进度与英雄控件，图片为独立占位，不访问真人服务。截图：outputs/matchmaking-desktop.png、outputs/matchmaking-mobile.png、outputs/matchmaking-mobile-restored.png。

补充发现：单独运行既有 tests/platform/formal-native-context.test.mjs 时，首项 final_placements 旧断言失败（other players are still in the game），其余 3 项通过；未混入本次修改。正式部署、真实客户端覆盖、真实服务重启及运行数据库修改均未执行。

## 主 Agent 最终验收

- `outputs/matchmaking-agent-tests.log`：127/127 通过；覆盖无需 game session 的认证握手、立即上报、无原文上传、停止/授权围栏、fallback、午夜、分行、轮转和长队列恢复。
- `outputs/matchmaking-selection-integration.log`：291 项，288 通过、0 失败、3 个独立 PostgreSQL 环境用例跳过；包含真实 HTTP 首人匹配→跨视角投影、compact hero transport、三类选择、四演示和教程回归。
- `outputs/matchmaking-real-selection-audit.log`：主 Agent 再次只读回放正在增长的本机 Power.log（495,192 行）；英雄 3 事件/最多 4 候选、饰品 4 事件/最多 4 候选、黑暗之赐 6 事件/最多 3 候选，普通 discover 保持独立分类。未写原始日志，不输出选手身份。
- `outputs/matchmaking-review.md`：独立复现并关闭两项 P2，修复后长队列及替换日志均可从 matching 继续到 connecting/waiting_hero_selection；没有剩余已确认缺陷。
- 主 Agent 检视窄屏隔离截图，桌面及四视角的共用控件验证由独立 QA 完成，临时浏览器/服务已关闭。
- 发布顺序应为服务器/平台先加载新匹配合同与三类 capture plan，再由应用内更新交付新版伴侣；不把新客户端直接指向仍拒绝该合同的旧服务。不改变正在真人测试的服务与版本。

2026-10-23 发布前补验：真实独立 PostgreSQL 中运行 native-matchmaking / native-sessions，11/11 通过、无跳过（`outputs/release-0.1.19-pg-matchmaking.log`）；临时数据库和角色已清理，4173/4175/4182 原监听进程未变。发布状态以 0.1.19 发布清单为准。
