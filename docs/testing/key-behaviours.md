# 关键行为清单（2026-11-21 按分区重排）

每一节是一个测试分区（分区表见 `scripts/dev/test-runner.mjs`）。一条行为放在它第一条测试所在的分区，第一条是能证明它的最低一层；后面列的其他分区测试写明分区名。文件路径从该分区目录算起，标题照抄测试；标题里的 `<动物>`、`<来源>` 等表示同一张表展开的一组测试。依据先看用户约定，再看图鉴。编号不改，`scripts/dev/test-timing.mjs` 按 G 编号行里的测试文件名统计守卫测试。

账号、脚本、事实、伴侣四个分区暂时没有条目：它们的行为由各自测试的标题说明。

## 动物（`src/test/server/engine/rules/animals/`）

A 系列用同一套夹具：八名选手 A–H，名次依次是 B、D、C、A、E、F、G、H，A 是第 4 名、基础 5 分。三种来源是 A 自己选到这只动物（原生）、A 用鹦鹉复制 B 的这只动物（复制）、上帝借这只动物共生到 A（共生）。每行第一条测试对三种来源各跑一次，标题是 `animal source score <动物>/<来源>: validated declarations and facts → settlement`，下表只写文件名。

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| A01 | 狮子：第 10 回合裁决，生效回合的完整招募榜决定对象，限制落在仍存活的末位 H；技能本身不加分，A 得 5。 | `lion.test.mjs` |
| A02 | 大象：第 4 名按第 2 名的基础分 7 分结算，实际名次和基础分不变。 | `elephant.test.mjs`；同文件《elephant 庇护: actual rank <名次> → only skill difference changes, actual place and base stay intact》 |
| A03 | 鼠鼠：与第 2 名 D 交换基础分，A 得 7，D 得 5。 | `mouse.test.mjs` |
| A04 | 小鹿：采用第 2 名 D 的基础分，A 得 7。 | `deer.test.mjs` |
| A05 | 乌龟：被鼬鼠窃取时扣分免疫，A 仍得 5；正分减半见 G02。 | `turtle.test.mjs`；交互 `interception.test.mjs`《interception order: score <分数> → reflection then one armor aura, share still <收益>》 |
| A06 | 鼬鼠：局后窃取 D，A 加 1 得 6，D 同时减 1，总分不变。 | `weasel.test.mjs`；同文件《weasel 窃取: native and copied declarations → paired full precision transfer conserves total》 |
| A07 | 鹦鹉：复制鼠鼠后与 D 交换基础分，A 得 7；复制鹦鹉或伪造的动物被拒绝。 | `parrot.test.mjs`；内核 `declarations.test.mjs`《copy grants are automatic but exact: donor may be bear, forged animal and copy-of-parrot are rejected; passive copied skill never becomes a use》 |
| A08 | 猫：第 3 回合宣布、第 4 回合全场禁升本，八人都收到通知；不直接加减分，A 得 5。 | `cat.test.mjs` |
| A09 | 兔子：第 3 回合宣布、第 4 回合全场必升本，八人都收到通知；不直接加减分，A 得 5。 | `rabbit.test.mjs` |
| A10 | 狐狸：生效回合只通知实际对手 D，执行本身不加减分，A 得 5。 | `fox.test.mjs` |
| A11 | 熊：三种来源都能结算，A 得 5，鼬鼠在局中发动被拒绝；熊不能被定向效果选中，动物增减分到不了熊（G01）。 | `bear.test.mjs`；交互 `interception.test.mjs`《bear target selection: directed declarations blocked by shared protection; predictions and factual locators remain recordable》 |
| A12 | 臭鼬：反弹鼬鼠对 D 的窃取，D 反而加 1 得 8，A 拿一半收益得 5.5。 | `skunk.test.mjs` |
| A13 | 蝮蛇：声明第 10 回合第 2 名，裁判确认是 D，D 扣 2 得 5，A 不额外得分。 | `viper.test.mjs` |
| A14 | 猴子：八人名次全部猜中加 8，A 得 13。 | `monkey.test.mjs` |
| A15 | 穿山甲：除发动者外全场收到前两回合不能上场的通知（复制时被复制的 B 也不收），执行本身不加减分，A 得 5。 | `pangolin.test.mjs` |
| A16 | 苍鹰：初始护甲严格高于 A 的七人收到限制通知，执行本身不加减分，A 得 5。 | `goshawk.test.mjs` |
| A17 | 白狼：真正击杀三名指定目标之一 D，加 2 得 7。 | `wolf.test.mjs` |
| A18 | 蜘蛛：A 亲手击杀中毒的 D，加 1 得 6；别人击杀中毒目标时，那人扣分。 | `spider.test.mjs`；同文件《spider architecture §15.6: interaction:god9 → contract holds》 |
| A19 | 鸳鸯：与 D 结对，A 的 5 分与 D 的 7 分在最后平分为 6。 | `mandarin-duck.test.mjs` |
| A20 | 熊猫：原生与共生时 A 自己不变得 5，名次高的 D 减 1 得 6，名次低的 H 加 1 得 2；复制时 B 自己的熊猫也生效，三人为 6、7、3。 | `panda.test.mjs` |
| A21 | 刺猬：D 在一个回合对 A 造成 10 点伤害，D 扣 1 得 6，A 得 5。 | `hedgehog.test.mjs` |
| A22 | 孔雀：三个声明回合双方的种族数量都达标，A 共加 3 得 8。 | `peacock.test.mjs` |
| A23 | 猫头鹰：分界回合之后 A 战胜 D，A 得 5.5；双方得同样的分数。 | `owl.test.mjs`；同文件《owl 梦呓: subject-relative <胜负> at round <回合> → both sides receive <分数>》 |
| A24 | 雄鸡：第 4 名扣 4 得 1；夺冠的加分见 G16。 | `rooster.test.mjs` |
| A25 | 火烈鸟：指定的 D 击杀第三人 E，A 加 1.5 得 6.5。 | `flamingo.test.mjs` |
| A26 | 河豚：A 在第 12 回合真实死亡，按死后的下一招募榜爆炸，A 最终排在末位得 1（用户约定：真实死亡与下一招募榜）。 | `pufferfish.test.mjs`；同文件《puffer generic death: noncombat death triggers from next recruit board and all downstream consumers share placements》 |
| A27 | 狗：一场可被击杀却活下来的战斗加 1，A 得 6。 | `dog.test.mjs` |
| A28 | 锦鲤：服务器掷出双六加 6，A 得 11；同一局再声明被拒绝，同一操作重试不重新掷骰。 | `koi.test.mjs`；房间 `koi-locks.test.mjs`《exact operation replay and serialize/restore preserve dice, public result and zero additional RNG calls》 |

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| G11 | 狮子只能用生效回合真实的完整存活榜裁决，不能自己指定目标。 | `lion.test.mjs`《animal source score lion/<来源>: validated declarations and facts → settlement》；整局 `room-contracts.test.mjs`《G11 lion: explicit target forbidden; full effect-round board selects living last place》 |
| G16 | 夺冠的雄鸡即使没有护甲，也要登记终局护甲并经裁判核对才能结算；核对后得 9 加“文”2 共 11。撤回终局护甲时每条归档路径都被挡住。 | `rooster.test.mjs`《rooster 图鉴: champion lacks terminal armor evidence → Wen previews while Wu blocks settlement》；房间 `settlement-authority-guards.test.mjs`《G16/G24 terminal armor withdrawal removes Wu and blocks every archive path; renewed fact restores it》；整局 `room-contracts.test.mjs`《G16 champion rooster: zero armor must be reviewed; approval yields base9 + Wen2》 |
| W14 | 裁判确认毒液对应的玩家只补实际目标，声明的回合与名次不变，分数跟着确认的目标走；这个表单只给裁判。 | `viper.test.mjs`《viper 毒液: real pregame declaration then judge confirmation → numbers stay fixed and score follows the new target》；房间 `page-observations.test.mjs`《按实际声明给裁判表单：登记榜单、实际配对、命中目标及两种能力共用的资源，随后按当前版本更正》 |

