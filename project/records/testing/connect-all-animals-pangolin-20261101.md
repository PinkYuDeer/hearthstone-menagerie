# 全28动物：固定私密快照与穿山甲验收

日期：2026-11-01。分支：`codex/formal-room-companion-beta`。本记录只证明第二阶段；28/28目标和唯一进度仍在主站 `project/records/progress/optimization-progress.md`。

## 已实现范围

- ingest 按 seal 固定保存私密规则快照，公共 `room_events` 仅发送 `{snapshotId,digest}` 与空 evidence。快照本体只从 loopback + 内部 Bearer 的固定 ID 接口读取，旧 ID 不按最新摘要重建。
- SourceReducer 保留事件时身份与来源证明；私密段要求本人 primary、账号、owner、perspective 和 subject 一致。真实 Core 保护事件的唯一最小例外仍须明确唯一的本人记录，不扩大到其他私密段。
- 网站在 mutation queue 外读取固定快照，队列内重查房间、局、尝试、座位身份摘要及 revision；快照、内容寻址分块、领域状态、消费 application 和 cursor 同 SQLite 事务提交。私密快照独立存储，不挂到 room 或 SSE。
- 共享分块存储固定轮次，避免每次复制全部历史；无关 revision/运行状态不触发反馈循环。reducer `source-v2-9` 从现有 journal 重建缺少事件时身份的旧摘要。
- C15 使用前两轮完整 `combat_setup_complete` 的目标侧阵容；完整空场为 0，缺字段、重复实体、不完整阵容和多源冲突不处罚。开战前使用后卖掉不计。原生、复制、共生、熊免疫和臭鼬反射沿现行领域方向执行。
- 反射后的必须上怪只接受裁判明确说明的无法上怪例外；当前完整空场摘要必须匹配。撤销例外按真实阵容恢复判断，不覆盖裁判独立罚分。
- 本人真实 LOST/CONCEDED 或本人完整 game_ended 可证明后续轮不适用，写独立 `not_applicable`，不造第二轮满足记录。第三人终局不证明目标早停。
- 合法迟到证据和声明/目标更正使旧结论转裁判复核、暂停自动处罚；保留/撤销绑定相关证据摘要。无关来源、轮次、通知状态不重开复核。失效声明或目标只能撤销；人工裁决不被重放覆盖。
- 实际证据关闭机械补录，不伪造真实收到、附件或 `completedAt`。旧 knowledge-only 执行标志被撤回，原回执审计保留。五条结算入口均阻止未处理复核。
- 正式页面、教程与四视角演示复用复核及例外控件；裁判可见的安全摘要不向其他选手或旁观者提供。自动登记显示从领域账本生成，不读取私密快照或另算分数。

## 当前入口、分数与故障验证

`tests/ingest/rule-evidence-http.test.mjs` 与 `animal-combat-http.test.mjs` 使用当前 run-v2 网站、ingest、两个真实 SQLite 和八来源配对/capture/frames HTTP。合计15/15，0失败/跳过；全 ingest 中再次执行。

- 八源两轮完整阵容生成12条实际 C15 登记，排除发动者及熊免疫者；仅一人第一轮违规，最终实际分数只扣3分。重复帧和两服务重启不重复；真实 `finish_game` 通过机械执行门控。
- 真正 `notify_skill` 后本人 ack，实际回执与 `completedAt:null` 保持；采集事实不冒充人操作。
- 晚到 owner 更正暂停自动处罚，真实 HTTP 裁判 keep/withdraw 后状态和处罚跨重启、重放稳定。选手与旁观者 API/SSE 无复核载荷，越权动作403。
- 缓存 insert 故障及 deferred COMMIT 故障，使 room、cursor、application、head、snapshot、chunks 一起回滚且无 SSE；解除故障后重试成功。
- 内部 GET503在 mutation 前失败，下一次重读同一固定 ID；同批仅末项生效。慢 GET 期间的真实 HTTP rename/restart 使旧 scope 被拒绝。
- 旧固定 ID、内部权限、私密事件不泄露、同 source/capture 恢复、context remap 和原子 ACK 有专项反例。
- capacity oracle 从接受顺序及 control 读取 opaque seal，不依赖旧 `auto-capture-seq` 字符串；逐事件对拍之外检查 scope、roster、水位、digest、proof、coverage、隐私及污染反例。

