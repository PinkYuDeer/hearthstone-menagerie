# 阶段 04 对局中的登记与执行

目标：新命令层能完成对局中的全部登记、通知与执行；新引擎不再读旧代码留下的缓存字段。按 README 第 6 节的统一做法执行。

## 前置

- [x] 阶段 03 已完成（`d4e615d6`；开工工作区干净，与远端一致）。

## 任务

- [x] **任务 1. 事实读取器改读记录**（先做，后面的任务依赖它）
  - 结果：`acbb6bf8`；新增38项定向全过，默认1615/1962、347失败与首次固定名单逐项重合，smoke1/17（其余16同属固定名单），无新增失败/取消/跳过；五静态及独审复审通过。
  - 改动范围：`src/main/server/engine/rules/adapters/fact-readers/`、`rules/facts/` 中读旧缓存字段的文件（包括 `legacy-timing.mjs`、`facts/elimination-round.mjs`、读 `pufferfish*` 字段的读取器）；对应规则测试。
  - 编排补充范围（2026-11-08）：任务 1 包含盘点旧读取器清单中本次规则推导的记录适配器：`constraint-targets`、`room-timeline`、`room-records`、`room-score-inputs`、`review-queue`、`preparation-inputs`、`symbiosis-entry`、`manual-facts` 与 `kernel/timeline` 的机械去旧字段接线，以及 `room/command.mjs` 去旧榜注入桥；`scripts/dev/rules/archive-reconstruction.mjs` 仅将已保存物理榜放入同名规范重建输入，不改写归档源或重算归档结果。旧 tournament/ingest producer 不改；新规则不再间接调用依赖旧 cache 的 helper，保原始人工记录与冻结档案。测量事实对应的 `animals/dog.mjs`、`hedgehog.mjs`、`rooster.mjs` 仅删除旧 trigger/threshold/eligibility 回退；`coverage-requests`、`obligation-reviews` 的物理证据资格桥（必要时新增规则内共享 `coverage-records`）随任务 1 一起切断旧读取；`kernel/derive.mjs` 仅传递已经构造的 facts/instances 供资格检查，不增加推导阶段。通知/收条/执行的适配器与 `kernel/execution-requests` 归任务 3，任务 2 只登记记录；对应测试各随任务，不并行启动后续任务。
  - 做法：按盘点附件最后一节“旧读取器”的清单，逐个改为读记录：战斗记录、规则事实、`physicalRankings`。改完后 `legacy-timing.mjs` 没有调用方的，删除。
  - 完成标准：`git grep -n "pufferfish\(Ended\|Automatic\|PreRankings\|PlayerId\)" -- src/main/server/engine/rules` 为空；规则测试全部通过。
  - 旧引擎不写 `physicalRankings` 等新记录，所以改完后默认（旧引擎）全量里可能有测试失败。把这些测试逐个列进“结果”，称为“旧引擎已知失败”。不为它们修改旧代码，也不改这些测试；它们必须在阶段 07 结束前于新层通过。从这里起到阶段 07，“默认全量通过”指除“旧引擎已知失败”以外全部通过，而且这份名单不能再增加。
  - 门槛首轮（修复前）：新增36项定向全过，lint/source/imports通过；默认全量1503/1960、457失败，smoke1/17。首轮修复仅迁纯规则夹具中的旧榜、旧声明测量/目标/trigger与兼容查询为规范物理记录（保持原数值/身份/更正/冲突断言），并修本阶段确证实现缺陷；真实旧Engine调用失败一次固定名单、原测试/旧producer不改，不加旧cache fallback。
  - 门槛修 2 前：修 1 全量 1613/1961、348 失败，比首轮减少 109；347 项与首次固定旧Engine名单完全一致，仅雄鸡参与冲突夹具把对手测量写成本人死亡，连带另一义务。仅修该物理坐标，保低阈值无关/达阈值冲突断言，并完成独审原证指纹缺口回归与最终静态/全量，不扩大豁免。
  - 提交：`refactor(rules): 事实读取器只读记录`。

- [x] **任务 2. 登记命令**
  - 结果：`d85a04a6`；房间196/196，默认1645/1992（347固定旧Engine失败、无新增），smoke1/17（其余同名单）；五静态及两项P2限定复审通过，0取消/跳过。
  - 改动范围：新增 `room/commands/playing.mjs`（超过 800 行时拆为 `playing-combat.mjs`、`playing-facts.mjs`）；对应测试。
  - 编排补充范围（2026-11-08）：登记动作数量较多，预先按不重叠职责拆为 `playing.mjs`（名次/淘汰/绑定及组合导出）、`playing-facts.mjs`（通用事实与动物物理测量）、`playing-combat.mjs`（战斗/伤害原记录）；准许 `room/command.mjs` 默认注册及所需真实记录叶白名单接线，`room/projection.mjs` 仅补绑定门禁需要的本次物理淘汰三态，`facts/placement-final.mjs` 仅从已记录七个出局位投影唯一存活者第一名（不回填物理榜、不恢复 autoWinnerId），不读写旧派生状态。分组仍属于任务 2 同一交付物/提交；任务 3 接协作投影，不提前写。
  - 内容：战斗记录系列、`record_rule_fact`、技能战斗系列、臭鼬伤害系列、`set_elimination_round`、`rank`（只写 `physicalRankings`）、`bind_god`（只写 `god.manualBinding`）、狐狸、狮子、苍鹰的登记。
  - 首轮独审修复前：名次4/4、测量11/11、战斗13/13；确证专用 rank/淘汰更正未退役同坐标旧通用人工事实，表面成功但投影仍用旧值。仅在同一事务退役该坐标旧人工事实、追加真实更正历史及原始 ownership（含明确清空），不改人工优先、不写投影；新增通用→专用更正/清空回归先红后绿。另确证无伪 skills[] 的共生被动无法登记，限定来源解析选择已有原生/复制/共生合法 grant、歧义拒绝、玩家不可冒充 God，不造被动申请；同轮红绿修复。
  - 完整门槛修复前：房间196/196、五静态通过，默认1644/1992、348失败，其中347项为固定旧Engine名单；唯一新增纯规则缺位夹具恰为七个完整出局位，现按已确认唯一存活者规则可推冠军。仅迁为缺第二名且冠军已登记的真实缺位输入，保缺证阻塞/无最终分数断言，不改guard、不扩名单。
  - 河豚只用真实死亡和死亡后下一回合招募榜；旧的 `record_pufferfish_order` 不搬。
  - 任务 2 验证：房间196/196，默认1645/1992（347项固定旧Engine失败、extra=0），smoke1/17（其余16同名单），0取消/跳过；五静态与两项P2限定复审通过。新入口1589/1992、403失败，尚未完成执行通知/后续推进，不计全绿。
  - 提交：`feat(room): 对局登记命令`。