## 交互（`src/test/server/engine/rules/interactions/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| A00 | 房间把记录正确交给规则引擎：5 只代表动物（被动、赛前带目标、赛前竞猜、局中带回合、复制）各三种来源，经房间命令结算出与规则层相同的分数。 | `animal-sources.test.mjs`《room source path <动物>/<来源>: public room commands → settlement score》 |
| G01 | 免疫先于反弹与护甲：受保护的熊拿不到熊猫的加分，也不吃扣分。 | `interception.test.mjs`《interception order: immunity wins before reflection and armor, keeping attempted score and actual facts refs》；整局 `room-contracts.test.mjs`《G01 immunity → reflection: panda gain/penalty never reaches immune bear》 |
| G02 | 先反弹再算护甲：反弹回乌龟的窃取是正分，按减半计。 | `interception.test.mjs`《interception order: score <分数> → reflection then one armor aura, share still <收益>》；整局 `room-contracts.test.mjs`《G02 reflection → armor: reflected steal is a positive half bonus on turtle》 |
| G03 | 鸳鸯平分 → 反弹 → 再平分一次，第二次没有反弹收益，保留精确分数（用户约定 K1）。 | `interception.test.mjs`《interception final K1: first-pass reflection precedes armor; second pass has no reflection or reward》；动物 `duck-sharing-k1.test.mjs`《K1: six approved derivation examples use exactly two sharing passes》；整局 `room-contracts.test.mjs`《G03 mandarin-duck group: koi +6 precedes K1 sharing; without reflection one pass suffices》 |
| G04 | 河豚真实死亡后用下一招募榜，熊存活，已死的人不复活；下一招募榜有冲突时不能准备或归档，更正后恢复。 | `puffer-placement.test.mjs`《puffer batch: self reflection saves a living player without income; a dead recipient never revives》；同文件《puffer batch: bear immunity suppresses reflection on both the subject and a living recipient》；房间 `settlement-authority-guards.test.mjs`《G04/G24 conflicting next-recruit board cannot prepare or archive; correction restores authoritative ranks》；整局 `room-contracts.test.mjs`《G04 pufferfish explosion → bear survives and puffer remains eliminated》 |

