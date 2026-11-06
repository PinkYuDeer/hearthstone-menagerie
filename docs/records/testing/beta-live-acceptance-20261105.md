# beta 服务与实局验收（2026-11-05）

依据：[收尾计划](../archive/2026-11/beta-cleanup-followup-20261105.md) 2.1–2.2。各项独立记录，未完成的实局、视角和上传不计为通过。

## 2.1 部署副本

- 服务与页面读取 `run/server/current.json`；2.1 验收版本为 `3a47c6dbd0ca`，2.2 修复后当前 `2c5fa8fc2927`、上一份 `3a47c6dbd0ca`。代码、非本地配置、依赖与运行所需两份 CardMetadata 均由已提交版本生成，逐文件清单校验，最多保留三份。
- `ZOO_RUNTIME_ROOT` 显式指向内测根目录；两库、config/local、logs、run/companion、run/pages 不进入不可变部署。恢复任务只更新启动 Action，保留触发器、主体和设置，原 XML 在 layout-cutover evidence。
- 无活动对局时部署：`2c94548d0b19` 与 `3a47c6dbd0ca` 均通过本机/公网 22 项探测；回滚至前者后 22 项通过，切回后 22 项通过。
- 修改工作区 CSS 而不部署，本机与公网响应仍逐字节等于部署 CSS；两项通过，原文件已恢复。
- 证据：`logs/server-deploy/{initial,candidate,rollback,restored}-probe.json` 与 `source-isolation.json`。部署夹具 13 项通过。
- 最初候选因旧 CardMetadata 路径、随后因隔离预检不接受临时 ingest 端口 0 而失败，均未停止原服务，修复后重新验收；失败未计为通过。
- 每次正式重启重放现有 ingest journal，约四分钟后恢复；保留原始历史，没有清库或跳过重放。运维与治理事实已同步为源码部署后生效。

## 2.2 真实服务与受控场景验收

- 完整伴侣包输出至 `build/acceptance-companion/package/`；版本 0.1.36，245 个签名文件的长度、SHA256 与 RSA 清单验证通过；Authenticode 为 unsigned，未宣称具有证书签名。
- 独立安装在 `build/acceptance-companion/installed/`，配置指向 `build/live-acceptance/agent-data/`。生产更新源 1,257 文件前后哈希一致，未发布。
- 自动审批拒绝启动 Agent，仅返回 blocked by policy；用户运行准备脚本启动 PID 33784。通过实际 IPC 完成网页登录、隐私同意和采集授权，向本次测试房间上传成功，服务器 ACK 1,841；完成后通过 IPC shutdown 关闭该隔离实例。
- 输入为保留原件的单人友谊战 Power.log；仅压缩重放墙钟时间，未改游戏语义。最初的双人日志被采集器忽略、ACK 为 0，不计为上传通过。完整状态与构建日志位于 logs/live-acceptance/，私人会话文件受忽略。
- 用户明确允许“受控测试数据完成流程验收”。缺失的八人事实由裁判经正常公网 API 补录，并在说明中标记受控测试；本验收不声称新进行了一场完整炉石实战。
- 房间 b78b19e8-484e-435b-806e-0b22018371af：第一局实际完成结算并归档；鹦鹉复制熊、乌龟与上帝共生锦鲤已经走通。第二局覆盖其余指定动物，继续执行结算与视角检查。
- 第二局首次尝试仍收到上一局重放来源；关闭隔离 Agent 后通过正常 restart_beta_game 清理当前尝试，原始来源和尝试记录保留，未把混入结果计为通过。
- 补录狐狸事实后 prepare_settlement 返回 409：没有采集快照时缺少 maximum_six_minions 开场登记。已以隔离夹具复现失败，再补建经过正常摘要校验的裁判登记，8 项检查通过；修复提交 2c5fa8fc2927。为无对局部署，先用 finish_match 保留第一局已确认结果，第二局现场另存 private-round2-before-fix.json。
- 修复后正常恢复测试；为避免旧游戏来源再次混入，经 restart_beta_game 建立新尝试。单独配对的受控采集客户端使用 `controlled-layout-game-*` 与 `user-authorized-controlled-layout-test` 来源，仅提供正常 API 不能补录的游戏时钟与八人公开名单，随后由裁判补录具体事实；它不计作真实伴侣上传。真实伴侣上传仍以此前 ACK 1,841 为准。
- 狮子第10回合声明、第11回合榜生效，臭鼬将其反回，受上帝共生熊免疫；小猫两次通知均由真实选手和人机正常回执、裁判完成，狐狸三次真实对位由裁判补录，当前摘要的具体事实均确认。第3轮7随从使本人罚分 −3，修复后的正常 prepare_settlement 成功。
- 河豚第14轮受控击杀与完整榜经正常动作登记，爆炸反序后形成八人名次；锦鲤服务器骰子 [2,4]，与鸳鸯的6分合计11分平分，双方均5.5；上帝共生熊绑定狮子并共享9分。
- 独立浏览器会话检查选手、裁判与 tester 观战；裁判账号同时持有上帝席位，检查其共生面板作为第四逻辑视角，不宣称另有第四个认证账号。裁判可核对全员，选手仅获本人私密铸币，观战无私密铸币及可用裁判控件；12项角色、隐私与结算断言通过。截图与可访问树在 logs/live-acceptance/，已目视核对。
- 正常确认第二局后按上局已结算结果提前完赛：房间 finished、归档2局，第一局归档与修复部署前的完整归档深比较一致。match-verification.json、view-checks.json 与 actions.jsonl 保留验收结果、当前摘要及失败请求；没有把失败请求、旧尝试或只打开页面算作流程通过。
- 2.2 修复部署本机/公网22项探测通过（manual-opening-fix-probe.json）；测试浏览器和隔离 Agent 均已退出，未发布伴侣更新。

## 2.3 旧回退分支

- 确认 `codex/formal-room-companion-beta` 本地及远端均为 `3503ae84`，已被 beta 包含且无关联 worktree；2.2 完成后删除本地及远端，push 返回删除成功。