- [x] **任务 3. 执行与通知**
  - 结果：`9a5dcbfa`；房间测试212/212通过，默认全量1694/2041通过，其余347项均为固定旧引擎失败；五项静态检查和独立审核通过，无新增失败、取消或跳过。
  - 改动范围：`room/commands/playing.mjs`（协作执行部分）、`room/projection.mjs`、`room/public-room.mjs`（技能公开状态）；对应测试。
  - 补充范围：`playing-execution.mjs`、`command.mjs`、规则执行事实/证据/事件适配器和 `execution-requests.mjs`，用于真实事件接线并删除旧完成状态读取。
  - 补充范围：规则通知/执行/房间状态适配器、`coverage-records.mjs`、`coverage-requests.mjs`、`termination.mjs`、`mandarin-duck.mjs` 和执行内核/管线，仅输出同次已计算的状态与绑定，不改计分顺序。
  - 补充范围：旧收条转换器移至 `scripts/dev/rules/legacy-obligations.mjs`，规则入口和评估脚本调整导入、对应测试保留原行为；运行时不调用转换器、不迁移保存数据。
  - 内容：协作执行与确认（`complete_skill_collaboration` 等）、兔子通知窗口（由写入游戏回合事实的命令更新）。
  - 狐狸、苍鹰、狮子的通知和执行状态都从这一次推导结果投影，不按请求逐个重新计算。
  - 补全阶段 01 留下的 `null`：技能公开状态的每个枚举值都由投影给出。某个值推导不出来：停止并报告。
  - 义务代际按 README 第 4 节第 13 条由执行器追加。
  - 门槛首轮修复前：新增命令10/10、执行事实10/10、状态15/15，lint/source/imports通过；房间205/206、默认1632/2018、386失败（含旧模块导出错误吞掉原用例）。首修仅迁旧差分API/名单常量/无绑定收条/旧God状态夹具为规范事件与同次投影，保持原行为与用例数量；旧Engine固定名单不扩大，确认真实实现缺口另补精准回归。
  - 审核修复：时点、鸳鸯和共生熊等占位改读同次推导；覆盖需求补齐所有者可见性与严格字段，未知状态不伪造，复查通过。
  - 门槛修 2 前：修 1 默认1681/2040、359失败，减少27项；347项全部固定旧Engine失败，新增仅12项旧公开null占位断言（6隐私bindingNotRequired、6覆盖候选对拍）和一个测试未用参数lint。仅将已补投影的精确契约改为boolean/已知数组，不放宽隐私/逐字段比较，修unused参数；首轮占位缺口限定复审继续核证。
  - 分数回归：28个原有动物/内核测试文件逐字未改；隔离提交与当前工作区均725项、717通过、8项相同既有失败，0取消/跳过，计分断言保持不变。
  - 提交：`feat(room): 协作执行与通知投影`。

## 验收

- [x] 表 C 的对局内前置已通过；126项房间守护测试通过绑定和登记后停在下一阶段的 `finish_game`，演示用例仍有既有前置问题，均未计为整条通过。
- [x] 新规则和房间层已改读规范记录；同名技能状态仅由本次推导组装公开视图，旧字段拒绝与隐私过滤保留。
- [x] 默认全量除固定旧引擎失败外通过，五项静态检查和独立审核通过；代码已提交，随本页收尾一同 push。

## 结果

- 2026-11-08完成：事实读取器 `acbb6bf8`、登记命令 `d85a04a6`、执行与通知 `9a5dcbfa`；仍未部署、未改主站。
- 事实和测量改读物理记录；人工更正、清空、来源、撤回与历史保留，旧规则缓存和协作差分不再产生事实或收条。
- 实际投递、个人知晓、全员知悉、执行和附件绑定当前义务代际；真实多受众分批确认验证通过，不提前产生全组完成或反射奖励。
- 技能枚举、兔子窗口、时点名单、鸳鸯关系、熊保护和覆盖需求由同次推导给出；四视角权限和未知状态回归通过。
- 最终房间测试212/212、五项静态检查和独立审核通过；默认全量1694/2041通过，剩余347项与固定旧引擎失败名单完全一致，无新增失败、取消或跳过，14.227秒。
- 冒烟测试1/17通过，其余16项属于同一固定旧引擎名单，不计通过；名单逐项保留在本页附录，阶段07前必须在新层通过。
- 新入口1638/2041通过，403项失败：338项停在下一阶段完赛动作，62项为旧选禁夹具，2项为旧场景赋值，1项为演示先申报后换角；均未冒称成功。
- 固定旧引擎失败名单中已在新层通过：0/347；当前主要被首局完赛前置阻断，下一阶段继续核对，名单不扩大。
- 28份原有动物/内核测试字节与断言未改，改动前后均725项、717通过、8项相同既有失败；独立校验通过，日志保存在共享工作目录。
- 表C的126项房间用例已通过本阶段绑定和登记，尚未走完后续执行/结算断言；3项备份和1项隔离演示通过，另1项演示前置待阶段07处理。

## 旧引擎已知失败（任务 1 一次固定）

此清单固定为首次全量中的 347 项真实旧 `TournamentEngine` 调用失败；后续阶段不得扩大，不能计为通过，阶段 07 结束前须在新层通过。纯规则/脚本夹具不在豁免内，原 guard、旧生产者及这些用例不为此清单改写。以用例名匹配，行号仅首次日志定位。

固定键 SHA-256：`7ab63aa05a6fbe497a30e32e404b54ab9e7f22b4909d639c8dd532e4ae54c7d6`。

<details>
<summary>server/animal-sources.test.mjs — 84 项</summary>

来源：[animal-sources.test.mjs](<../../../../src/test/server/animal-sources.test.mjs>)