## 内核（`src/test/server/engine/rules/kernel/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| W01 | 声明表单由动物定义生成：19 只可声明的动物各填合法值被接受，填非法值被拒绝且不改记录；9 只被动动物没有声明，硬发也被拒绝。页面照服务器给的声明卡片提交。 | `declarations.test.mjs`《<动物>: valid current declaration is accepted without inventing facts or receipts》；同文件《<动物>: invalid current declaration is rejected without mutating room records》；同文件《<动物>: an artificial player request is rejected rather than becoming skills[]》；房间 `page-declarations.test.mjs`《原生与共生复制：本人填动物表单，裁判能更正/裁定，提交或撤回后同一清单更新》；页面 `room-registrations.test.mjs`《declaration: real cards follow the supplied status and command》 |
| G06 | 鹦鹉复制的技能沿用原技能的次数与时机：复制猫后能用两次，第三次被拒绝。 | `declarations.test.mjs`《copied active ability inherits its own stage, payload and charge count rather than copy limit》；整局 `room-contracts.test.mjs`《G06 parrot copying cat → two inherited uses, third rejected》 |
| G08 | 收到执行通知和实际执行是两步，执行没完成不能结算。 | `execution-obligations.test.mjs`《G08 canonical all-informed is not mechanical execution; unresolved execution blocks postgame settlement too》；同文件《G08 receipt-only rabbit → postgame execution is not made mandatory without mechanical or screenshot requirements》；整局 `room-contracts.test.mjs`《G08 two-step lion: receipt does not certify execution; incomplete execution blocks finish》 |
| G12 | 没选完动物不能往下走；赛前还有没确认的进场通知时不能开始对局。声明本身自动接受，不等裁判审核。 | `lifecycle.test.mjs`《lifecycle G12: legal goshawk declaration auto-accepted → no pending review work blocks start》；整局 `room-contracts.test.mjs`《G12/G14 phase gates: absent selections, pending pregame request or incomplete ranks block progression》 |
| G14 | 名次没登记完不能进入局后或结算；待审的补充事实不挡准备结算，但挡确认归档和加赛。 | `lifecycle.test.mjs`《G14/G24 pending supplemental fact → preparation allowed, archive confirmation and overtime blocked until review》；整局 `room-contracts.test.mjs`《G12/G14 phase gates: absent selections, pending pregame request or incomplete ranks block progression》 |

