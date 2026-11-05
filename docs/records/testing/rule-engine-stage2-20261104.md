# 阶段2：计分迁移（2026-11-04）

日志根：`zoo-work/logs/rule-engine/stage2/`。以下证据路径均相对此根。

## 1. 状态与用户决定

2026-11-04；隔离 WT `zoo-work/workspaces/rule-engine/wt`，分支 `topic/rule-engine`；已提交恢复点至 `39b45ca4`。B1/C1–C3与2.3收尾经本提交验收；未据模块完成宣称已合入 beta 或部署，阶段3–8另行执行。
执行依据为 `animal-rule-engine-refactor-adjustment-20261104.md`，冲突时优先于旧清单。目标仍是可维护、可扩展、可复用，动物规则收拢、公共机制共享、测试去冗余。
- D1/D3：文案不作规则真值；只支持当前玩法，归档只读已保存 results、不重算。旧狮子策略、旧双组毒液、旧猴子 winner/last 等不恢复。
- D4/D5：无显式人工更正时取最早有效死亡；人工淘汰回合优先，矛盾致死记录只在计算投影停用，原始记录和审批保留，清空/更正可重评。
- D6：孔雀/猫头鹰终局后战报不计分，保留审批和恢复终局后的重评能力。
- D7：火烈鸟只有完整击杀证据或裁判明确确认零击杀才扣分；缺证保持待补。
- D8/D9：雄鸡首杀回合名单归并已知死亡后仍冲突、蜘蛛同回合存在不同真实击杀者，均保留来源并暂停相关计分，裁判更正后重评。
- D10–D12：已提交旧引擎修复保留，未提交修复撤回，其余旧问题冻结；只保最新功能，内部版本与旧兼容随切换清理；不统计覆盖率，对拍按图鉴/用户约定作参考，不要求100%一致。
- F1/F2：已提交人工覆盖流程保留且不扩展；阶段3起新增清单外动作、页面或持久字段先报告。对外协议、数据库迁移和发布版本依B5保留；D2反弹固定为原生臭鼬→鹦鹉复制→上帝共生，不依审批顺序，阶段3落实。

## 2. 已提交恢复点与保留行为

- `ae7f76ff`：纯计分管线、效果/needs、来源稳定键与FactRefs、受限动物上下文、定义/原型注册及基础动物。blocked/partial不提供权威results；复制/共生、撤回、隐私与重放有一致性矩阵。
- `260b6662`：鸟类退役战报读取修正、增加鼠鼠/熊猫/蝮蛇；原16项失败分类修正/删除及大象/小鹿重复测试清理，隔离项按实际验证退役，原3项跳过保留。
- `242c0ecb`：熊猫实际效果回合与临时trace显示分离，当前人工裁定/清空优先于旧缓存；蝮蛇当前认证修订及入场前整次声明无效说明，仍保留来源/范围校验。
- `0a0dd259`：默认装配扩至11只；白狼、刺猬、勇原始事实；damage稳定entry定位和三态item、退役来源排除、同宿主请求隔离与共享物理事实、终局护甲上下文边界。
- `b8efec34`：狗/蜘蛛/雄鸡/火烈鸟纯模块及D7通用裁判确认。确认基于服务端候选/摘要、精确范围与主体，不造ingest账本；变更后永久退休、保留历史和视角隐私，不能靠确认覆盖pending/conflict。
- `de8dc776`：蜘蛛/雄鸡局后人工核对接统一账本、旧批准基线和永久退休；雄鸡勇已知预览与授予前无效/零仁结构修正。已提交全灭冠军来源边界、演示死亡规划修复保留，D10后不继续修旧引擎。
- `39b45ca4`：逐文件撤回未提交旧引擎/覆盖扩展，保留已提交行为；默认装配16只计分动物，另12只明确未迁移；接入默认关闭的原房间计分shadow。
临时shadow仅 `ZOO_RULES_SHADOW=1` 时复制冻结输入、调用公开纯API并写 `shadow/live/`；异常隔离，不改房间、通知或HTTP结果；非ready不给权威预览，归档读取保存结果；切换后8.6删除。

## 3. 本次收尾实现

B1删除Animal/RuleSet内部version、legacyIds、digest、源码指纹及按局冻结；保留状态/抽选属性。B2–B4的房间旧读取、数字映射、流程开关和旧规则文件在阶段5一并删除，不建兼容门面。
C1把审批、权威、使用归属与时机证明收回fact-readers；动物只消费state/value/refs做规则计算。物理战斗共享、人工报告按请求/主体隔离，kill.first不污染普通kill。雄鸡117行、其余15个计分模块30–85行，C2/C3 AST与行数守卫已接source检查。
2.3保留待绑定、授予前终局无效、首局8/9边界及预声明目标变宿主的特殊规则；全局首杀不能替换为入场后次杀。通用窗口[9,10]的8/9/10/11/null五格覆盖外部note、端点计分及缺时机need。
独立审核发现护甲显式requestId跨使用读取，修复后foreign为unknown、合法使用仍known；定向首跑879项的勇suspended→unknown回归已修为conflict并保留来源。原勇RED日志曾被成功重跑覆盖，仅保留会话观察，不冒称现存RED文件。
测试精简保留必要公开审批、更正、待审、复制归属和最终效果；G1–G4已补至现有事实测试，未恢复旧facet完整对象。雄鸡14个旧标题不冒称逐断言等价、也不整项记D11；猴子旧归档重算按D11删除，保存results读取不受此删除代表。
独立审核与原失败观察唯一入口：`adjustment-review.md`；狗/刺猬/蜘蛛40条映射：`c1-c3/test-removal-mapping.md`；雄鸡14条：`rooster-test-removal-mapping.md`；鸟类/版本元数据映射分别在 `score-shadow-design/c1-birds-handoff.md`、`score-shadow-design/b1-metadata-handoff.md`。