## 测试与证据

- C15定向及领域相关回归318/318，0失败/跳过；日志：`zoo-work/evidence/connect-all-animals/stage2/pangolin-final-directed-20261101.log`。
- UI/隐私最终定向29/29，0失败/跳过；更广相关回归此前41/41。正式例外动作、演示适配、复核草稿与非裁判隐藏均有行为断言。
- 最终 `npm run test:ingest`：422/422，0失败/超时/跳过；日志：`zoo-work/logs/optimization/beta/connect-all-animals-stage2-ingest.log`。此前重复重评 digest 失败已修复，本次重新全跑通过。
- 最终 `npm run test:smoke`：37/37文件、477/477测试、0跳过；日志：`zoo-work/logs/optimization/beta/connect-all-animals-stage2-smoke.log`；标准证据 `smoke-2026-11-01T17-15-46-685Z.{json,tap}`。
- `npm run check:source`：45个变化源文件，0 findings；`npm run check:lint`、`git diff --check`通过。
- 扩展 `npm test` 首轮：432/437文件通过，5062/5069测试通过、4失败、3跳过，未计全绿。相关的 C15 重开旧测试误把通知知晓当 `completedAt`，已改为真实回执完整但执行仍待证据，保留全部重开断言并补实际完赛门控，单文件13/13、0跳过通过。presence 的409 revision竞争单独重跑39/39通过。另两项未变失败为 `animal-catalog-http` 读取旧release角色文案，以及 Windows 更新器e2e编译命令缺少已存在的 `UpdateStaging.cs`；不以此宣称全量通过。
- 全量3个跳过分别为 Windows 无创建文件symlink权限、未指定 `ZOO_LEAN_CLIENT_DIRECTORY` 候选包，以及未启用 meng-site 环境；均未计通过。全量证据：`zoo-work/logs/optimization/beta/all-2026-11-01T17-18-33-550Z.{json,tap}`；presence独立重跑见 `connect-all-animals-stage2-presence-retry.log`。
- 合成8源×20轮双侧7怪、101份固定快照，完整重复79,372,062B降为分块及manifest1,969,203B；历史未变化的水位更新新增0轮块，builder p50 1.30ms、p95 3.01ms。此微基准不代表线上容量验收；原始结果：`zoo-work/evidence/connect-all-animals-rule-snapshot/benchmark.json`。
- 真实浏览器在隔离createServer、临时SQLite及当前dist完成两房操作：原生12条自动登记后，迟到更正形成两项rule复核，裁判实际keep/withdraw并保存说明；反射完整空场的例外true使−6→−3，false恢复−6。每次操作前后完整collaboration JSON一致，包含通知ack、完成者及`completedAt`。
- 裁判、目标本人、其他实际选手、真实旁观者的DOM与真实API分别核对；仅裁判有rule复核/例外控件，其他三类无私密review，所有公开响应均无阵容、水位或raw载荷。截图与状态证据：`zoo-work/evidence/connect-all-animals/pangolin-ui/`。演示四视角单测通过与上述真实四视角浏览器证据分别记录，不把隔离demo入口问题当通过。
- 浏览器最终 `result.json` 另记录四demo模式实际渲染及隔离性：player无裁判控件、judge/test可用、auto禁用；暂停fixture未实际提交demo动作，不计demo交互通过。真实两房keep/withdraw与例外true/false已实际提交。7个浏览器和2个隔离服务已关闭；自动审批拒绝删除合成SQLite/临时凭据目录 `zoo-work/tmp/pangolin-browser-9ODfbh`（仅 `blocked by policy`），原地保留且未绕过。证据文件已去token/session字段。

## 启用前的真实旧数据恢复修补