- A01-1 lion/native: catalog trigger → public settlement score
- A01-2 lion/copy: catalog trigger → public settlement score
- A01-3 lion/god: catalog trigger → public settlement score
- A02-1 elephant/native: catalog trigger → public settlement score
- A02-2 elephant/copy: catalog trigger → public settlement score
- A02-3 elephant/god: catalog trigger → public settlement score
- A03-1 mouse/native: catalog trigger → public settlement score
- A03-2 mouse/copy: catalog trigger → public settlement score
- A03-3 mouse/god: catalog trigger → public settlement score
- A04-1 deer/native: catalog trigger → public settlement score
- A04-2 deer/copy: catalog trigger → public settlement score
- A04-3 deer/god: catalog trigger → public settlement score
- A05-1 turtle/native: catalog trigger → public settlement score
- A05-2 turtle/copy: catalog trigger → public settlement score
- A05-3 turtle/god: catalog trigger → public settlement score
- A06-1 weasel/native: catalog trigger → public settlement score
- A06-2 weasel/copy: catalog trigger → public settlement score
- A06-3 weasel/god: catalog trigger → public settlement score
- A07-1 parrot/native: catalog trigger → public settlement score
- A07-2 parrot/copy: catalog trigger → public settlement score
- A07-3 parrot/god: catalog trigger → public settlement score
- A08-1 cat/native: catalog trigger → public settlement score
- A08-2 cat/copy: catalog trigger → public settlement score
- A08-3 cat/god: catalog trigger → public settlement score
- A09-1 rabbit/native: catalog trigger → public settlement score
- A09-2 rabbit/copy: catalog trigger → public settlement score
- A09-3 rabbit/god: catalog trigger → public settlement score
- A10-1 fox/native: catalog trigger → public settlement score
- A10-2 fox/copy: catalog trigger → public settlement score
- A10-3 fox/god: catalog trigger → public settlement score
- A11-1 bear/native: catalog trigger → public settlement score
- A11-2 bear/copy: catalog trigger → public settlement score
- A11-3 bear/god: catalog trigger → public settlement score
- A12-1 skunk/native: catalog trigger → public settlement score
- A12-2 skunk/copy: catalog trigger → public settlement score
- A12-3 skunk/god: catalog trigger → public settlement score
- A13-1 viper/native: catalog trigger → public settlement score
- A13-2 viper/copy: catalog trigger → public settlement score
- A13-3 viper/god: catalog trigger → public settlement score
- A14-1 monkey/native: catalog trigger → public settlement score
- A14-2 monkey/copy: catalog trigger → public settlement score
- A14-3 monkey/god: catalog trigger → public settlement score
- A15-1 pangolin/native: catalog trigger → public settlement score
- A15-2 pangolin/copy: catalog trigger → public settlement score
- A15-3 pangolin/god: catalog trigger → public settlement score
- A16-1 goshawk/native: catalog trigger → public settlement score
- A16-2 goshawk/copy: catalog trigger → public settlement score
- A16-3 goshawk/god: catalog trigger → public settlement score
- A17-1 wolf/native: catalog trigger → public settlement score
- A17-2 wolf/copy: catalog trigger → public settlement score
- A17-3 wolf/god: catalog trigger → public settlement score
- A18-1 spider/native: catalog trigger → public settlement score
- A18-2 spider/copy: catalog trigger → public settlement score
- A18-3 spider/god: catalog trigger → public settlement score
- A19-1 mandarin-duck/native: catalog trigger → public settlement score
- A19-2 mandarin-duck/copy: catalog trigger → public settlement score
- A19-3 mandarin-duck/god: catalog trigger → public settlement score
- A20-1 panda/native: catalog trigger → public settlement score
- A20-2 panda/copy: catalog trigger → public settlement score
- A20-3 panda/god: catalog trigger → public settlement score
- A21-1 hedgehog/native: catalog trigger → public settlement score
- A21-2 hedgehog/copy: catalog trigger → public settlement score
- A21-3 hedgehog/god: catalog trigger → public settlement score
- A22-1 peacock/native: catalog trigger → public settlement score
- A22-2 peacock/copy: catalog trigger → public settlement score
- A22-3 peacock/god: catalog trigger → public settlement score
- A23-1 owl/native: catalog trigger → public settlement score
- A23-2 owl/copy: catalog trigger → public settlement score
- A23-3 owl/god: catalog trigger → public settlement score
- A24-1 rooster/native: catalog trigger → public settlement score
- A24-2 rooster/copy: catalog trigger → public settlement score
- A24-3 rooster/god: catalog trigger → public settlement score
- A25-1 flamingo/native: catalog trigger → public settlement score
- A25-2 flamingo/copy: catalog trigger → public settlement score
- A25-3 flamingo/god: catalog trigger → public settlement score
- A26-1 pufferfish/native: catalog trigger → public settlement score
- A26-2 pufferfish/copy: catalog trigger → public settlement score
- A26-3 pufferfish/god: catalog trigger → public settlement score
- A27-1 dog/native: catalog trigger → public settlement score
- A27-2 dog/copy: catalog trigger → public settlement score
- A27-3 dog/god: catalog trigger → public settlement score
- A28-1 koi/native: catalog trigger → public settlement score
- A28-2 koi/copy: catalog trigger → public settlement score
- A28-3 koi/god: catalog trigger → public settlement score

</details>

<details>
<summary>server/demo-views.test.mjs — 1 项</summary>

来源：[demo-views.test.mjs](<../../../../src/test/server/demo-views.test.mjs>)

- G18 demo public driver → three archived rounds including postgame checks and score previews

</details>

<details>
<summary>server/duck-sharing-guards.test.mjs — 8 项</summary>

来源：[duck-sharing-guards.test.mjs](<../../../../src/test/server/duck-sharing-guards.test.mjs>)

- G03-1 K1 public example 1: skunk10 reflects duck4 → both 13/4
- G03-2 K1 public example 2: skunk1 reflects duck9 → both10
- G03-3 K1 public example 3: skunk10 reflects itself with duck4 → both10
- G03-4 K1 public example 4: skunk1 reflects itself with duck9 → both1
- G03-5 K1 public example 5: outside skunk reflects duck9 with partner1 → pair9, outside reward2
- G03-6 K1 public example 6: skunk10 reflects duck4 with copied partner1 → all25/6
- G03-7 K1 public reflected turtle: each pass applies its own armor → skunk19/4, turtle35/8
- G03-8 K1 public bear member: remove immune member before both means → pair13/4, bear1

</details>

<details>
<summary>animals/deer.test.mjs — 1 项</summary>

来源：[deer.test.mjs](<../../../../src/test/server/engine/rules/animals/deer.test.mjs>)

- deer 联动: public God declaration targets the future host → bound self link remains valid with zero delta

</details>

<details>
<summary>animals/owl.test.mjs — 1 项</summary>

来源：[owl.test.mjs](<../../../../src/test/server/engine/rules/animals/owl.test.mjs>)

- owl D6 public actions: approved night victory → terminal correction removes all-zero trace; restoration and reload retain original audit

</details>

<details>
<summary>animals/panda.test.mjs — 1 项</summary>

来源：[panda.test.mjs](<../../../../src/test/server/engine/rules/animals/panda.test.mjs>)

