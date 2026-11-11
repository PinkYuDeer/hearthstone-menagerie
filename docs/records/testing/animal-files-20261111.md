# 动物文件与登记能力盘点（2026-11-11）

依据：[阶段02任务2](../plans/beta-maintainability-20261111/02-animals.md#L32-L48)；基点 `3f2093af`。这是现状索引与声明约定，不新增行为、不要求旧页面兼容新协议。
## 1. 动物文件九节顺序
1. 文件头：动物名、白话规则、依据、最后确认日期。
2. 图鉴：名称、称号、标签、技能名、效果、规则正文、交互说明、照片说明；原文搬入，不改文案。
3. 参数：每个参数一行中文注释，写清含义与单位。
4. 声明：发动阶段、次数、目标规则、表单字段。
5. 事实：`uses` 每种事实一行用途说明。
6. 交互：免疫、反弹、护甲、复制、共生策略；共用算法放共享层，动物间不互相导入。
7. 登记与核对：下述能力及参数；仅声明，不写页面代码。
8. 计分：分步骤中文注释，对应图鉴规则；迁移不改结果与既有断言。
9. 文案与演示：显示文本、教程及演示专属提示；不适用的节省略，各节开头一行中文说明。
## 2. 六种 kind 与最小字段约定
固定词汇（[define-animal 的 REGISTRATION_KINDS](../../../src/main/server/engine/rules/define-animal.mjs#L7)）：`declaration` 声明；`execution` 通知/回执/执行/截图；`battle-record` 战斗登记；`fact-record` 基础观察/名次/待补证；`review` 核对/裁定；`settlement` 结算。
统一契约：`registrations: [{ id, kind, actors, phases, command, factKind?, metric?, schema?, when?, validate? }]`；`id` 必填且同动物内唯一，`kind` 仅上述六值；不按动物另造 kind。
`actors` 为非空 `owner/judge/audience` 数组，`phases` 为非空 `pregame/playing/postgame/settlement` 数组，`command` 为单个真实命令字符串；多动作分项声明，矩阵合列不代表command可为数组。
可选 `factKind` 关联 `uses` 基础事实，`metric` 指度量，`schema` 沿现JSON schema，`when` 只允许activationFromAfter（整数1–100）/subjectRank（整数1–8）条件，如 `{ activationFromAfter: 1 }` / `{ subjectRank: 1 }`，不是执行完成态；不另用key/actor/commands/fields/facts拼写。
`validate` 是纯同步关系校验，`records` 是原始记录读取函数 map；两者只解释输入，不能写记录或回算归档分数。服务器生成观看者登记清单与页面按kind渲染仍是阶段03–04目标，当前未实现。
能力分类约定：`review` 不替代执行回执，缺证表单归 `fact-record`，复制/共生不另开kind，结算公开记录拟沿原kind只读视图；这些分类不声称旧页面已按新能力渲染。
## 3. 登记交互矩阵
下表 `c` 为公开房间 `current`；`W` 为 `src/main/web/js/tournament/`（下列链接使用完整仓库相对路径）。I编号也用于分支索引；流程F是通用房间流程，不声明动物能力。
|ID / kind / 交互|谁做；阶段|发哪个命令|当前公开字段|页面文件|用到的动物/能力|
|---|---|---|---|---|---|
|I01 declaration：发动/复制|本人、当前God；pregame/playing/postgame|request_skill / request_god_skill|serverInfo.declarationForms；c.picks/skills/god/preparation/postgamePreparation|[skill-forms](../../../src/main/web/js/tournament/skill-forms.js)、[skill-records](../../../src/main/web/js/tournament/skill-records.js)、[god-panel](../../../src/main/web/js/tournament/god-panel.js)|所有主动动物；复制是mode=copy，不是独立能力kind|
|I02 declaration / review：更正、撤回与裁判决定|裁判；本人赛前可撤；pregame至settlement，具体由命令校验|revise_skill / resolve_skill / withdraw_skill|c.skills 的 revision/status/payload/withdrawnAt|[skill-dialogs](../../../src/main/web/js/tournament/skill-dialogs.js)、[skill-workflow](../../../src/main/web/js/tournament/skill-workflow.js)、[events-submit](../../../src/main/web/js/tournament/events-submit.js)|主动声明；不为被动能力伪造技能申请|
|I03 execution：通知、知晓、实际执行|裁判通知/核验、受众本人回执；pregame至settlement|notify_skill / acknowledge_skill_collaboration / confirm_skill_notification / complete_skill_collaboration / require_skill_evidence|c.notices；skills.collaboration/receiptWindow/executionStatus|[collaboration](../../../src/main/web/js/tournament/collaboration.js)、[skill-dialogs](../../../src/main/web/js/tournament/skill-dialogs.js)|有execution的动物；含无skills行的原生穿山甲，复制/共生同策略|
|I04 execution：截图/回复|本人、必要协作者、裁判；pregame至settlement|POST /api/rooms/:id/attachments，再reply_skill|skills.replies/evidenceRevision/requiredEvidenceFromIds/collaboration|[skill-dialogs](../../../src/main/web/js/tournament/skill-dialogs.js)、[events-submit](../../../src/main/web/js/tournament/events-submit.js)|声明证据需求决定；私密附件不得当公共记录|
|I05 battle-record：击杀、战报、伤害及修正|本人提交、裁判核对/更正；playing/postgame/settlement依命令|record_combat / record_skill_battle / report_skunk_damage；相应resolve/revise/remove命令|c.combatEvents/combatReports/battleReports/damageReports|[combat-registration](../../../src/main/web/js/tournament/combat-registration.js)、[combat-skills](../../../src/main/web/js/tournament/combat-skills.js)、[damage-revision](../../../src/main/web/js/tournament/damage-revision.js)|狼/蜘蛛/公鸡/火烈鸟击杀，孔雀/猫头鹰/狗/公鸡战报，刺猬受损；各带metric参数|
|I06 fact-record：基础事实、缺证、更正撤回|裁判；pregame至settlement|record_rule_fact / revise_rule_fact / withdraw_rule_fact|ruleFactForms；c.ruleFacts/evidenceNeeds|[rule-facts](../../../src/main/web/js/tournament/rule-facts.js)|按uses与事实schema；缺证不补零，need只预填坐标|
|I07 fact-record：名次、出局、时点|选手/裁判登记，裁判更正时点；playing至settlement|rank / record_elimination / undo_elimination / move_elimination / set_elimination_round|c.rankings/eliminationRounds/timingRequiredPlayerIds/timingMissingPlayerIds|[elimination](../../../src/main/web/js/tournament/elimination.js)、[combat-registration](../../../src/main/web/js/tournament/combat-registration.js)、[settlement](../../../src/main/web/js/tournament/settlement.js)|全部；大象原生只读名次，延迟授予另需淘汰时点|
|I08 fact-record：榜单、实际目标、初始护甲|裁判；苍鹰本人亦有入口；playing至settlement按命令|record_lion_survivor_board / bind_formal_fox_opponent / confirm_viper_target / declare_hawk_armor|skills.lionTargetState/foxWindow/awaitingArmor；c.ruleFacts|[lion-target](../../../src/main/web/js/tournament/lion-target.js)、[rule-facts](../../../src/main/web/js/tournament/rule-facts.js)、[god-panel](../../../src/main/web/js/tournament/god-panel.js)|狮子/狐狸/蝮蛇/苍鹰；用schema和action表达，不加动物kind|
|I09 review：来源、例外、冲突与裁定|裁判；playing至settlement|review_ingest_* / review_formal_upgrade_affordability / review_formal_execution_penalty / review_early_game_end / adjudicate_panda|c.ingest*Reviews/formalUpgradeAssessments/formalExecutionPenalties/earlyGameEndConfirmation；postgamePreparation.pandaReviews|[collaboration](../../../src/main/web/js/tournament/collaboration.js)、[ingest-review](../../../src/main/web/js/tournament/ingest-review.js)、[skill-dialogs](../../../src/main/web/js/tournament/skill-dialogs.js)|所有采集事实；兔子升本、执行约束、河豚终局、熊猫同时出局按subject参数|
|I10 review：有限范围、局后战斗、夺冠护甲|本人/裁判提交、裁判核准；playing至settlement，局后check限postgame/settlement|review_combat_coverage / submit_postgame_combat_check / resolve_postgame_combat_check；护甲沿record_skill_battle|c.combatCoverageRequirements；postgamePreparation.combatChecks/armorChecks|[manual-evidence](../../../src/main/web/js/tournament/manual-evidence.js)、[postgame](../../../src/main/web/js/tournament/postgame.js)、[combat-skills](../../../src/main/web/js/tournament/combat-skills.js)|公鸡/蜘蛛与有限战斗范围；表单参数化而非动物分派|
|I11 fact-record / review：补充事实|本人/裁判，裁判审；playing至settlement|submit_settlement_fact / revise_settlement_fact / withdraw_settlement_fact / review_settlement_fact|c.settlementFacts|[settlement-facts](../../../src/main/web/js/tournament/settlement-facts.js)|通用击杀/扣血/扣甲；现与ruleFacts并存，不能误记为同一账本|
|I12 settlement：结算修正、推进、可选成就|裁判调整/确认，本人成就提交；postgame/settlement|adjust / prepare_settlement / confirm_settlement；report_achievement / resolve_achievement_report归fact-record/review|c.skillResults/godResult/adjustments/notes/achievementReports；postgamePreparation|[settlement](../../../src/main/web/js/tournament/settlement.js)、[postgame](../../../src/main/web/js/tournament/postgame.js)、[achievements](../../../src/main/web/js/tournament/achievements.js)|全部；铸币仅本人/裁判，缺可选成就不阻结算|
F：入座、选禁、动物刷新、God选角/绑定/转交、对局重开与教程导航是通用流程；读players/settings/current.draft*/god等，沿现有房间命令，不为它们新增动物kind。
大象试点：I07；不添加主动声明/虚假局后核对。公鸡试点：I05（kills/courage/armor-terminal）与I10；原生/复制/共生读取同一能力，原数值断言不改。
## 4. 原正则95命中行逐处归类
原命令：`git grep -nE "animalKey *=== *'|\.id *=== *'" -- src/main/web/js`；95是命中行数，不是判断表达式数，更不是全部动物判断。下列行号以基点计；同一行多个命中合列。
计数：tournament 72行/20文件（38动物、34非动物ID）；其余23行（6动物、4God图鉴显示、13非动物ID）；合计44动物、4God显示、47误报。N=非动物ID/DOM/类型判断；P=公开展示，仍沿对应交互的只读视图。
- [collaboration](../../../src/main/web/js/tournament/collaboration.js)：179→I01/I03-P。
- [combat-registration](../../../src/main/web/js/tournament/combat-registration.js)：182→I09/I12-P（河豚提示）。
- [combat-skills](../../../src/main/web/js/tournament/combat-skills.js)：100,101,103,116,127,132,133,140,141,142,156,182,183,184→I05（类型、表单、账本）。
- [demo-adapter](../../../src/main/web/js/tournament/demo-adapter.js)：74→I01，75→I08，76,119→I03；均教程镜像，不能另写规则。
- [events-interface](../../../src/main/web/js/tournament/events-interface.js)：21→N/F（draft-player/planned-rounds）。
- [events-lifecycle](../../../src/main/web/js/tournament/events-lifecycle.js)：7→N/F（display-name）。
- [events-submit](../../../src/main/web/js/tournament/events-submit.js)：23,28,30,31,32,33,34,35,36,95,96,97,98,107,108→N/F（表单id，不是动物）；29→N/I12。
- [events-submit](../../../src/main/web/js/tournament/events-submit.js)：41→N/I02，42,43→N/I03，50→N/I04，70,115→N/I08，75→N/I09，113,114→N/I05，123,124,125→N/I01/I02。
- [god-panel](../../../src/main/web/js/tournament/god-panel.js)：73→F（God借用例外；非登记kind）。
- [identity](../../../src/main/web/js/tournament/identity.js)：26→N/F（judge_tutorial认证ID）。
- [lineup](../../../src/main/web/js/tournament/lineup.js)：24→I01-P（复制），42→I07-P（大象状态）。
- [postgame](../../../src/main/web/js/tournament/postgame.js)：11,18→I07/I12（大象局后required旧推断）。
- [pregame](../../../src/main/web/js/tournament/pregame.js)：18→I01（复制旧推断）。
- [rule-facts](../../../src/main/web/js/tournament/rule-facts.js)：98→I08，200→N/I08（fox-opponent-form）。
- [skill-dialogs](../../../src/main/web/js/tournament/skill-dialogs.js)：74→N/I08，75→N/I01（表单id）。
- [skill-records](../../../src/main/web/js/tournament/skill-records.js)：194,203→I01-P，195→I05，201,202,208→I07/I12（动物状态/可用动作）。
- [standings](../../../src/main/web/js/tournament/standings.js)：77,79,82,85,88→I01/I12-P（原生/复制/共生名称）；不是新增kind。
- [demo-guide](../../../src/main/web/js/demo-guide.js)：285,425→I03，382→I08，391→I01，396→I03；493→N/I01（skill-form）。
- [formal-companion](../../../src/main/web/js/formal-companion.js)：64→N/F（typeof id），180→I09（兔子窗口）。
- [animal-card-front](../../../src/main/web/js/animal-card-front.js)：30；[animal-reference-preview](../../../src/main/web/js/animal-reference-preview.js)：5,35；[app](../../../src/main/web/js/app.js)：15→F/P（God图鉴显示，非动物登记）。
- [achievement-renderer](../../../src/main/web/js/achievement-renderer.js)：56,243,246,261,294,297,336,363,369,374→N/I12-P（账号成就ID，不是动物身份）。
- [live-test](../../../src/main/web/js/live-test.js)：353→N/F（pair-form）。
## 5. 原正则漏项补充索引
补查覆盖 `!==`、括号比较、includes名单、默认键及表单参数；索引指向迁移去向，不据旧页面推断动物规则。
- [combat-registration](../../../src/main/web/js/tournament/combat-registration.js)：13,15,28–30→I07（大象/共生时点）；73,75,76,78,86–90→I05/I10（击杀种类/核对范围）。
- [combat-skills](../../../src/main/web/js/tournament/combat-skills.js)：151,169,171,199→I05/I10；230→I05（刺猬form数据键）。
- [collaboration](../../../src/main/web/js/tournament/collaboration.js)：113→I08；90→I09（lion是采集复核category，不是新的动物能力）。
- [events-submit](../../../src/main/web/js/tournament/events-submit.js)：118,119→I05；[form-drafts](../../../src/main/web/js/tournament/form-drafts.js)：51→I05（存活名单草稿）。
- [god-panel](../../../src/main/web/js/tournament/god-panel.js)：6,16→I01-P，99→I07，121→I08，122→I01，123,130→I02。
- [lineup](../../../src/main/web/js/tournament/lineup.js)：11→I01（次数应读charges），33→I07，39→I03，61→I02，134→I10。
- [pregame](../../../src/main/web/js/tournament/pregame.js)：25,28→I01；[postgame](../../../src/main/web/js/tournament/postgame.js)：147→I10，161→I09。
- [skill-records](../../../src/main/web/js/tournament/skill-records.js)：102→I09，197→I05，214→I05/I10；[skill-workflow](../../../src/main/web/js/tournament/skill-workflow.js)：8→I05。
- [settlement](../../../src/main/web/js/tournament/settlement.js)：19→I12-P（猫头鹰零分trace过滤）；[draw-animation](../../../src/main/web/js/tournament/draw-animation.js)：17→F/P（默认卡图键，不是登记）。
- [ingest-review](../../../src/main/web/js/tournament/ingest-review.js)：3,6,11→I09（lion category）；[draft](../../../src/main/web/js/tournament/draft.js)：162、[events-lifecycle](../../../src/main/web/js/tournament/events-lifecycle.js)：35的mouse是输入指针类型，不是动物。
页面仍存在旧字段回退与动物特判；阶段02只声明能力并登记索引，阶段04按同一kind重写时删除，不在本记录任务改页面、加兼容或补业务分支。
