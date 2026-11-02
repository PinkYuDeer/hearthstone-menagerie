# 全28动物与缺证补齐：最终验收

范围：内测 `codex/formal-room-companion-beta`，现行 `run-v2 / ingest-v2`。本记录保存验收依据；唯一任务进度在主站 `project/records/progress/optimization-progress.md`。

验收日期：2026-11-02。结论：28/28动物及追加G1–G3完成。正常八人伴侣、事实齐备且本人完成必要决定时，已采事实自动进入真实领域登记和统一计分；缺证可由裁判补事实并核对有限范围。本人选择与规则要求的真人确认保留。

内测实现 `d5e4c96`、验收与事实文档 `aa0d1d4`，主站实现 `fcff64d`、进度 `3345d47` 已提交并push；清单A–G共62项已签收，最终签收提交见本文件Git历史。另一任务的 `public_combat_memory` 提交 `7ef42d5`/`c6bac47` 包含在最终测试输入中，其未提交现场保留。

## 接线与逐项依据

- 入口与28动物映射见[接线映射](../analysis/animal-ingest-map-20261101.md)；原始语义事实经 SourceReducer、八人同局聚合、不可变授权快照和网站同事务消费后调用实际领域动作，统一积分引擎消费登记。未恢复退休的 `createFormalAutomation`。
- 基础、穿山甲、升本、开场、结算、狮子、六战斗动物的既有验收分别见本目录 `connect-all-animals-{foundation,pangolin,tavern-upgrade,opening,settlement,lion,combat}-20261101.md`。本阶段在其基础上补最后六项及全局组合，不将旧日志当作当前源码全量通过。
- 逐28项与27种普通鹦鹉复制的精确现行 HTTP 用例索引保存在 `zoo-work/evidence/connect-all-animals/stage8/completion-audit.md`。各用例断言真实登记、处罚、最终分与归档，非仅能力表或页面文字。
- `completion-proof-final.md` 补C07/C11/C12/C16/C26/C27及G1–G3精确源码/用例索引。两份审计是进行中的证据快照，旧门禁与发布待办由本文最终结果覆盖，不再代表当前未完成。

## A/B：契约与共用接入签收

- A1–A3：语义事件→SourceReducer→RoomAggregator→固定授权快照→网站适配→正式领域动作→统一scorer；`animal-verdict`六态绑定声明、规则、窗口与摘要。各专用proof核验当轮、前两轮、指定窗、主体存活期或整局；可靠正向即时登记，否定事实须完整闭窗。详见映射文档及各阶段现行HTTP反例。
- A4/A5：固定seal/ID、事件时本人授权、私密分块cache与领域/application/cursor同事务，公开room/SSE不含手牌、秘密目标或私密原始摘要。统一ingest时钟提供回合/阶段/终局，断流撤销，早停不伪造完整事实；四角色API/SSE/DOM均验证。
- B1/B2/B8：真实击杀经 `ingest-combat-registration` 调正式 `record_combat`；实际单次生命加护甲损失、明确胜负及终甲进入真实登记。攻击值、cap、未知零和幽灵不冒充实际损失/真人击杀。基础15伤害/击杀诊断与战斗组HTTP同时断言公开值、领域登记及实际分数；无相关动物不生成技能结果。
- B3/B4：完整开场、真实升本与冻结能力、初甲、主动choiceId、八人绑定、原子轮初榜、最终名次、真实死亡轮及完整Core同轮顺序分别证明。狮子按用户确认的生效回合存活榜末位，不由终局榜或到达顺序替代。
- B5/B6：现行网站适配调用正式领域与统一scorer，无退休运行栈依赖。去重、登记、游标和持久化原子提交，INSERT/COMMIT故障无ACK、SSE或半成品；切批、反序、重放、双重启均有实际结果和历史断言。
- B7：实质更正暂停旧效果、复核绑定current digest；人工同值、否定、撤回均接管拥有权。声明/目标/终点/依赖改变使旧确认永久失效，改回旧值不复活。各阶段更正、人工权威与真实历史验证。
- 真实备份暴露的不完整pair已窄修：比较前要求两个非空且不同ID；未知保持pending，完整异对手仍conflict。`combat-proof-boundary.test.mjs`新增6例、专项30/30与最终完整ingest通过。