- panda 图鉴: public adjudicate and clear → adapter supplies current rulings without changing the native identity

</details>

<details>
<summary>animals/peacock.test.mjs — 1 项</summary>

来源：[peacock.test.mjs](<../../../../src/test/server/engine/rules/animals/peacock.test.mjs>)

- peacock D6 public actions: terminal correction and report replacement → scoring follows current facts and retains audit history

</details>

<details>
<summary>animals/pufferfish.test.mjs — 1 项</summary>

来源：[pufferfish.test.mjs](<../../../../src/test/server/engine/rules/animals/pufferfish.test.mjs>)

- puffer terminal projection: later bird reports are excluded while original private reports remain untouched

</details>

<details>
<summary>rules/courage-fact.test.mjs — 1 项</summary>

来源：[courage-fact.test.mjs](<../../../../src/test/server/engine/rules/courage-fact.test.mjs>)

- R1.5 courage coverage: old request verdict cannot certify a physical range; explicit generic confirmation can

</details>

<details>
<summary>rules/execution-obligations.test.mjs — 1 项</summary>

来源：[execution-obligations.test.mjs](<../../../../src/test/server/engine/rules/execution-obligations.test.mjs>)

- public native pregame request → derived review opens; approval → completes, without writing derived state to room

</details>

<details>
<summary>rules/fact-source-boundary.test.mjs — 2 项</summary>

来源：[fact-source-boundary.test.mjs](<../../../../src/test/server/engine/rules/fact-source-boundary.test.mjs>)

- R1.5 physical facts share coordinates across uses; moving a correction retires its previous coordinates
- R1.5 capacity storage: use identities do not duplicate a physical turn; withdrawal restores independent evidence

</details>

<details>
<summary>rules/fact-supplements.test.mjs — 3 项</summary>

来源：[fact-supplements.test.mjs](<../../../../src/test/server/engine/rules/fact-supplements.test.mjs>)

- R1.5 controlled supplement: public judge observation preserves original digest and expected result
- R1.5 gate supplement updates command revision; stale digest, external observations and invalid facts are rejected
- R1.5 saved sparse collaboration: fact supplementation cannot manufacture old notices or alter comparison expectations

</details>

<details>
<summary>rules/facts-timeline.test.mjs — 1 项</summary>

来源：[facts-timeline.test.mjs](<../../../../src/test/server/engine/rules/facts-timeline.test.mjs>)

- timeline pufferfish architecture §7: copied second blast → surviving chain never revives an earlier victim

</details>

<details>
<summary>rules/first-kill-facts.test.mjs — 1 项</summary>

来源：[first-kill-facts.test.mjs](<../../../../src/test/server/engine/rules/first-kill-facts.test.mjs>)

- bound courage public scoring: native report stays isolated from its parrot copy; approval reselects once while later review still blocks

</details>

<details>
<summary>rules/generic-animal-entry.test.mjs — 28 项</summary>

来源：[generic-animal-entry.test.mjs](<../../../../src/test/server/engine/rules/generic-animal-entry.test.mjs>)

- R1.5 bear: public declaration and generic physical facts → catalog effect
- R1.5 cat: public declaration and generic physical facts → catalog effect
- R1.5 deer: public declaration and generic physical facts → catalog effect
- R1.5 dog: public declaration and generic physical facts → catalog effect
- R1.5 elephant: public declaration and generic physical facts → catalog effect
- R1.5 flamingo: public declaration and generic physical facts → catalog effect
- R1.5 fox: public declaration and generic physical facts → catalog effect
- R1.5 goshawk: public declaration and generic physical facts → catalog effect
- R1.5 hedgehog: public declaration and generic physical facts → catalog effect
- R1.5 koi: public declaration and generic physical facts → catalog effect
- R1.5 mandarin-duck: public declaration and generic physical facts → catalog effect
- R1.5 monkey: public declaration and generic physical facts → catalog effect
- R1.5 mouse: public declaration and generic physical facts → catalog effect
- R1.5 owl: public declaration and generic physical facts → catalog effect
- R1.5 panda: public declaration and generic physical facts → catalog effect
- R1.5 pangolin: public declaration and generic physical facts → catalog effect
- R1.5 parrot: public declaration and generic physical facts → catalog effect
- R1.5 peacock: public declaration and generic physical facts → catalog effect
- R1.5 pufferfish: public declaration and generic physical facts → catalog effect
- R1.5 rabbit: public declaration and generic physical facts → catalog effect
- R1.5 rooster: public declaration and generic physical facts → catalog effect
- R1.5 skunk: public declaration and generic physical facts → catalog effect
- R1.5 spider: public declaration and generic physical facts → catalog effect
- R1.5 turtle: public declaration and generic physical facts → catalog effect
- R1.5 viper: public declaration and generic physical facts → catalog effect
- R1.5 weasel: public declaration and generic physical facts → catalog effect
- R1.5 wolf: public declaration and generic physical facts → catalog effect
- R1.5 lion: generic living leaderboard alone selects the last survivor

</details>

<details>
<summary>rules/ingest-affordability.test.mjs — 5 项</summary>

来源：[ingest-affordability.test.mjs](<../../../../src/test/server/engine/rules/ingest-affordability.test.mjs>)

- R1.5 升本资源自动来源：无需动物声明，按真实实体分类冻结，资源盈余不产生负缺口
- R1.5 升本资源证明：缺实体、伪造计数、错误边界及坏区间均不能推断是否可升本
- R1.5 饰品冻结：选择完成后读取同源连续资源，未完成、跨源和区间切换不能沿用旧开始值
- R1.5 升本资源更正：完整多源异值冲突，人工更正共享且撤回恢复，满本需明确观察
- R1.5 升本冻结反证：坏选择不能被过滤成没有饰品，已确认选项矛盾不能继续豁免

</details>

<details>
<summary>rules/ingest-battle-courage.test.mjs — 5 项</summary>

来源：[ingest-battle-courage.test.mjs](<../../../../src/test/server/engine/rules/ingest-battle-courage.test.mjs>)

- R1.5 开战生命与伤害：无雄鸡声明也读取真实双方开场和本人造成的实际损失，不在事实层判勇
- R1.5 开战生命：缺失、重复或错误对手的开场不能从招募状态、异源或事后开场补齐
- R1.5 开战生命证明：断流、错账号、缺区间和中途区间切换均不能关联；重复同值归一
- R1.5 开战生命矛盾：同源不同开场或跨源不同损失保留冲突，人工更正及撤回可追溯
- R1.5 部分开场或伤害：独立来源只有部分证明时仍保留矛盾，相互一致的半份证明不拼成完整

</details>