## 房间（`src/test/server/engine/room/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| G03-1–8 | 鸳鸯平分的推导页六例，以及反弹组内有乌龟、组内有熊两例，全部经房间公开动作走到结算，八人结果与推导页一致。平分前的分数由裁判的修正命令设好。 | `duck-sharing-guards.test.mjs` 里标题以 `G03-1` 到 `G03-8` 开头的八条，例如《G03-1 K1 public example 1: skunk10 reflects duck4 → both 13/4》 |
| G05 | 已确认的执行违规按图鉴扣分；同一人同一回合同一要求来自两个来源只扣一次。 | `automatic-penalties.test.mjs`《complete actual cat violation automatically deducts catalog penalty after skills without persisting an invented source record》；同文件《same player/turn/requirement from two genuine sources deducts once and retains both obligation sources》；整局 `opening-contracts.test.mjs`《G05/G09 fox complete opening: actual target only, -3 once, closed window rejects late personal receipt》 |
| G07 | 后面的局按累计分最低绑定共生对象；上帝与被绑定者共享最终分，裁判修正也算进去。 | `god-binding.test.mjs`《a later game binds by total score and never by the first game board》；整局 `room-contracts.test.mjs`《G07 bound God → full final score including judge adjustment》 |
| G09 | 狐狸：招募时看到的对手只是预告，实际对位才产生执行通知；打尸体的对位不受限制、不要回执；窗口关闭后不能补回执，更正终局重新打开窗口时保留真实回执。 | `notice-projection.test.mjs`《fox generic actions: recruit opponent supplies a private preview; actual pairing is required before real restrictions》；接口 `notification-guards.test.mjs`《G09 fox public facts: recruit preview notifies no execution; actual pairing drives notice and corpse is exempt》；同文件《G09 authoritative terminal fact closes same-turn notice; correcting its endpoint reopens without losing real receipts》；同文件《G09 fox corpse public pairing → no effective restriction or receipt》；整局 `opening-contracts.test.mjs`《G05/G09 fox complete opening: actual target only, -3 once, closed window rejects late personal receipt》 |
| G10 | 兔子：只有宣布回合和生效回合要回执；没有可信时钟时按裁判登记的回合判断窗口，窗口外的回执被拒绝。 | `notice-projection.test.mjs`《rabbit notice: actual declaration → receipt window and private viewer field contract》；接口 `notification-guards.test.mjs`《G10 rabbit manual clock: unknown → active → expired; only window receipts are accepted and retained》；整局 `room-contracts.test.mjs`《G10 rabbit receipt window: only previous/effect round requests receipt, later receipt rejected》 |
| G13 | 赛前、局后的未发动名单要裁判单独、精确地确认，普通的“下一步”不会默认跳过；过期的名单被拒绝。 | `public-page-contract.test.mjs`《未发动名单是裁判单独确认的动作，不能让普通下一步默认为跳过》；内核 `lifecycle.test.mjs`《declaration waiver: empty first scope is recorded → command ID cannot later approve a different missing list》；整局 `room-contracts.test.mjs`《G13 exact pre/post skip lists: stale confirmation rejected, matching current list permits next phase》 |
| G15 | 蜘蛛与雄鸡要在局后提交“有触发”或“无触发”，经裁判核对后才能结算。 | `postgame-checks.test.mjs`《postgame spider personal no-trigger: submit stays pending → genuine judge approval closes review without fake execution receipts》；同文件《postgame passive rooster: instance root accepts genuine personal submit/judge review → no synthetic use or stored public cache》；整局 `room-contracts.test.mjs`《G15 Spider no-trigger review is mandatory and player submission needs judge approval》 |
| G17 | 选手登记的击杀先待审，裁判批准后才计分；别的选手不能撤回或批准，归属不串。 | `playing-combat.test.mjs`《combat pending: own manual report may withdraw; other players cannot → source audit never becomes a real kill》；整局 `room-contracts.test.mjs`《G17 true kill player report → pending cannot score, approval is deduplicated in public settlement》 |
| G18 | 演示房经公开动作完整走完三局，不影响同一引擎里的真实房间。 | `demo/demo-views.test.mjs`《G18 demo public driver → three archived rounds including postgame checks and score previews》；`demo/demo-views-binding.test.mjs`《G18 targeted God ability settles under automatic binding without a stale target》；整局 `room-contracts.test.mjs`《G18 demo controller uses isolated public room actions without changing another real room》 |
| G19 | 铸币上限只给本人和裁判看，确认和归档以后也一样；本人改了数值要裁判重新核对，按旧版本核对被拒绝（用户约定：铸币上限）。 | `page-settlements.test.mjs`《optional coin cap remains owner/judge-only after confirmation and after archival; explicit settlement choices really run》；接口 `http-contracts.test.mjs`《G19/G20/G21 HTTP four views: hidden targets and private coin caps; changed fact needs new review》 |
| G20 | 选手和观战看不到别人的秘密目标、当前分数、上帝身份、私密说明和别人的铸币上限；本人看到的通知不含反弹层（用户约定：四视角）。 | `privacy.test.mjs`《privacy <动物>/<阶段>: all nonjudge pages hide current scores, God identity and private notes; judge retains them》；`notice-projection.test.mjs`《rabbit notice: actual declaration → receipt window and private viewer field contract》；接口 `http-contracts.test.mjs`《G19/G20/G21 HTTP four views: hidden targets and private coin caps; changed fact needs new review》 |
| G21 | 裁判看得到完整分数、上帝身份、私密说明和上帝的局后核对；进入结算后各视角看到同一份分数，铸币上限仍只给本人和裁判。 | `privacy.test.mjs`《privacy <动物>/<阶段>: revealed scores and frozen archive are the same for every viewer; coin caps remain private》；同文件《God panda review and God rooster check details stay private to the judge page》 |
| G22 | 共生声明只属于房间的上帝：辅助裁判不能冒充上帝提交，局后核对也不能冒充主体。 | `page-declarations.test.mjs`《原生与共生复制：本人填动物表单，裁判能更正/裁定，提交或撤回后同一清单更新》；`postgame-checks.test.mjs`《postgame ownership: foreign player, God host impersonation and player judge-review → atomic rejection》；接口 `http-contracts.test.mjs`《G22 HTTP helper judge cannot impersonate God owner to declare borrowed ability》 |
| G23 | 归档的局在后面的登记、结算和重载后保持原结果；更正名次后提前完赛或自动完赛，也只读冻结的名次、分数和上帝结果（用户约定：归档不可重算）。 | `settlement-authority-guards.test.mjs`《G23/G24 corrected placements → next-round finish_match and reload preserve frozen ranks, scores and God》；同文件《G23/G24 last planned round corrected placements → automatic finished and reload preserve frozen results》；`settlement.test.mjs`《confirmation before the planned last round resets only live inputs and enters the real next draft; prior archive stays byte-identical》；整局 `room.test.mjs`《G23/G24 public draft → settlement → archive remains immutable in next game》 |
| G24 | 准备结算 → 预览 → 确认，同一确认只归档一次；缺证或冲突时不能准备、快捷结算、确认或加赛，补证后恢复。 | `settlement-authority-guards.test.mjs`《G24/A22 missing declared tribe counts cannot prepare or archive; full facts restore exact scores》；`settlement.test.mjs`《the same authenticated confirmation operation replays without another archive or any derivation》；内核 `lifecycle.test.mjs`《G14/G24 pending supplemental fact → preparation allowed, archive confirmation and overtime blocked until review》 |
| G26 | 采集只有伴侣上传与采集对账两种能力；已删除的分领域命令和能力名一律拒绝，不写入、不推导（用户裁定 2026-11-10）。 | `ingest-capability-guards.test.mjs`《G26 采集只有 companion 与 reconcile 两种能力；已删除的分领域命令和能力名 403，不写入、不推导》 |
| G27 | 读取公开房间不改动存储；每次读到的是调用方自己的副本，与存储和别的读取不共享对象。 | `public-read-guards.test.mjs`《G27 公开读取不复制也不改动存储房间；每次输出是调用方自己的可写副本，与存储和其他读取不共享任何对象》 |
| G28 | 被河豚炸出局的雄鸡，之后的首杀不触发“仁”，局后核对按“无触发”结清；爆炸前的首杀照常触发（用户决定 2026-11-10）。 | `puffer-blast-windows.test.mjs`《G28 rooster eliminated by the blast: a later real first kill does not trigger 仁, and the no-trigger check settles》；同文件《G28 counter-case: a real first kill before the blast still triggers 仁 and needs a with-trigger check》；同文件《G28 a pending report of a real kill after the blast does not hold the no-trigger check open》 |