本阶段主要新增：

1. 苍鹰：原子八人开局初甲冻结；本人真实发动，实际作用人按服务器规则确定；主动黑赐按 choiceId 去重，第三次即判违规，≤2次须存活窗口闭合。原生、复制、共生、反射、早终局、初甲/选择更正、私密权限及事务故障都有当前 HTTP 反例。
2. 狗：精确 build 的签名阵容定义、对手本数1–7、保护/免疫、寒冰屏障、护甲和伤害上限共同证明可被击杀，再用真实战后存活形成 +1。未知不当不存在；幽灵、断窗与版本失配不推零。报告与旧战斗事实同轮不双计，历史保留实际报告引用。
3. 河豚：真实被击杀、独立爆炸触发榜单和因果存活集合分别拥有权威；普通击杀不能冒充爆炸触发。更正暂停爆炸但保留真实击杀，合法复核可恢复动物榜与停止上传；多幸存者保留其后相对名次。
4. 熊、臭鼬：免疫的实际回合边界、两/三层反射、自己反射、积分与非积分收益，以及河豚同轮双爆与多幸存者均由统一领域规则计算；正反来源顺序得到同一结果。
5. 鹦鹉：其余27种实际身份各有现行八来源 HTTP 用例；服务端决定身份，独立实际 use 沿用该技能的真实时机和字段。五开场动物额外覆盖 God/God-parrot，穿山甲还覆盖后来局第1/2回合真实执行与归档。
6. 断线与观战恢复：八来源中一人 player→中断→spectator→player，其他来源继续真实回合；重放、重启后狗同一报告仍 +1、完整范围闭合、历史一致。修复公开 seal/eventId 变化误伤同值私密事实摘要，实际证据/卡表改变仍使旧结论失效。

## C07/C11/C12/C16/C26/C27：最后六项签收索引

- C07：`copy-opening-http.test.mjs` 补小猫/兔子/狐狸/穿山甲/孔雀五条独立真实use，伪造copiedRoleId拒绝、copy壳不产生执行。其余22种复制由狮子、结算、战斗、苍鹰、河豚、狗当前HTTP覆盖，共27种；精确列表见 `completion-proof-final.md` C07。God-parrot为额外组合。
- C11/C12：`protection-matrix-http.test.mjs`、`pufferfish-http.test.mjs`、狮子/结算/狗variants核验原生/复制/共生8/9轮边界、自己反射、两/三层固定服务端方向、积分和非积分收益、同轮双爆及多幸存者后续名次。矩阵8/8，河豚HTTP/权威12/12，最终全量复验。
- C16：`hawk-{rules,early-end,manual-evidence}-http.test.mjs` 核验0/1/2/3主动选择、完整存活窗、四身份、反射、初甲/选择更正、SQL故障、权限与实际历史；领域57/57、HTTP17/17及后续人工专项。详见 `hawk-implementation-handoff.md`、`hawk-manual-handoff.md`。
- C26：`pufferfish-http.test.mjs`、`pufferfish-authority.test.mjs` 分开核验真实kill与独立trigger权威，攻击后完整榜、因果存活集合、熊/三层反射、双爆、人工撤回及更正恢复上传/再停传；动物榜不被物理名次覆盖。详见 `pufferfish-authority-handoff.md`。
- C27：`dog-{rules,execution}-http.test.mjs`及proof/scope专项，精确build验签阵容、对手1–7本、保护/冰箱/免疫/护甲/cap及真实存活；49本数×星级、阈值、未知/幽灵/断窗反例。一正不覆盖其他未知轮，每轮去重且保留原reportId trace；真实页面机械表单清除与最终归档。详见 `dog-implementation-handoff.md`。
- C其余22项分别由前七阶段记录逐项签收，最终完整ingest在当前输入重新覆盖；不将阶段历史测试数相加冒称本次结果。