## 4. 原16项失败与已提交测试清理

16项是15个用例加1个文件加载失败，并非16个引擎缺陷：6项空备注旧期望、5项旧狮子策略、1项纯文案、1项跨master导入、1项私有/公开视角混比、1项签名夹具依赖、1项未来蝮蛇命中应pending。按约定修正10项、D1/D3删除6项，另合并17项大象/小鹿重复或文案测试；不按数量删失败。
精确身份、处理结果及3项原skip不变见 `cleanup-full-suite-verification.json`；原隔离条目保留 `existing-failures-retired-quarantine.json`。删除标题与替代亦保存在对应Git提交说明，后续清单不能把原skip计为通过。

## 5. 历史门槛：失败、中止和恢复结果

以下只证明各自恢复点，不能作为当前最终源码验收。任何失败、超时、取消、跳过、未运行都不计通过；装配/导入错误不冒称产品RED。
- 基础首轮all的依赖装配问题与两HTTP超时：`gates/all-2026-11-04T04-29-47-495Z.json`；基础首轮ingest的copy-opening 45秒超时：`gates/ingest-2026-11-04T04-33-58-783Z.json`。两次仍为失败，独立复跑不改写原结果。
- 基础低并发all为6989 pass/16 fail/3 skip，退出1：`gates/all-2026-11-04T05-03-05-340Z.json`；仅“相对阶段1无新增失败”成立，核对见 `gates/baseline-comparison.json`。同期ingest完整1430/1430及smoke578/578通过，不代表all全绿。
- 清理批次all为7061 pass/0 fail/3原skip：`cleanup-gates/all-2026-11-04T05-42-14-643Z.json`；ingest1430/1430、smoke562/562通过。完整all/ingest未因随后只删末尾空行而伪称重跑。
- 兼容批次定向114/114及115/115、ingest1430/1430、smoke562/562通过，未重跑all；其修前5与2项RED分别保留 `next-three-compat-before.tap`、`next-three-revision-before.tap`。
- 事实边界ingest首轮并发4为157/160文件、三HTTP超时：`score-boundaries-gates/ingest-2026-11-04T06-43-23-735Z.json`；低并发完整1429/1429见 `score-boundaries-gates/ingest-2026-11-04T07-01-01-701Z.json`。该批all7123 pass/0 fail/3原skip：`score-boundaries-gates/all-2026-11-04T07-11-35-369Z.json`；smoke558/558。
- 人工范围批次规则799/799、ingest1429/1429、smoke558/558通过，未重跑all；确认身份/待审真实问题复核入口 `d7-review.md`，首次规则目录误传Node和fixture错误留过程日志、不记通过。
- 局后首轮ingest1428/1429，缺真实playerId的旧fixture失败：`postgame-coverage-ingest.log`。局后最终首轮copy-opening 45秒超时，第五场被中止：`postgame-coverage-final-gates/ingest-2026-11-04T15-01-27-017Z.json`；单文件5/5不能覆盖整套失败。
- 局后整理fixture/时限后的完整ingest1429/1429：`postgame-coverage-final-gates/ingest-2026-11-04T15-17-22-573Z.json`；smoke557/557：`postgame-coverage-final-gates/smoke-2026-11-04T15-27-51-567Z.json`。该批未跑all；raw随机guided失败未捕获输入，不把确定性规划RED当作唯一根因证明。
- D10撤回前coverage16 all已完成而非主动中止：7290 pass/12 fail/3原skip、退出1，`coverage16-shadow-gates/all-2026-11-04T17-03-03-689Z.json`。此前定向843/843、ingest1429/1429、smoke557/557仅对应撤回前源码；不作为当前结果。
- 撤回后5旧文件82 pass/19 fail：`adjustment-restored-tests.tap`，依D10冻结旧局后/演示链。恢复点规则803/803、静态检查及smoke557/557通过，smoke为 `adjustment-gates/smoke-2026-11-04T17-23-14-528Z.json`；没有据此声称全系统通过。

## 6. 参考对拍及当前运行修复