伴侣采集的真实证据经房间接纳后产生该动物的实际分数。缺证不当作零，人工更正优先。测试都在 `facts/` 子目录：

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| I05 | 狮子：首局真实共生绑定后，封印的招募榜决定存活末位的裁决对象。 | `ingest-animal-special-evidence.test.mjs`《采集 lion：首局真实共生绑定后，封印招募榜决定存活末位裁决对象》 |
| I06–I08 | 大象、鼠鼠、小鹿：伴侣采到的实际名次产生庇护、互换和采用的分数。 | `ingest-animal-evidence.test.mjs`《采集 <动物>：真实封印证据进入旧引擎事实池后产生实际规则分数》 |
| I09 | 鼬鼠：真实完赛后亚军的死亡证据推出终局，窃取产生双方加减一分。 | `ingest-animal-special-evidence.test.mjs`《采集 weasel：真实完赛后亚军死亡证据推导终局，窃取实际产生双方加减一分》 |
| I10 | 鹦鹉：复制猫头鹰后，伴侣采到的战果产生复制来源的双方半分。 | `ingest-animal-special-evidence.test.mjs`《采集 parrot：真实复制猫头鹰grant后，伴侣实际战果产生复制来源的双方半分》 |
| I11–I12 | 猫、兔子：实际的升本事实参与本回合的限制判定。 | `ingest-animal-evidence.test.mjs`《采集 <动物>：实际酒馆升级事实参与本回合限制判定》 |
| I13 | 狐狸：战斗开始时的实际对位决定限制对象，而不是声明的目标。 | `ingest-animal-evidence.test.mjs`《采集 fox：战斗开始实际对位证据决定魅惑对象而不是声明目标》 |
| I14 | 臭鼬：伴侣名次支持小鹿得分，反弹真实反转并拿一半收益。 | `ingest-animal-evidence.test.mjs`《采集 skunk：伴侣名次支持原生小鹿积分，反弹真实反转并取得一半收益》 |
| I15 | 蝮蛇：真实时点的原榜名次与裁判的目标确认一起形成扣分。 | `ingest-animal-evidence.test.mjs`《采集 viper：真实时点原榜所记名次事实与人工目标确认共同形成毒液扣分》 |
| I16 | 猴子：首局上帝赛前竞猜八人，伴侣采到的真实名次逐人命中加八分。 | `ingest-animal-special-evidence.test.mjs`《采集 monkey：首局God合法赛前八人竞猜，伴侣真实名次逐人命中加八分》 |
| I17 | 苍鹰：伴侣采到的开局初始护甲决定实际受限的人。 | `ingest-animal-evidence.test.mjs`《采集 goshawk：伴侣原子开场初甲决定真实受限对象》 |
| I18、I19、I26 | 白狼、蜘蛛、火烈鸟：同一来源的致死战果和下一回合的榜单都齐了，才产生准确的击杀技能分。 | `ingest-animal-evidence.test.mjs`《采集 <动物>：同源真实致死战果与次轮榜闭合后产生精确击杀技能分》 |
| I20 | 鸳鸯：伴侣采到七、八名后触发苦命奖励，两人平分。 | `ingest-animal-evidence.test.mjs`《采集 mandarin-duck：伴侣七八名真实触发苦命奖励及两人平分》 |
| I21 | 熊猫：伴侣采到的最终名次决定具体加减分。 | `ingest-animal-evidence.test.mjs`《采集 panda：伴侣最终名次决定团宠的具体加减分》 |
| I22 | 刺猬：采到的实际损失达到十点时，伤害来源扣一分。 | `ingest-animal-evidence.test.mjs`《采集 hedgehog：真实损失达十点使实际伤害来源扣一分》 |
| I23 | 孔雀：可信卡表与双方真实开战阵容的种族数量使双方各加一分。 | `ingest-animal-evidence.test.mjs`《采集 peacock：可信目录与真实双方开战阵容计数使开屏双方各加一分》 |
| I24 | 猫头鹰：夜间真实战胜对手，双方各加半分。 | `ingest-animal-evidence.test.mjs`《采集 owl：实际夜间战胜对手使双方各加半分》 |
| I25 | 雄鸡：伴侣采到的终局名次触发未夺冠的“信”扣分。 | `ingest-animal-evidence.test.mjs`《采集 rooster：伴侣终局名次真实触发未夺冠的信扣分》 |
| I27 | 河豚：真实死亡和死后下一招募榜推出爆炸顺序，不依赖旧缓存或击杀归属。 | `ingest-animal-evidence.test.mjs`《采集 pufferfish：真实死亡和下一招募原榜推导爆炸顺序，不依赖旧缓存或击杀归属》 |
| I28 | 狗：开场有被击杀的危险、保护情况和非致死战果都齐了，存活加一分。 | `ingest-animal-evidence.test.mjs`《采集 dog：真实开场危险与保护和非致死战果闭合后苟活加一分》 |
| I29 | 熊、乌龟、穿山甲、锦鲤：自动生效或服务器锁骰，不伪造采集证据，规则结果照样验证。 | `ingest-animal-special-evidence.test.mjs`《采集自动能力组 bear/turtle/pangolin/koi：真实免疫、护甲、禁怪与服务器锁骰结果》 |
| I30 | 蝮蛇裁判优先：可信榜单的第 2 名是 A，裁判确认是 B 时仍由 B 扣 2 分，两份记录都保留（用户约定 2026-11-08）。 | `ingest-animal-evidence.test.mjs`《采集 viper 裁判优先：可信榜单第二名为A，裁判确认第三名B后仍由B扣二分》 |