## G1：缺证时裁判补齐

- 共用规则入口 `record_manual_rule_evidence` 补穿山甲完整场上数量/真实例外、小猫/兔子升本窗口及冻结资源、狐狸配对后的完整开场事实。必须真实时机、精确声明/作用人/摘要，不伪造通知回执或本人决定；修改后保留人工审计。
- 苍鹰使用既有 `declare_hawk_armor` 提交/批准初甲和新增 `record_hawk_manual_evidence` 补主动黑赐次数、第三次发生回合及有限终点。人工更正第三次回合时，同一处罚ID的回合同步更新；超限正向不替代完整窗口。
- 战斗逐次事实仍通过既有击杀、伤害、胜负、护甲等正式登记；`review_combat_manual_scope` 只核对精确有限范围的完整性。单条狗 +1 或击杀不证明其他轮无触发。正向须已批准真实事实，无触发不能与正向矛盾，陈旧摘要/声明/终点/领域事实更改使旧确认永久失效。
- 苍鹰真实浏览器提交、规则与狗完整范围真实浏览器提交均已走到真实分数与 SQLite 归档；详情见 stage8 的 `hawk-manual-handoff.md`、`ui/manual-browser-history.json`。逐28动物人工路径审计见 `g1-all-animals-manual-path-audit.md`；不把代码推断冒称逐动物新浏览器回放。
- 四演示视角复用正式 renderer 与生产校验器，在独立教学 clone 保存模拟核对；裁判教程和测试视角裁判可提交，选手与自动演示不能冒充裁判。规则真实网站 HTTP 与三类实际 DemoRooms 行为、权限和原引擎不变通过，见 `manual-demo-handoff.md`。
- 刺猬旧报告缺回合：`manual-damage-revision`按原ID/当前revision更正或撤回，保留原值与操作者历史，人工接管后来源不覆盖。专项26/26及主站4174真实页面更正/撤回通过；同ID null→2后仍−1，撤回−1→0。见 `manual-damage-revision-handoff.md`、`ui/main-preview-handoff.md`。
- God生效前缺物理终局：当前8人human完整榜、7人human死亡轮及第二名死亡限定终点，由裁判另行真实确认；矛盾/更晚边界/有效记录拒绝，更正永久使旧确认失效。`early-end-finish-handoff.md`：真实确认POST200→完赛POST200→finished，God未绑定0分、猫头鹰技能0/final9、物理outcome仍0，SQLite历史一致。15/15及四角色/四demo通过，G1此路径已签收。

## G2/G3：选手结算事实与AI上帝准备

- 下方技能公示处新增独立结构化事实：击杀、实际扣血、实际扣甲，保存提交人、作用人/对象、游戏回合、整数数值、同轮次序、说明及核对状态。
- 本人提交/更正/撤回，裁判修正后确认/退回；每次保存原始完整版本、操作者和时间。不是自动证据，也不直接写入技能、战斗或积分数组。影响技能仍使用相应正式领域登记；未核对明细阻止最终确认。
- 同 operationId、可信操作者和相同内容重试只读幂等，跨重启与归档仍有效；换内容、旧版本、越权、提交事务失败均有真实 HTTP 反例。待核对/退回/撤回和旧版本仅作者与裁判可见，结算后其他人仅见当前批准事实。
- 真实浏览器四角色×四阶段验证原值7→8→11→10、隐私和最终历史；真实测试视角选手提交扣血5→裁判修正6→三局归档保持原值与当前值，分数不变。四教程/演示视角共享正式控件与独立模拟资产。
- 证据：stage8 `settlement-facts-handoff.md`、`settlement-facts-tests.log`、`ui/facts-browser-validation.json`；定向9/9零跳过。该交付准备结构化输入和审计，未加入新的AI自动裁判消费者。