旧4981输入由tests-v3计分4932、archived4、combinations45构成；原manifest SHA256为 `54591364430f85d65eb9221e0e193ea11ff55cb690a86744e8ac58258d4330d8`。各动物孤立投影、原房间partial/blocked均不等于整房间通过；旧精确分类唯一入口 `score-shadow-design/final-historical-review.md`，不保留旧一致率目标。
本次A3仅运行tests-v3的4932项：ready87（相等73、差异14）、partial2721、blocked1397、D3不支持127、缺版本581、runtime19。原始结果不被修复后推算重写，状态明细在 `final-reference/candidate-summary.json`；不把相差49项解释为删除失败，也不把对拍分类当测试失败数。
14条ready差异来自六房间：10条原生熊猫、4条原生大象缺旧被动别名；按现行图鉴逐人复算新增分，旧trace保留、基础分/名次/修正/罚分不变，可按A3接受。逐条复核入口 `final-reference/differences-review.md`。
runtime19含18条当前合法win/tie无攻击者/伤害而触发的新读取器回归，另1条为旧双组蝮蛇。18条归因、完整来源及三代表复核见 `final-reference/runtime-review.md`；不把它们归为D11旧输入。
刺猬已修复：先保留合法win/tie审计事实，loss攻击者、伤害、阈值和请求窗口继续严格校验；不把胜平自动当完整零伤害覆盖。原三个公开反例RED为2/5、修后事实+动物25/25；仅三原异常代表复核消除runtime，仍partial/blocked，不外推18条全跑或整语料已通过。
E1保留最新原始/严格投影及独立archived/combinations用途；旧版目录候选与边界见上述差异复核，不以清理语料制造通过。E2只在阶段验收后清理过程日志，保留门槛与失败复现。

## 7. 最终阶段门槛

- 受影响879/879，0 fail/skip/cancel：`c1-final-affected-tests.tap`；lint/source/check:tests均退出0：`c1-final-{lint,source,tests}.log`。source为77项变化源码、79项规则文件零finding；测试检查37减少、0增长/错误/例外。
- 完整ingest：160/160文件、1429/1429，0失败/跳过/取消/超时，268925ms，退出0：`final-gates/ingest-2026-11-04T18-50-01-553Z.json`。此前并发重叠的157/160、三超时仍保留为失败：`final-gates/ingest-2026-11-04T18-35-09-876Z.json`。
- 完整smoke：45/45文件、556/556，0失败/跳过/取消/超时，16507ms，退出0：`final-gates/smoke-2026-11-04T19-05-40-392Z.json`。
- 完整all：606/614文件通过，7249/7277通过、25失败、3既有跳过，0取消/超时/未运行，355610ms，退出1：`final-gates/all-2026-11-04T18-55-52-833Z.json`。不是全量全绿。
- 25失败中，19项与撤回后五文件抽查相同；另教程1、成就4在干净39b45ca4代码镜像的两个完整文件77项中同样复现（72通过/5失败、0跳过/取消），`final-gates/clean-39b45ca4-additional-failures.tap`。只读基线从git archive生成，复用相同node_modules；没有修改当前WT或旧引擎。
- 账户导入1项SOURCE_TARGET_MUST_DIFFER在相同源码完整单文件复核8/8通过：`final-gates/account-import-recheck.tap`；根因未明，不用重跑覆盖原all失败。其余24项按D10冻结；精确身份与独立归因入口`final-gates/additional-failures-review.md`。
- 两次更早all分别因测试编辑交叉、发现伤害回归而主动中止：`final-all-aborted-test-edit.log`、`final-all-aborted-damage-review.log`，均不计通过。最终执行在源码冻结后按ingest→all→smoke顺序进行，未提高测试时限。
- 一次A3参考及14差异/18伤害异常结论见第6节；不重跑整语料，不把partial/blocked当通过。当前受影响规则功能、静态、ingest、smoke全部通过；全量只有已证实旧流程失败及上述账户单次波动，没有已发现的本次规则回归。
- 独立审核覆盖B1、C1–C3、2.3、G1–G4、雄鸡公开计分及刺猬loss边界：`adjustment-review.md`；护甲/勇原观察明确是会话转录，刺猬有独立RED与25/25 GREEN。
- 阶段2按调整§4完成必跑与独立审核；本次提交并push后进入阶段3。此判定不将旧规则删除、beta合并、部署或公网四视角验收提前计为完成。
- E1边界已核对，五个旧目录合计122020文件、7434979003字节；批量与明确绝对路径删除均被自动审批拒绝（blocked by policy），目录保留，E1未勾选。E2过程日志清理尚未完成；必要门槛与失败复现全部保留。

## 8. 后续边界

阶段3/4继续交互与执行模块；阶段5统一替换旧导入、删除旧文件/trace投影/版本开关，并以自动快照、dry-run和副本验证完成一次性保存数据迁移，归档results不重算；无进行中对局时切换，仍在进行则裁判用现有重开动作处理。beta合并、上线及四视角验收按后续清单，主站移植不在本任务。
本记录取代六份早期阶段2记录，旧实现、完整标题与过程历史由Git保留；唯一任务进度仍是主站optimization-progress指向执行清单，不在本记录另建勾选进度。