房间给每个视角的登记清单（页面照清单画表单）：

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| W02 | 本人更正已接受的声明、裁判裁定声明都带着打开时的版本；版本过期被拒绝，记录不变。 | `pregame.test.mjs`《owner revisions revalidate exact schema and counts, append original audit, reject stale revision without state changes》；同文件《manual resolve changes advance both declaration versions; stale client edits are rejected atomically and current edits remain valid》 |
| W03 | 上帝席位移交给已进房的另一位裁判后，只有接手的裁判能提交共生声明，原裁判提交被拒绝。 | `page-declarations.test.mjs`《上帝席位移交给已进房的另一位裁判后，只有接手的裁判拿到并能提交共生声明，原裁判提交被拒绝》 |
| W04 | 苍鹰的八人初始护甲只由本人代报，裁判按同一版本核实；别人不能冒充核实。 | `page-observations.test.mjs`《初甲仅本人可代报，裁判按版本核实；黑赐窗口可补录单回合或真实累计值》；`playing-facts.test.mjs`《real hawk owner submits pending physical measurement, judge accepts the same version and wrong owner cannot impersonate reviewer》 |
| W05 | 狩猎、投毒的选手登记对声明目标的击杀，等裁判核对；旁人看不到这份登记。 | `page-battles.test.mjs`《击杀、战报、伤害表单照清单提交；只披露本人登记和允许公开的物理事件》 |
| W06 | 裁判登记关键战斗后成为公开的物理事件，可以更正；必填项没填，页面不提交。 | `page-battles.test.mjs`《击杀、战报、伤害表单照清单提交；只披露本人登记和允许公开的物理事件》；`playing-combat.test.mjs`《playing combat: judge physical registration and correction → one derivation, shared event, original audit》；页面 `schema-form.test.mjs`《clock contract: nested inputs exclude fixed coordinates, preserve the focused draft on identical refresh and validate before send》 |
| W07 | 提前终局：有完整的八人结果时裁判才看到确认项，确认后可撤回；选手提交被拒绝。 | `page-reviews.test.mjs`《early end requires eight original results and an explicit confirmation before a reversible judge decision is shown》；`postgame-decisions.test.mjs`《early end cannot be guessed from incomplete declarations, wrong digest, or an unconfirmed boolean》 |
| W08 | 补充事实：选手提交、更正、撤回，裁判核对；核对前旁人看不到；裁判没有提交表单。 | `page-settlements.test.mjs`《supplement submission → private review → public approved fact; edit and withdrawal change only the current version》；`postgame-decisions.test.mjs`《supplement replay skips derivation; stale versions, ownership forgery and wrong phase roll back every record》 |
| W09 | 裁判的事实登记表单由服务端事实定义生成，可登记、更正、撤回；选手和观战没有。页面按定义画出各种字段并保持取值类型。 | `page-facts.test.mjs`《裁判按本局清单登记、更正和撤回实际回合；本人和旁观者没有裁判表单》；页面 `schema-form.test.mjs`《generic nested controls: ordered rows, a unique multi-choice and per-player numbers preserve their JSON types》 |
| W10 | 狮子生效回合的八人榜由裁判补录，残缺或回合不对的榜被拒绝；存活末位由榜单自动确定。 | `page-observations.test.mjs`《按实际声明给裁判表单：登记榜单、实际配对、命中目标及两种能力共用的资源，随后按当前版本更正》；`playing-facts.test.mjs`《lion partial/wrong-turn boards and future clock are rejected before commit》 |
| W11 | 击杀类技能整局无触发时，本人申报一个有限范围，裁判批准或退回，也可以直接核对；旁人看不到。 | `page-reviews.test.mjs`《postgame: actual owner attests to a finite range, judge approves or returns, outsiders never receive the claim》；`postgame-checks.test.mjs`《postgame judge direct attestation: explicit no-trigger confirmation → approved original check and source-bound finite coverage history》 |
| W12 | 视角：裁判、选手、观战各看自己该看的；上帝选角、借用的动物和共生对象只在裁判页出现，被共生的选手只知道是否已绑定。 | `page-setup.test.mjs`《上帝选角对主、辅裁判开放；完成申报后锁定，不向选手或观战者泄露候选、借用或共生声明》；`page-playing-symbiosis.test.mjs`《对局中所有视角只知道共生是否已绑定；被共生者和观战者都看不到共生对象，裁判可见》；页面 `room-pregame.test.mjs`《pregame <视角>: roster and preparation work follow only this viewer's page》；页面 `room-symbiosis-status.test.mjs`《playing player: the God panel says only whether the binding exists, and that its target stays private until settlement》 |
| W13 | 裁判可以把已接受的声明退回，本人随后可以重新声明；撤回复制时连带撤回它授予的使用；上帝声明只有当前上帝能撤回。 | `page-declarations.test.mjs`《原生与共生复制：本人填动物表单，裁判能更正/裁定，提交或撤回后同一清单更新》；`pregame.test.mjs`《copy approval grants an independent active use; withdrawing copy retires its dependent records but never synthesizes a passive》 |
| W15 | 无伴侣时推导缺的事实只对裁判列为补证项，带好对应的登记入口；照补证项登记后列表清空，才能进入结算。 | `page-evidence-needs.test.mjs`《无伴侣时推导缺的事实只对裁判列为补证项；照补证项登记后列表清空，局后才能进入结算》 |
| W16 | 刺猬是被动动物，没有声明：本人登记谁对自己造成多少伤害，裁判核对、更正或撤回，无关选手没有入口；上帝借来的刺猬由裁判登记；原生、复制、共生同时能登记时必须写明是谁的。 | `page-battles.test.mjs`《击杀、战报、伤害表单照清单提交；只披露本人登记和允许公开的物理事件》；`playing-combat.test.mjs`《God passive dog/rooster/hedgehog: real bound grant without a use → judge writes physical measurements, never pseudo declarations》；同文件《passive native/copy/God choices: ambiguous eligible grants require explicit owner; selected God stays judge-only》 |