## D/E：界面、协作与最终门禁

共享原始证据根：`C:/Users/pinky/Documents/ChatGPT/zoo-work/evidence/connect-all-animals/stage8/`。日志含受控测试数据，不把真实身份、私密原始日志、凭据或密钥纳入Git。

- D1–D3：网页、伴侣任务和悬浮展示读取同一服务端权威任务；已采事实清除机械表单，缺窗保留具体补齐原因。本人选择、知晓、执行、复核与最终确认分开，新摘要使旧草稿/确认失效；未伪造completedAt、附件或回执。当前包/输入/公开feed一致见F。
- D4/D5：四角色权限及四教程/演示使用共享renderer/validator与独立资产，实际prepare/finish/confirm/SQLite历史走完。主站4174真实浏览器24/24：完整狗/白狼无重复表单，缺窗保留；刺猬更正/撤回实际POST200；judge/test可提交，player无控件、auto全部禁用。`ui/main-preview-handoff.md`。
- E1/E2/E3：现行run-v2真实网站与ingest八来源语义HTTP经过绑定、摘要、seal、消费、领域和持久化，28动物正负/边界、27复制、共生与保护矩阵均断言实际分数/历史。`god-opening-http.test.mjs`另12/12覆盖五开场动物God/God-parrot及后来局穿山甲，真实加赛/众选/advance和归档。
- E4/E5/E6：幽灵、同轮先后、早停、迟到、中断/观战恢复、反序切批、重放/双重启、版本失配、私密越权、事务故障均有反例。`eight-source-recovery-http.test.mjs`八源一人player→中断→spectator→player，狗同报告仍单次+1、final/history一致；相关专项36/36。
- E7完整ingest：`ingest-final-attempt5.json/.log` **1298/1298，fail/cancel/skip/todo均0**，exit0，437输入SHA零漂移。收尾再次逐文件核对 `closeout-input-verification.json` **437/437一致**。保留25秒超时及全部断言，仅并发限4；HTTP夹具仅对EACCES/EADDRINUSE有限8次重选监听端口，不重试业务断言。
- E7内测：UI **1743/1743**（`beta-ui-final4.log`）；smoke **489/489、39/39文件、零跳过**（`beta-smoke-final3.log`）；最终收尾source检查107源码0发现、lint exit0（`beta-{source,lint}-closeout.log`），Node26.7.0。
- E7主站：UI **1679/1679**、smoke **475/475、38/38文件、零跳过**（`main-ui-final3.log`、`main-smoke-final3.log`）；source/lint exit0（`main-{source,lint}-final3.log`）；publish默认再次smoke通过。
- E7专项：G2/G3 HTTP和UI不全在ingest目录，独立9/9见上节；旧VM真实renderer适配101/101、刺猬更正26/26、早终局15/15、manual demo27/27及142/142均零跳过。未把ingest当作覆盖目录外全部测试。
- E8：阶段1–8保留原始失败与成功日志、状态、输入SHA、期望/实际分数、页面、历史、真实回放与恢复入口。此前失败、超时、取消、跳过及未运行不计通过，修复后最终完整门禁单独留证。

## F：构建、生效、恢复与交付