<details>
<summary>rules/ingest-battle-result.test.mjs — 7 项</summary>

来源：[ingest-battle-result.test.mjs](<../../../../src/test/server/engine/rules/ingest-battle-result.test.mjs>)

- R1.5 跨源开场：只用于发现矛盾，不能代替该来源缺失的战果
- R1.5 战果覆盖基础：明确幽灵仍保留战果，致死状态不从击杀记录缺席推断
- R1.5 自动战果：真实攻击事件加同源开场幽灵证明 → 无动物声明也得到通用胜负
- R1.5 自动战果：未观察攻击、无战斗与不可靠平局不产生胜负；明确双空场才产生平局
- R1.5 战果证明关联：不借预告、异源、异区间或中断前开场默认对手存活
- R1.5 自动战果：绑定型 partial 可用；异对位与矛盾结果冲突，人工撤回恢复冲突
- R1.5 部分战果：幽灵缺证不能掩盖已证实胜负的多源冲突

</details>

<details>
<summary>rules/ingest-combat-board.test.mjs — 12 项</summary>

来源：[ingest-combat-board.test.mjs](<../../../../src/test/server/engine/rules/ingest-combat-board.test.mjs>)

- R1.5 开场边界：损坏标签、冲突时间别名或已死本地主体均不能证明本人开战阵容
- R1.5 独立开场：实体编号不同的相同阵容一致，缺幽灵字段不反驳已知相同阵容
- R1.5 完整阵容别名：等价类型与区域编码一致，实际卡牌或完整性矛盾仍缺证
- R1.5 原子开战阵容：完整双空板无需目录即可观察，幽灵保留实际阵容且不镜像其本人
- R1.5 种族计数：无孔雀声明的通用阵容可查询任意集合；双种族与全种族每只仅计一次
- R1.5 人工阵容共享：幽灵原始阵容保留计数；直接更正计数优先，撤回恢复基础阵容推导
- R1.5 旧战报与通用阵容并存：人工审批优先，物理列表只返回一次且保留战报引用
- R1.5 阵容目录：精确验签目录提供真实种族与星级，输出不绑定动物声明或客户端静态缓存
- R1.5 同一封印目录变化：缺目录→补齐→撤销均重新派生；相同输入重放不增修订
- R1.5 阵容证明边界：半板不拼接，异区间和原始实体/位置冲突不补齐，客户端星级不能冒充目录
- card-data-v1：同帧日志种族与星级优先于静态目录，动态种族不附旧双种族
- card-data-v1：裸元数据不能冒充日志；原始未知值不回退，日志与自报值矛盾保留冲突

</details>

<details>
<summary>rules/ingest-damage.test.mjs — 5 项</summary>

来源：[ingest-damage.test.mjs](<../../../../src/test/server/engine/rules/ingest-damage.test.mjs>)

- R1.5 伤害自动来源：下一招募原子榜确认上一回合，金额只取真实战果，不从榜单相减
- R1.5 伤害闭合：缺新榜、非相邻回合、坏帧、异区间和中断不能把战果当最终伤害
- R1.5 伤害矛盾与更正：不同实际金额保留冲突，人工覆盖与撤回不丢原始证明
- R1.5 伤害归属：同一战斗的幽灵或对手反证阻塞双方，不能给已淘汰者分配损失
- R1.5 双视角伤害：真实双方独立闭合只计同一物理事件，未闭合金额矛盾仍需更正

</details>

<details>
<summary>rules/ingest-dark-gift-count.test.mjs — 9 项</summary>

来源：[ingest-dark-gift-count.test.mjs](<../../../../src/test/server/engine/rules/ingest-dark-gift-count.test.mjs>)

- R1.5 黑赐部分观察：已证实的次数下界不能被另一来源完整零值掩盖
- R1.5 黑赐选择自身矛盾：缺开始边界也不能隐藏主动归属或已确认选项冲突
- R1.5 黑赐时间缺证：过滤旧坏包不能把同choice的后续补报认成新回合使用
- R1.5 黑赐次数：无能力声明也按已完成的主动选择计数，重复元数据和累计按钮不重复计数
- R1.5 黑赐零次：只有同源完整招募到真实战果才能证明零；英雄技能与饰品发现不计主动黑赐
- R1.5 黑赐覆盖：未选完、来源不明、区间切换、拒收选择和采集中断都不证明完整次数
- R1.5 黑赐归属：跨回合重复选择不新增次数，主动与非主动归属或选项矛盾必须保留
- R1.5 黑赐跨源：分别闭合后比较次数，人工更正及撤回恢复自动冲突
- R1.5 黑赐完整窗口：重复开始帧不能绕过较早断流；坏选择不能在过滤后变成零次

</details>

<details>
<summary>rules/ingest-elimination.test.mjs — 8 项</summary>

来源：[ingest-elimination.test.mjs](<../../../../src/test/server/engine/rules/ingest-elimination.test.mjs>)

- R1.5 明确死亡证明：中间已知断流或缺区间不能确认，后续旧证明不新增死亡
- R1.5 死亡确认：有已知区间切换时不得跨区间复用结构化证明
- R1.5 死亡与存活证据冲突：同一招募开始既存活又死亡时不能挑一份定淘汰
- R1.5 淘汰回合：完整相邻招募榜确认上一回合死亡，旧尸体不重复死亡
- R1.5 淘汰回合：断流、跨来源/区间、隔回合与逆序榜不能补出死亡时间
- R1.5 明确淘汰证明：无最终名次也可确认历史死亡回合，不用观察回合代替
- R1.5 无战斗投降：本人网络日志确认实际回合，不补战果；他人退场或旧尸体不推时点
- R1.5 淘汰回合冲突及人工优先：独立死亡时间矛盾保留，更正撤回恢复自动来源

</details>

<details>
<summary>rules/ingest-facts.test.mjs — 10 项</summary>

来源：[ingest-facts.test.mjs](<../../../../src/test/server/engine/rules/ingest-facts.test.mjs>)

- R1.5 旧人工战斗与自动对位共存 → 人工优先，列表按物理坐标只出现一次
- R1.5 自动事实合并：同值多源去重、异值冲突；人工更正优先，撤回恢复自动事实
- R1.5 试运行隔离：新提取器抛错 → 保留原池与房间，旧采集仍登记真实狐狸目标
- R1.5 自动事实事务：重放不增修订、旧水位不覆盖；撤销来源清空；坏封印不写入
- R1.5 自动事实隐私：HTTP 四视角均不获得原始事实池或逐源证明
- R1.5 自动池恢复：旧派生缓存漏事实时，同一封印重提取且再次重放不增修订
- R1.5 自动对位：无需专用声明 → 招募预告与真实开场分别进入共享事实池
- R1.5 自动事实来源：缺幽灵证明、中断、错账号或观战 → 保留缺证；确证死亡 → 幽灵
- R1.5 时间点：招募预告取最新；后续战果缺幽灵字段不能抹掉已证实开场，异对位须冲突
- R1.5 真实伴侣身份质量：已绑定本地或人工身份的战斗开场 → 仍可提供实际对位