## 接口（`src/test/server/http/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| G25 | 可用动物池至少 15 只（三局顺序选禁要 6 禁、8 选、1 个上帝），互不重复且都合法，否则引擎和服务启动报错。 | `room-options-guards.test.mjs`《G25 可用动物池少于15只、重复或含非法身份时引擎启动报错，合法的15只池可以建房》；同文件《G25 服务配置的可用动物池不足15只时服务启动失败》 |

## 采集（`src/test/server/ingest/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| I01 | 无效或已撤销的设备凭证不能上传，确认序号和原始证据都不变。 | `ingest-upload-contracts.test.mjs`《ingest-v2 upload authentication: invalid/revoked session → no acknowledgement, cursor or raw evidence is changed》 |
| I02 | 同一份上传重试只保存一次，确认序号不重复推进。 | `ingest-upload-contracts.test.mjs`《ingest-v2 duplicate upload: exact retry → same acknowledgement and one persisted event, no reducer replay》；`storage-continuity.properties.test.mjs`《storage property: any chunking, duplication or reordering of the same observations stores the same observations》 |
| I03 | 乱序上传不越过缺口，补齐后按原始序号接纳；缺一帧一定显示缺口。 | `ingest-upload-contracts.test.mjs`《ingest-v2 out-of-order arrival: gap is not acknowledged → contiguous resend advances latest cursor without losing raw order》；`storage-continuity.properties.test.mjs`《storage property: a missing frame always shows a gap》 |
| I04 | 非法的帧、事件或字段整份拒绝，不妨碍之后的合法上传。 | `ingest-upload-contracts.test.mjs`《ingest-v2 invalid payload: bad frame/event/prototype keys or an older protocol → rejected atomically; later valid observation still commits》 |