- F1：`beta-restart.log`最终 `BETA_RESTART_OK`，既定 `node tools/formal-beta/restart-live.mjs`原地恢复，本地网站401/ingest200、公网303。`live-deployment-result.json/.md`通过只读范围：两个生产SQLite quick_check均ok，10秒两采样计数/状态不变，双方cursor27402，32核心源码零漂移；未直接修改生产库。
- F2当前伴侣：`current-input/companion-build-result-20261101.json/.md`，**0.1.33 / build1793594838206 / releaseId8a32013166aeb28f6af78a92cf1118bc**；输入指纹 **73c11e711a5f5b8586d40460f744f7258a27b8dd5167845b93c2d5322b324a4d**与当前源码一致。240签名app/blob、244 manifest项、245 ZIP文件逐项验证；51,282,437字节，SHA256 **c5e378ba924a1915c12448838e76deed978202acbbf0e3888233a18ada377d59**。完整包实际解包，包内CLR10.0.10的Desktop/Agent实启动通过，RSA更新签名有效。
- 构建计数：先前成功包后另一任务改变输入，旧包过时；一次输入变化安全中止保存在 `changed-input-attempt1/`，未替换成功包。当前固定输入一次成功完整默认构建，无同输入重复构建；`current-input`报告“一次”仅指该固定输入子阶段，不能理解为整个stage8只尝试一次。两项既有symlink子夹具因账号权限跳过，**不计通过**；Authenticode unsigned，CS8602/CS8619编译警告留原日志。
- F3线上一致性：公开更新feed、安装envelope与本地manifest载荷一致；卡表255790/revision1/36,390 cards签名/字节一致，GET/HEAD200、ETag304。匿名ZIP GET/HEAD303为认证门禁，**未验证认证后远端ZIP字节**；本地完整包已实解包核验。10个固定快照digest核验，2个含共67 combatResults，8个历史缺段保持未知；旧房cache0与已结束scope相符，未声称真实历史房触发全部新动物。
- 主站：4174浏览器24/24后经 `publish.mjs`默认smoke发布 **20261102T043459493Z-3e06ed99**并原地重启。`main-deployment-result.json`、`main-final-probe.log`：本地4173/4174 auth/me200、api/info401，公网首页303/auth200，公网auth字节SHA与当前release相同。首次公网ECONNRESET及两份错误假设探针原件保留，不计成功；最终独立探测通过。私有改动资产匿名401正常，未新建生产登录验证其远端认证字节。
- 真实备份恢复：`restore-isolated-report-attempt4.json/.md`，36 captures、50,195 events、11,743 frames，两轮实际run-v2网站/ingest恢复，ACK36/36、31非空来源journal重放、零新增隔离；每轮6次采样空闲零增长、双方cursor27495。每轮2份完整12段rev5快照、共67 combatResults，两轮状态/计数一致，两服务均关闭，最终两库quick_check ok。备份2/2、卡表/信任2/2、38源码SHA不变；出现2次GET ECONNRESET，各幂等重试一次成功，不能称零连接重试。
- F4/F5：现行架构、覆盖事实、映射、本验收及清单逐项对应A–G，主站唯一进度回填。实现提交只纳入本任务107源码及package配置，原始私密日志/备份/凭据不入Git；保留Agent lock七行删除、`.claude/`及另一会话进度现场。文档交付与最终push由清单及Git历史核验。
- 收尾环境限制：清理任务临时目录 `zoo-work/tmp/connect-all-animals-git-route/` 与自有辅助进程53928/11136/115424的命令被自动审批策略拒绝（工具仅返回blocked by policy，未执行）。未改用其他工具绕过，目录和辅助进程保留；用户代理54576及站点服务未在该清理中操作。此项不改变动物接线、部署和测试结论。

## 保留的真实人工动作

本人选目标、发动、预测、复制对象、通知知晓，规则明确的本人/裁判最终确认及锦鲤本人决定仍保持真实；服务器掷骰，不能由客户端指定。缺证与冲突保留明确的裁判核对，不用未知生成0、无触发或处罚。

真实历史恢复证明迁移、ACK、摘要与重启稳定；受控八源HTTP证明28动物当前接线及实际分数。两者不冒充下一场真人实测，其他任务等待朋友电脑或真人目测的事项未在本目标虚报完成。结算补充池不直接自动判分，本次未新增AI裁判消费者。