</details>

<details>
<summary>rules/ingest-ghost-coverage.test.mjs — 7 项</summary>

来源：[ingest-ghost-coverage.test.mjs](<../../../../src/test/server/engine/rules/ingest-ghost-coverage.test.mjs>)

- R1.5 ghost closure: correcting all facts to another ghost cannot borrow the old pairing proof
- R1.5 ghost damage: same-source next recruitment closes only the real local player's range
- R1.5 ghost kills: same-source next recruitment closes only the real local player's range
- R1.5 ghost closure: absent, cross-source, late, interrupted or contradictory recruitment does not close a range
- R1.5 ghost proof cannot hide real damage/kill observations or manual battle corrections
- R1.5 ghost coverage: judge incomplete range overrides automatic closure; withdrawal restores it
- R1.5 ghost closure follows corrected next-recruit board and actual opponent; withdrawal restores proof

</details>

<details>
<summary>rules/ingest-initial-armor.test.mjs — 4 项</summary>

来源：[ingest-initial-armor.test.mjs](<../../../../src/test/server/engine/rules/ingest-initial-armor.test.mjs>)

- R1.5 全员初甲：只取真实第一招募原子帧，不依赖苍鹰或其他能力声明
- R1.5 初甲时点：中途初见、错误时点/帧质量、缺选手或护甲均不制造初始值
- R1.5 初甲原子性：半帧、重复坏帧和客户端自报人数不能拼成八人
- R1.5 初甲跨源矛盾保留；通用人工更正及撤回在全图与单人查询一致生效

</details>

<details>
<summary>rules/ingest-kill.test.mjs — 8 项</summary>

来源：[ingest-kill.test.mjs](<../../../../src/test/server/engine/rules/ingest-kill.test.mjs>)

- R1.5 击杀幽灵反证：本回合开始已死的击杀者不能给其真人登记击杀
- R1.5 末战没有下一回合招募榜：损失与击杀保持缺证、不生成零值；裁判登记后得出结果
- R1.5 通用击杀：真实致死战果由下一原子榜确认，不依赖专用动物或旧登记
- R1.5 击杀时点：缺闭合保持缺证，非致死后死亡、无战斗淘汰和幽灵不造击杀
- R1.5 击杀多视角：双方只记同一物理事件，非致死与归属反证保留冲突
- R1.5 击杀人工更正：原生复制共生共享，撤回恢复自动冲突
- R1.5 首次击杀：单次自动击杀和完整存活名单不能冒充此前所有回合覆盖
- R1.5 击杀与淘汰：归属冲突不抹掉独立死亡证明，人工移位即时生效且不缓存推导

</details>

<details>
<summary>rules/ingest-minion-count.test.mjs — 5 项</summary>

来源：[ingest-minion-count.test.mjs](<../../../../src/test/server/engine/rules/ingest-minion-count.test.mjs>)

- R1.5 自动阵容：仅凭完整本人开战阵容产生基础数量，是否上场由同一事实推导
- R1.5 自动阵容：缺阵容、非开战时点、缺完整性、无效实体和不可信来源均保持未知
- R1.5 自动阵容：独立来源数量矛盾保留，人工更正与撤回对基础/推导事实共同生效
- R1.5 本人阵容别名：单一/一致别名可用，矛盾完整性、不同阵容或非法回合不能被略过
- R1.5 开局前第0回合：快照可保存原始事件，但不生成非法回合事实或中断事务

</details>

<details>
<summary>rules/ingest-placement.test.mjs — 12 项</summary>

来源：[ingest-placement.test.mjs](<../../../../src/test/server/engine/rules/ingest-placement.test.mjs>)

- R1.5 终局证明边界：错阶段、帧字段损坏、榜位别名矛盾与错局结束不生效
- R1.5 修订证明不得经sanitize消除坏字段变成合法组
- R1.5 修订锚点必须属于同一选手，未来回合记录也不能作为旧名次
- R1.5 修订链不能跨断流退休上一组，整组证明与旧锚点都要连续
- R1.5 终局必须使用最新八个独立结果，不能挑旧匹配值或忽略榜后矛盾
- R1.5 后续携带的相同修订缓存不抹掉原始整组证明，结构变化仍保留冲突
- R1.5 自动最终名次：独立已淘汰结果无需全房结束或淘汰回合，三种来源共享
- R1.5 名次资格：退场临时榜、裸final标志、无死亡证明或错误来源不能充当最终结果
- R1.5 投降名次：本人完整八人可用最差空位证明，裸CONCEDED或他人冒用仍缺证
- R1.5 原子名次修订：同源完整组和真实旧名次锚点，允许因果链但不按最新覆盖
- R1.5 独立名次矛盾：别的来源较晚或多数票不覆盖，人工更正与撤回保留冲突
- R1.5 完整终局名次：八人原子榜、八项结果及独立结束边界覆盖旧淘汰榜

</details>

<details>
<summary>rules/ingest-recruit-board.test.mjs — 5 项</summary>

来源：[ingest-recruit-board.test.mjs](<../../../../src/test/server/engine/rules/ingest-recruit-board.test.mjs>)

- R1.5 自动招募榜：同一真实事件还原八人原子榜，不依赖狮子或其他动物声明
- R1.5 原子性：跨序号、事件、区间、回合或来源的半榜不能拼成完整榜
- R1.5 自动招募榜：缺人、生命、真实榜位或正确时点与可信来源时保持缺证
- R1.5 招募榜冲突：真实榜位或独立完整榜矛盾保留；通用人工更正与撤回可恢复来源
- R1.5 原始帧证明：真实提取器在去重前拒绝九人重复坏帧，客户端自报证明无效

</details>

<details>
<summary>rules/ingest-survival.test.mjs — 9 项</summary>

来源：[ingest-survival.test.mjs](<../../../../src/test/server/engine/rules/ingest-survival.test.mjs>)