- 主站维护备份入口生成一致快照 `zoo-work/backups/connect-all-animals-stage2/snapshots/20261101T171933885Z-6c3c8508-2ce0-4dff-bf66-84e1f0625874`，主站/内测网站/内测ingest三库均quick_check ok；共7个数据文件422,112,689B。
- 备份副本含36 captures、50,195条真实journal事件。首次隔离恢复发现已采Core选择的合法 `origin:null` 被快照校验误当对象而阻断启动；只读统计2157条选择中1426条origin为空，未输出真实身份或内容。
- 可选 origin/opportunity/source 与实体 metadata/tags/effects 的null或畸形值现保留未知/missing，不制造完整空对象、不抛出整快照错误；固定ID旧内容保持。新增builder/channel跨提交和重启反例。
- 修补后最终ingest425/425、smoke477/477，均0失败/跳过；日志 `connect-all-animals-stage2-ingest-nullable.log`、`connect-all-animals-stage2-smoke-nullable.log`，标准smoke `smoke-2026-11-01T17-34-55-699Z.{json,tap}`。lint/source通过。
- 真实journal恢复需约34–37秒；内测重启工具对ingest监听的有界等待扩为120秒，服务实际就绪即探测，不额外等待。既有Windows启动入口3/3通过。
- 可空字段修补后，真实副本网站303/ingest200，36/36 ACK与来源水位完整恢复、31个非空来源从journal重放，0新隔离。后续实际消费检出完整私密快照17,145,715B超过旧16MiB整包读取上限，该失败未计通过。
- 改用内部固定manifest与按SHA-256寻址的分块传输，网站只读取未缓存块；重组完整证据后仍校验原snapshot digest。该真实快照manifest11,726B、147块、最大块528,447B，不截断历史、不将未知改为完整；旧完整GET固定内容保留。
- 网站读取并发上限8，manifest与分块响应分别有界，重组总量另有上限；读取只留临时内存，事务提交才存chunks。已验证深冻结数据复用完整摘要校验；当前head对象复用仍每次重查数据库，回滚不授予临时缓存权威。
- 新真实八源HTTP场景通过21,231,746B/40块完整快照，后续只下载缺失块；chunk503不改room/cache/cursor，SQL失败全回滚，双服务重启及旧ID内容不变。HTTP两文件16/16、cache11/11通过，0跳过；channel固定ID、旧full格式、损坏chunk/manifest、非loopback与伪造转发授权均有反例。
- 分块最终全ingest432/432、smoke477/477，0失败/超时/跳过，lint/source/diff通过。日志 `connect-all-animals-stage2-ingest-chunks.log`、`connect-all-animals-stage2-smoke-chunks.log`；标准smoke `smoke-2026-11-01T17-46-17-115Z.{json,tap}`。

## 实际启用与只读部署检查

- `b70f2fa`、`9f6558f`、`e8adff6` 已push；真实副本两轮启动恢复分别32.9/31.1秒，36/36 ACK及来源水位恢复，31个非空来源完整journal重放，0新隔离，空闲循环无增长。备份文件SHA不变、4个隔离服务全部关闭。
- 使用 `node tools/formal-beta/restart-live.mjs` 原地重启，返回 `BETA_RESTART_OK`；本机网站401、ingest200，公网首页303、ingest200。未改变伴侣输入或构建伴侣，未直接修改生产库。
- 启用后两次间隔10秒只读检查，两库quick_check均ok；website application/cursor与ingest event cursor均26609且不增长。ingest保存2份固定快照、177块；网站cache为0符合当前旧房均已finished或河豚结算停止上传的scope，不冒充新局动物触发已发生。内部manifest无token403。
- 部署证据：`zoo-work/logs/optimization/beta/connect-all-animals-stage2-restart.log`、`zoo-work/evidence/connect-all-animals/stage2/live-deployment-result.json`；真实恢复证据 `restore-isolated-result-20261101.json` 与 `restored-snapshot-measurement-20261101.json`。

## 阶段边界

- 本阶段未改变伴侣输入、上传协议或伴侣任务展示，不重建已有伴侣包。
- 其余动物仍按清单逐项接通；私密通道可用不代表全部动物已消费这些事实。C08/C09为下一阶段；C01新目标语义仍待用户澄清。
- 基础阶段 `379d02a` 的真实击杀/损失/胜负与权威时钟继续保留。完整范围的否定事实、各动物分数与生命周期不能用基础绿测替代。
- 3个失败fixture目录的删除曾被自动审批以 `blocked by policy` 拒绝，留在 `zoo-work/tmp/tests/rule-snapshot-channel/`，未换工具绕过。源码与测试不依赖它们。
- 第二阶段已启用；下一场真人触发与其余动物逐项验收仍按完整清单推进，不据此声称28/28完成。