## 页面（`src/test/web/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| W17 | 页面只按服务器给的清单画登记卡片：分组、能否填写都照清单，提交时发出清单里的命令；回包丢失不自动重发，手动重试沿用原操作编号和版本。 | `room-registrations.test.mjs`《<种类>: real cards follow the supplied status and command》；`room-state.test.mjs`《未获回包的登记不自动重发，手动重试保留原操作和版本；409 只重新读取》 |

## 回放（`src/test/server/replay/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| R01 | 机器人整局样本的期望分数是冻结的，回放只核对、不重新生成；34 只动物和每种交互策略都要真的触发过。 | `replay.test.mjs`《frozen expected scores are checked, not regenerated from the replay outcome》；同文件《coverage requires actual triggers for all 34 animals and every loaded interaction policy value》 |

## 整局（`src/test/server/smoke/`）

| 编号 | 行为 | 证明它的测试 |
|---|---|---|
| S01 | 起真实服务，从建房走到完赛：入座、抽签、选禁、赛前、对局、局后、结算、完赛，每一步都经页面完成。 | `room-lobby.test.mjs`《room lobby: an unseated signed-in player takes the last seat; a spectator sees them and the judge starts the draw》；`room-draw.test.mjs`《first draw: revelation enables a personal receipt and an offline proxy receipt before a normal advance to pregame》；`room-draft.test.mjs`《second game: three ordered locks and five personal ready receipts let the judge advance to pregame》；`room-pregame.test.mjs`《pregame: a judge chooses a legal ability, seated players declare and acknowledge, then a normal start reaches playing》；`room-playing.test.mjs`《playing: the seated player submits a physical placement through the UI; a spectator sees the accepted result》；`room-postgame.test.mjs`《postgame: personal attestation and judge approval unlock the ordinary settlement button, not an implicit waiver》；`room-settlement.test.mjs`《settlement: the judge adjusts one score in the real form, archives once and reopens the identical frozen result》；`room-finished.test.mjs`《finished: reopen the archived result; inspecting or cancelling overtime never writes, confirming adds exactly one game》 |