- R1.5 生还矛盾：独立完整或部分保护反证保留冲突，通用人工更正优先且撤回恢复
- R1.5 生还半证据：一致缺字段不反驳完整链，两个互补来源仍不闭合；原始幽灵保留
- R1.5 生还时点和矛盾：较早阶段保护、重复主体、相反生命或酒馆、无效战果不得闭合
- R1.5 生还全链：通用自动事实进入原生、复制与共生计分，幽灵不计分且人工不完整范围优先
- R1.5 生还数值与原子时点：小数金额不成为物理证明，战果之后的保护不能冒充开场反证
- R1.5 生还自动事实：同源开场→保护→战果即可闭合，无下一招募或狗声明也共享物理事实
- R1.5 生还条件：真实星级优先，空场、免疫、伤害上限和冰箱保留原始负面条件
- R1.5 生还证据：缺字段不拼接；冰箱未知、未证实上限与目录缺失不能冒充完整生还条件
- R1.5 生还关联：断流、区间切换、错账号、错回合和事后保护均不能闭合

</details>

<details>
<summary>rules/ingest-upgrade.test.mjs — 4 项</summary>

来源：[ingest-upgrade.test.mjs](<../../../../src/test/server/engine/rules/ingest-upgrade.test.mjs>)

- R1.5 自动升本：两种真实 Core 事件及重复升级 → 同一个通用事实与三来源共享
- R1.5 自动升本：首次观察、购物、错事件、缺等级和中断均不能伪造升级或未升级
- R1.5 升本时间点：只比较同源连续区间的相邻回合战斗开始等级
- R1.5 升本证明：明确事件独立成立，异源等级冲突保留；人工修正撤回恢复自动值

</details>

<details>
<summary>kernel/obligations.test.mjs — 2 项</summary>

来源：[obligations.test.mjs](<../../../../src/test/server/engine/rules/kernel/obligations.test.mjs>)

- §7 real god pregame declaration → review blocks start
- §7 real native pregame declaration → review blocks start

</details>

<details>
<summary>kernel/pipeline.test.mjs — 1 项</summary>

来源：[pipeline.test.mjs](<../../../../src/test/server/engine/rules/kernel/pipeline.test.mjs>)

- public elephant pipeline: draft/start/rank actions → native effect keeps real legacy passive alias and no fabricated use

</details>

<details>
<summary>rules/lifecycle.test.mjs — 12 项</summary>

来源：[lifecycle.test.mjs](<../../../../src/test/server/engine/rules/lifecycle.test.mjs>)

- declaration waiver: empty first scope is recorded → command ID cannot later approve a different missing list
- rabbit G11: genuine judge execution without digital acknowledgements → finish allowed, acknowledgement records stay absent
- rabbit optional receipts: absent digital acknowledgements → progression allowed; mechanical execution and screenshots still block
- declaration waiver: same command replays unchanged; declaration then withdrawal cannot reuse its old approval
- G14/G24 pending supplemental fact → preparation allowed, archive confirmation and overtime blocked until review
- lifecycle G12/G13: confirmation false → current list permits start; stale list follows confirmation policy
- lifecycle G12/G13: confirmation true → current list permits start; stale list follows confirmation policy
- lifecycle G12: actual pending goshawk declaration → public review blocker cannot be waived
- lifecycle G14/G15: postgame confirmation false → real review and current waiver permit settlement and commit
- lifecycle G14/G15: postgame confirmation true → real review and current waiver permit settlement and commit
- lifecycle early finish G24: existing confirmed archive → abandon current game; overtime and stale phase remain guarded
- preparation privacy: public progress → no private postgame request details; judge sees own review controls

</details>

<details>
<summary>rules/manual-facts.test.mjs — 23 项</summary>

来源：[manual-facts.test.mjs](<../../../../src/test/server/engine/rules/manual-facts.test.mjs>)

- R1.5 事实坐标：声明requestId、冒充自动来源、其他选手和派生回执 → 拒绝且不改变房间
- R1.5 回合与淘汰：人工实际时钟与无战斗淘汰 → 可读基础事实，不产生战报或回执
- R1.5 HTTP四视角：仅房间裁判能补录并看到通用私密事实及表单
- R1.5 事实表单作用域：新修订不能使前一局或attempt排队的登记写入当前局
- R1.5 通用覆盖：A的完整零击杀范围 → 不证明B的覆盖范围
- R1.5 覆盖类别：击杀完整不能证明生还或勇的范围
- R1.5 离散覆盖：只核对请求回合，不要求未查询的中间回合
- R1.5 更正物理坐标：移动回合后不复活旧击杀，撤回后恢复旧来源
- R1.5 消费覆盖：无关选手的零击杀不能完成火烈鸟目标范围
- R1.5 击杀基础事实：真实致死同时提供淘汰回合，更正淘汰仍优先
- R1.5 同一物理击杀：通用人工更正覆盖旧来源 → 列表仅计一次并保留原始事件
- R1.5 实际观察：通用存活事实供狗读取 → 正常获得本回合奖励
- R1.5 通用事实：无专用动物也可登记 → 原生、复制和共生查询共享同一实际对位
- R1.5 实际观察：通用生命与损失供雄鸡读取 → 不依赖动物专用资格字段
- R1.5 scope：同局首次伴侣gameUuid关联 → 既有裁判事实继续可读、可更正
- R1.5 覆盖与投影：相邻完整范围可合并，规则派生名次覆盖人工原始名次
- R1.5 种族集合：孔雀选野兽但只有龙数量 → 请求野兽事实，不读取龙计数
- R1.5 战斗结束护甲：终局8仅登记回合2护甲 → 不获得雄鸡终局护甲奖励
- R1.5 战斗结束护甲人工入口：登记终局回合护甲 → 武；撤回 → 缺证
- R1.5 本回合黑赐次数：连续三回合各一次 → 累计三次违规；缺前序回合不证明未超限
- R1.5 开战阵容：只登记数量，是否上场随从由同一基础事实推导
- R1.5 黑赐：逐回合基础次数推导累计，缺一回合不声称完整，选择覆盖与击杀覆盖分开
- R1.5 通用事实：重复请求幂等；更正、撤回及过期版本 → 历史保留且当前查询更新

</details>

<details>
<summary>rules/notice-projection.test.mjs — 2 项</summary>

来源：[notice-projection.test.mjs](<../../../../src/test/server/engine/rules/notice-projection.test.mjs>)

- rabbit notice: actual declaration → receipt window and private viewer field contract
- fox generic actions: recruit opponent supplies a private preview; actual pairing is required before real restrictions

</details>

<details>
<summary>rules/obligations-shadow.test.mjs — 7 项</summary>

来源：[obligations-shadow.test.mjs](<../../../../src/test/server/engine/rules/obligations-shadow.test.mjs>)

- shadow collaboration: public delivered cat declaration → all stored request recipients compare without mutation
- shadow gates: public start/finish snapshots → independent gate agrees; originals stay unchanged
- shadow gate: missing actual rankings → rejection retains category and opaque public blocker
- shadow pregame declaration: stale skip list → declaration category, never postgame
- shadow grouping: missing fox opponent from a public declaration → use-root need identifies fox
- shadow gate: existing archive → finish match and then overtime agree without evaluating legacy writers
- shadow gate transport: player, stale revision or modified checksum → explicit rejection without fallback

</details>

<details>
<summary>rules/physical-coverage.test.mjs — 11 项</summary>

来源：[physical-coverage.test.mjs](<../../../../src/test/server/engine/rules/physical-coverage.test.mjs>)

- R1.5 击杀覆盖一致性：同回合已知击杀另一位非对手 → 保留对位冲突
- R1.5 致死覆盖一致性：已知受害者实际损失为零 → 不能闭合致死战斗
- R1.5 击杀覆盖一致性：不能只挑第一条伤害而漏掉同回合另一对手
- R1.5 幽灵覆盖：人工生命数值不代替幽灵身份；已知幽灵与真人勇事实矛盾时保留冲突
- R1.5 覆盖未决：真实击杀可独立成立，已有受害者损失冲突仍需核对范围
- R1.5 覆盖审计：勇与损失的完整范围保留必需的战果和幽灵资格引用
- R1.5 物理覆盖：完整真实战斗按各自时点闭合，原生复制共生共享且不能跨选手或缺回合
- R1.5 击杀覆盖：明确非致死、本人击杀与本人被击杀分方向，缺lethal不能用空列表补零
- R1.5 范围覆盖：离散回合只查所选回合；人工明确不完整范围优先，不能被自动证明绕过
- R1.5 覆盖反证：冲突保留，半段不能跨来源拼接；幽灵与无战斗不伪造真人零记录
- R1.5 首次击杀：人工单次击杀及窗口外候选都要完整前缀，通用kills覆盖才能闭合

</details>

<details>
<summary>rules/postgame-obligations.test.mjs — 5 项</summary>

来源：[postgame-obligations.test.mjs](<../../../../src/test/server/engine/rules/postgame-obligations.test.mjs>)

- spider G15: no kill → mandatory postgame check; player submission → open until judge approval
- spider G15: new combat after an approved no-trigger check → obsolete approval cannot complete current work
- rooster G16: champion zero armor → separate required work, pending report cannot conclude it
- panda checklist4.3: optional ruling → no blockers; explicit empty judge decision → completed without fabricated receipts
- postgame adapter qualification: current automatic check → no fabricated human review

</details>

<details>
<summary>server/http-contracts.test.mjs — 3 项</summary>

来源：[http-contracts.test.mjs](<../../../../src/test/server/http-contracts.test.mjs>)

- G22 HTTP helper judge cannot impersonate God owner to declare borrowed ability
- G19/G16 HTTP confirmed real rooster round grants five-virtues and golden-miner achievements
- G19/G20/G21 HTTP four views: hidden targets and private coin caps; changed fact needs new review

</details>

<details>
<summary>server/notification-guards.test.mjs — 10 项</summary>

来源：[notification-guards.test.mjs](<../../../../src/test/server/notification-guards.test.mjs>)

- G09 fox old manual target without physical actual pairing → no confirmed restriction or receipt
- G09 fox ghost public pairing → no effective restriction or receipt
- G09 fox public facts: recruit preview notifies no execution; actual pairing drives notice and ghost is exempt
- G10 rabbit manual clock: unknown → active → expired; only window receipts are accepted and retained
- G20/G21 notification HTTP views: private engine segments stay judge-only until settlement reveals them
- G09 generic fox clock closure with real receipt=false → no old window, late receipt denied, reload keeps audit
- G09 generic fox clock closure with real receipt=true → no old window, late receipt denied, reload keeps audit
- G09 same-turn complete with real receipt=false → closes without fabricating work and reload stays closed
- G09 same-turn complete with real receipt=true → closes without fabricating work and reload stays closed
- G09 authoritative terminal fact closes same-turn notice; correcting its endpoint reopens without losing real receipts

</details>

<details>
<summary>server/settlement-authority-guards.test.mjs — 5 项</summary>

来源：[settlement-authority-guards.test.mjs](<../../../../src/test/server/settlement-authority-guards.test.mjs>)

- G23/G24 corrected placements → next-round finish_match and reload preserve frozen ranks, scores and God
- G23/G24 last planned round corrected placements → automatic finished and reload preserve frozen results
- G24/A22 missing declared tribe counts cannot prepare or archive; full facts restore exact scores
- G04/G24 conflicting next-recruit board cannot prepare or archive; correction restores authoritative ranks
- G16/G24 terminal armor withdrawal removes Wu and blocks every archive path; renewed fact restores it

</details>

<details>
<summary>smoke/opening-contracts.test.mjs — 1 项</summary>

来源：[opening-contracts.test.mjs](<../../../../src/test/server/smoke/opening-contracts.test.mjs>)

- G05/G09 fox complete opening: actual target only, -3 once, closed window rejects late personal receipt

</details>

<details>
<summary>smoke/room-contracts.test.mjs — 14 项</summary>

来源：[room-contracts.test.mjs](<../../../../src/test/server/smoke/room-contracts.test.mjs>)

- G10 rabbit receipt window: only previous/effect round requests receipt, later receipt rejected
- G11 lion: explicit target forbidden; full effect-round board selects living last place
- G12/G14 phase gates: absent selections, pending pregame request or incomplete ranks block progression
- G13 exact pre/post skip lists: stale confirmation rejected, matching current list permits next phase
- G15 Spider no-trigger review is mandatory and player submission needs judge approval
- G16 champion rooster: zero armor must be reviewed; approval yields base9 + Wen2
- G17 true kill player report → pending cannot score, approval is deduplicated in public settlement
- G01 immunity → reflection: panda gain/penalty never reaches immune bear
- G02 reflection → armor: reflected steal is a positive half bonus on turtle
- G03 mandarin-duck group: koi +6 precedes K1 sharing; without reflection one pass suffices
- G04 pufferfish explosion → bear survives and puffer remains eliminated
- G06 parrot copying cat → two inherited uses, third rejected
- G07 bound God → full final score including judge adjustment
- G08 two-step lion: receipt does not certify execution; incomplete execution blocks finish

</details>

<details>
<summary>smoke/room.test.mjs — 1 项</summary>

来源：[room.test.mjs](<../../../../src/test/server/smoke/room.test.mjs>)

- G23/G24 public draft → settlement → archive remains immutable in next game

</details>
