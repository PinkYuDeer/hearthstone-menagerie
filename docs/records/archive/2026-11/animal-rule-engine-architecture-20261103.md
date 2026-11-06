# 动物规则核心引擎架构设计

日期：2026-11-03（用户时区）。状态：设计已确认（§13），按[执行清单](animal-rule-engine-refactor-checklist-20261103.md)在内测分支实施。
前置：[源码调查](../../analysis/animal-rule-lifecycle-investigation-20261102.md)、[运行时提案](animal-rule-runtime-proposal-20261103.md)。本稿保留提案的方向，重写核心引擎部分：给出可落地的分层、三级生命周期、能力原型、结算管线和迁移顺序。

## 0. 结论

核心引擎只做三件事：

1. **记录（Records）**：只保存不可推导的东西——声明、事实、人工裁定、随机锁定、回执。
2. **推导（Derive）**：`derive(ruleSet, records) → Derivation`，一个纯函数，每次命令后全量重算授予、时间窗、目标、效果、积分和“需要什么”。
3. **调和（Reconcile）**：把推导出的“应有义务”（通知、确认、补证、复核）与已记录的回执按稳定键比对，新增/保留/作废。

动物模块不写状态机、不监听事件、不修改房间。它只声明**何时可声明、作用于哪个时间窗、需要哪些事实、产出哪些效果**。生命周期由内核根据这些声明统一驱动。

与原提案相比，最大的简化是：**效果不入账，只有义务和人工决定入账**。迟到证据、更正、撤回、重放都变成“输入变了，重新推导，对比义务”，不再需要 `logicalEffectKey / effectRevision / grantRevision` 那套效果修订账本（§2）。

---

## 1. 调查：现在的规则散在哪里

以下为主站 `master` 工作区实读结果；内测 `skills.mjs`/`tournament.mjs` 结构相同、规模更大（1957/5042行）。

### 1.1 一只动物的身份散在 11 张数字表里

| 表 | 位置 | 含义 |
|---|---|---|
| `PASSIVE_ROLE_IDS` | skills.mjs:17 | 自动生效 |
| `ENTRY_NOTICE_ROLE_IDS` | skills.mjs:20 | 入局自动登记但需通知 |
| `ROLE_SKILL_STAGES` | skills.mjs:22 | 声明阶段 |
| `TARGET_ROLES` / `TARGETLESS_ROLES` | skills.mjs:30/33 | 是否指定目标 |
| `EFFECT_TARGET_ROLES` | skills.mjs:362 | 熊可阻止被选 |
| `REFLECTABLE_EXECUTION_ROLE_IDS` | skills.mjs:1134 | 场内效果可被反弹 |
| `EXECUTION_ROLE_IDS` | execution.mjs:5 | 需要两步执行 |
| `SCORE_ONLY_ROLES` / `SELF_REGISTERED_ROLES` | tournament.mjs:25/28 | 自动确认 |
| `FIRST_ROUND_DRAW_EXCLUSIONS` | tournament.mjs:30 | 首局不抽 |
| `NOTIFY_ALL_ROLE_IDS` | tournament.mjs:99 | 全场通知 |

此外还有大段按编号分支：`normalizePayload` 的 `switch`（skills.mjs:512）、`calcSettlement` 的 `switch`（:1423）、`runtimeSkillEffect`（:1178）、`skillNotices`（:1811）、`collaborationPrompt` 的 prompts 表（tournament.mjs:882）。lib 中 `roleForSkill(` 出现 109 次。新增一只动物至少要改 5 个文件、十余处，且每处都是数字比较，违反现行“禁止新增数字动物编号比较”的约定。

### 1.2 一个 `request` 对象同时扮演 8 种角色

`room.current.skills[]` 中的同一个对象同时是：能力授予（被动会被 `activatePassiveSkills` 伪造成一条 approved 申请，skills.mjs:842）、复制授予（鹦鹉 copy 记录）、声明、审批状态、上帝绑定状态（`awaitingBinding/effectStatus`）、目标解析状态（`lionTargetState`、`executionStatus`）、协作义务（`collaboration`）、审计日志（`judgeUpdates`）。字段使用统计：`payload` 139 次、`collaboration` 72 次、`judgeUpdates` 27 次。

问题不在字段多，而在**推导结果被写回输入**：`applySkill` 把规范化结果 `Object.assign` 回申请（skills.mjs:835），`bindGodDeclarations` 改写 `playerId`（:920），`refreshReflectedCollaborations` 用 `runtimeEffectSignature` 检测推导结果变化后重建协作（tournament.mjs:1001 起）。于是“哪些是事实、哪些是缓存”只能靠注释区分，更正时必须到处手工失效。

### 1.3 时间窗口逻辑散落

`godStartRound(` 在 skills.mjs 出现 24 次，每个动物各自判断“首局共生第 9 回合起生效”；熊免疫窗口另有 `bearImmunityWindows`/`immunityStarts` 两套；`requiredEliminationTimingIds`（:123）是一段专门推算“哪些人的淘汰回合必须补登”的跨动物逻辑。它们本质上是同一件事：**授予窗口 ∩ 技能窗口 ∩ 事实发生回合**。

### 1.4 阶段门禁重复

`finish_game`、`settle_match`、`finish_match`、`prepare_settlement`、`confirm_settlement`、`add_overtime`（tournament.mjs:2885–3160）各自复制一串 `requireXxx(room)`，合计约 50 次调用，列表略有不同。`action()` 末尾（:3161–3175）又依次调用 7 个“刷新派生状态”的函数，并用三份硬编码动作名列表决定是否重算。

### 1.5 结算管线是隐式的

`calcSettlement`（skills.mjs:1332）实际已经有固定阶段，但没有命名：

| 顺序 | 行 | 实际做的事 |
|---|---|---|
| 1 | 1363–1371 | 河豚爆炸改写名次 → 名次基础分 |
| 2 | 1412–1699 | 各动物产出原始积分效果（每条走 `add`） |
| 2a | 1379–1411 | `add` 内：熊免疫 → （乌龟持有者时）反弹翻转 → 乌龟减半/免扣 |
| 3 | 1700–1730 | 反弹：对原始效果翻转并派生“一半收益”，派生项不再反弹 |
| 4 | 1731–1745 | 场内效果反弹的 ±0.5 收益（须执行已完成） |
| 5 | 1746–1758 | 河豚爆炸相关的反弹收益 |
| 6 | 1759–1794 | 计入裁判修正后，鸳鸯连接组平分，再派生平分变化的反弹收益 |
| 7 | 1795–1806 | 未触发的臭鼬记 0 分，汇总 |

`add(skill, playerId, delta, label, directed, effectRound, reflectionDerived, finalAveraging)` 的三个布尔参数，就是效果的交互标签。这个顺序是正确的业务规则，新架构要把它**显式化**而不是重新发明。

### 1.6 内测证据入口重复

内测 `server.mjs:1287–1294`（ingest 消费事务）与 `:1854–1861`（人工动作后重评）是同一串 8 个 `engine.applyIngestXxxEvidence` 调用，顺序靠复制保持一致。

---

## 2. 对现提案的评审

**保留**：定义/实例/激活分离；授予来源与 owner/subject 区分；服务器随机锁定；`pending_evidence / satisfied / violated / no_trigger / not_applicable / conflict` 证据语义；单房间串行、纯评估后同事务提交；RuleSet 版本冻结；影子模式迁移；“不能把所有交互简化成一个公式”。

**修改**：

1. **生命周期写成了触发器清单，而不是层级状态机。** `DeclarationChanged、RecruitStarted…SettlementRequested` 混合了时间边界、数据变化和管理动作，没有说明每一级有哪些状态、谁持有什么状态、门禁怎么判断。→ 本稿 §4 给出赛事/局/回合三级状态机和门禁表。
2. **没有能力原型。** 28 只动物的生命周期差别很大（被动光环、定时指令、元能力……），提案只有一个通用 Activation。→ §5 用“能力切面”组合出 11 种原型，各有自己的生命周期。
3. **交互用“标签+关系表”描述，没有落到管线。** → §6 定义固定阶段和固定拦截链，与 §1.5 的现行顺序逐条对应。
4. **范围太宽。** 证据采集、通知投递、两站发布、公开调研与核心引擎混在一起，核心反而看不清。→ 本稿只设计内核；证据层和投递作为适配器边界。

**删去**：

1. **效果修订账本（提案 §7）。** 只要推导是纯函数、输入完整保存，效果就无需单独持久化身份和修订；撤回的效果在下次推导中自然消失。真正需要稳定身份和“不能复活”的只有**义务**（通知、回执、执行确认）和**人工决定**，见 §7。
2. **按依赖选择性重评。** 8 人、约 30 个能力实例、百余条事实，现在 `calcSettlement` 本来就是全量重算。先全量推导、实测，确有瓶颈再按输入摘要缓存；不预先设计依赖图。

---

## 3. 设计原则

1. **记录与推导分离**：任何可从其他记录算出的东西都不写回记录。
2. **时间是数据，不是回调**：回合边界是带三态（已知/未知/冲突）的事实；动物声明时间窗，内核在每次推导时求值。迟到和倒序证据因此没有特殊路径。
3. **交互顺序属于内核**：拦截阶段的顺序是游戏设计决定，由内核固定；动物只能注册进已有阶段。新增阶段需用户确认（对应[新动物规则](../../../docs/testing/new-animal-checklist.md)“明确熊、乌龟、臭鼬、鹦鹉、上帝顺序”）。
4. **缺口即义务**：缺证、待定目标、待确认执行，统一表达为义务；阶段门禁只问“有没有阻塞本次转换的未完成义务”。
5. **动物模块只做声明和纯计算**：不导入房间、不读当前时间、不随机、不写任何东西。

---

## 4. 三级生命周期

```text
Match（赛事/房间）
 └─ Game（第 n 局，matchRound）
     ├─ Setup：Draft（首局抽取 | 选禁）→ GodSetup
     ├─ Pregame ─┐
     ├─ Playing  │ 内含 Turn 时间线（局内第 r 回合，gameRound）
     ├─ Postgame │
     ├─ Settlement（预览、修正、确认）
     └─ Committed（归档快照）
```

`roundNumber`/`gameRound` 的歧义在新代码中禁止使用，统一为 `matchRound`（第几局）与 `gameRound`（局内回合）。

### 4.1 Match：跨局状态

| 状态 | 进入 | 离开条件 |
|---|---|---|
| `lobby` | 创建 | 8 人入座，裁判开始 |
| `inGame(n)` | 新建 Game n | Game n 提交 |
| `finished` | 已提交局数 ≥ BO，或第二局起提前完赛 | 加赛回到 `inGame(n+1)` |

Match 只持有跨局信息：累计积分与排名（`standings.mjs`）、选禁顺序、上帝共生者的选择依据（后续局按累计末位）、**跨局能力约束**（鼠鼠、黄鼠狼“连续两局不能指定同一人”）。动物不能读写 Match 状态，只能经 `ctx.history.previousGame()` 只读访问上一局已归档声明。

Match 钩子（内核内部）：`onGameCommitted(game)` 更新累计与历史；`onMatchFinished()` 计算并列与最终排名。

### 4.2 Game：阶段状态机与门禁

```text
draft ──► pregame ──► playing ──► postgame ──► settlement ──► committed
                         └──────(无局后内容)──────►┘   ▲   │
                                                       └───┘ back_to_results
```

每次阶段转换只走一个入口 `advance(to)`，门禁统一为：

```text
canAdvance(from → to) = kernelInvariants(to) ∧ ¬∃ obligation.open ∧ obligation.blocks ∋ (from → to)
```

| 转换 | 内核不变式 | 由能力产生的阻塞义务（举例，替代现有 require*） |
|---|---|---|
| draft → pregame | 8 人已定角色 | — |
| pregame → playing | 上帝已借用能力 | 未处理的赛前声明（或裁判确认未发动名单）、未审批申请、赛前通知回执（`requirePregameAcknowledgements`） |
| playing → postgame/settlement | 名次完整、上帝已绑定 | 未完成执行协作、苍鹰护甲未登记、蝮蛇目标未补、首局共生所需淘汰回合（`requiredEliminationTimingIds`）、狮子生效榜（`lionPendingTargets`）、河豚爆炸前名次 |
| postgame → settlement | — | 局后声明（或确认未发动）、局后击杀核对、雄鸡护甲、待审战斗登记 |
| settlement → committed | 推导无未满足需求 | 所有未完成义务 |

是否存在局后阶段（`postgamePreparation().hasPostgame`）也由“是否有 `blocks` 包含 postgame 出口的义务”推出，不再单独计算。`finish_game / settle_match / prepare_settlement / confirm_settlement / finish_match / add_overtime` 变成 `advance` 的薄包装，约 50 次重复门禁调用收拢到一张表。

Game 钩子（内核内部，不对动物开放）：

| 钩子 | 内核动作 |
|---|---|
| `enter(pregame)` | 冻结 RuleSet 与角色，开放 `pre` 声明窗 |
| `enter(playing)` | 开放 `during` 声明窗；回合时间线开始接收事实 |
| `enter(postgame)` | 开放 `post` 声明窗 |
| `enter(settlement)` | 生成结算预览、记录本局裁判 |
| `enter(committed)` | 归档 `Derivation` 快照、`ruleSetDigest`、输入摘要；通知 Match |

### 4.3 Turn：事实驱动的回合时间线

服务器不运行游戏时钟。回合是从事实构建的只读时间线：

```text
Turn r
  RecruitStart(r)  ── 招募 ──  Pairing(r)  ── 战斗 ──  CombatEnd(r)  ──  Closed(r)
     榜单/存活/生命           实际对手            胜负/伤害/击杀/存活      覆盖闭合
```

```js
timeline.boundary(r, 'recruitStart')  // { state: 'known'|'unknown'|'conflict', value, source }
timeline.pairing(r, playerId)         // 实际对手（狐、孔雀、猫头鹰）
timeline.combats(window)              // 战斗结果、伤害、击杀事件
timeline.eliminationRound(playerId)   // 已知/未知
timeline.finalRound()                 // 已知/未知（含河豚终点）
timeline.coverage(window, metric)     // 闭合且完整才可证明“未发生”
```

时间线是**适配器边界**：主站由人工登记（`combatEvents`、`eliminationRounds`、`battleReports`、`lionSurvivorBoards`、护甲）构建；内测由 ingest 已接纳的事实与 `game.clock` 构建。动物只看到同一接口。缺少边界时为 `unknown`，绝不用请求时间或最新快照代替（沿用现行约定）。

### 4.4 时间窗代数

所有“第几回合起/哪几回合/某次事件时”统一为窗口：

```text
at(r, boundary) | rounds([r1, r2, r3]) | from(r) | until(r) | whole() | A ∩ B
```

- **授予窗口**：原生 `whole()`；首局上帝共生 `from(9)`；鹦鹉复制同被复制定义。
- **技能窗口**：由声明推导，例如狮子 `at(declared + 1, recruitStart)`、孔雀 `rounds(gameRounds)`、猫头鹰 `until(dusk - 1)` 与 `from(dusk + 1)`。
- **有效窗口** = 授予窗口 ∩ 技能窗口。内核统一过滤：效果的 `round` 不在其实例有效窗口内，即替换为一条“本局不产生效果”的 0 分说明。

现有 24 处 `godStartRound` 判断和 `godEffectState` 里逐动物的无效原因（skills.mjs:270–285）预计都能由这一条规则覆盖：结算时才生效的效果（鼠、鹿）其 `round` = 终局回合，首局终局早于第 9 回合即落在窗外，与现行“本局在首局第 N 回合结束”一致。此项须以黄金集证实（§10）。

---

## 5. 能力模型

### 5.1 三个对象

```text
AnimalDefinition   不可变；每只动物一个模块
AbilityInstance    推导产物；= 定义 × 授予（谁拥有、谁是主体、来源、窗口）
Use（激活）        记录；一次声明及其修订、审批、随机锁定
```

**授予（Grant）完全由内核推导**，来源只有三种：

| 来源 | owner | subject | 窗口 | 先后序 |
|---|---|---|---|---|
| `native`（本局所选） | 选手 | 选手 | 全局 | 0 |
| `copy`（鹦鹉复制获批） | 鹦鹉选手 | 鹦鹉选手 | 同被复制定义 | 1 |
| `symbiosis`（上帝借用） | 上帝 | 共生者（绑定后） | 首局 `from(9)`，后续局全局 | 2 |

“先后序”是现行 `reflectionPriority`（skills.mjs:1147）与鸳鸯排序（:1764）共用的规则，提升为内核概念。被动能力不再需要伪造 approved 申请：实例存在即生效。为兼容历史、成就与统计，迁移期由适配器把实例投影回旧 `skills[]` 形状（§9）。

### 5.2 定义 = 切面组合

```js
defineAnimal({
  key: 'elephant',                       // 稳定 animalKey
  legacyIds: { '0930': 2, '1013': 2 },   // 仅用于历史版本映射
  archetype: 'passiveTrigger',           // 预设，填充下列切面的默认值
  declare:   { stages, charges, schema, targets, crossGame },  // 可声明时
  window:    (use, ctx) => Window,       // 技能窗口
  resolve:   (use, ctx) => Resolution,   // 定目标：bound | need(fact) | notApplicable
  emit:      (use, ctx) => Effect[],     // 产出效果
  intercept: { slot, apply },            // 仅熊、乌龟、臭鼬
  finalize:  { slot, apply },            // 仅鸳鸯
  grants:    (use, ctx) => Grant[],      // 仅鹦鹉
  execution: { notify, acknowledge, confirm, evidence },  // 需场内执行时
  random:    { dice: 2 },                // 服务器随机，激活提交时锁定
  present:   { catalogKey, formKey },    // 公开描述与表单组件
});
```

内核根据切面生成该能力的生命周期；作者不写状态机。`ctx` 只读，提供 `timeline`、`placement`（含基础分表）、`instances`（同局其他实例）、`history`。

### 5.3 十一种原型及各自生命周期

| 原型 | 动物 | 使用的切面 | 产出 |
|---|---|---|---|
| 光环拦截 | 熊、乌龟 | intercept | 拦截器 |
| 被动触发 | 大象、熊猫、刺猬、雄鸡、狗 | window, emit | 积分 |
| 被动终局改写 | 河豚 | emit | 名次改写 + 需求 |
| 赛前声明·结算 | 鼠鼠、小鹿、猴子、白狼、蜘蛛、火烈鸟、孔雀、猫头鹰 | declare, emit | 积分 |
| 赛前声明·延后定目标 | 蝮蛇、苍鹰 | declare, resolve, emit, (execution) | 积分 / 约束 |
| 定时指令 | 狮子、小猫、兔子、狐狸 | declare(during), resolve, emit, execution | 约束 |
| 入局约束 | 穿山甲 | emit, execution | 约束 |
| 局后发动 | 黄鼠狼、锦鲤 | declare(post), emit, random | 积分 |
| 元能力 | 鹦鹉（上帝共生由内核实现） | declare, grants | 授予 |
| 声明式拦截 | 臭鼬 | declare, intercept | 拦截器 + 派生收益 |
| 终局汇聚 | 鸳鸯 | declare, emit, finalize | 平分 |

光环拦截与声明式拦截共用拦截器机制，两种“赛前声明”只差 `resolve` 切面；分开列出是因为它们的生命周期路径不同。

**实例生命周期**（所有原型共用，由授予推导）：

```text
PendingBinding（上帝未绑定） ─► Active[有效窗口] ─► Ended（局结束）
                  └──────────► Revoked（复制被撤回 / 绑定改变；旧义务作废，历史保留）
```

**Use 生命周期**（仅有 `declare` 切面的原型）：

```text
Draft ─► Submitted ─┬─► AutoAccepted ─┐
                    └─► Reviewing ────┼─► Locked ─► Resolving ─► Bound ─► Executing ─► Effective
                          │           │      │          │                   │
                          ▼           │      ▼          ▼                   ▼
                       Rejected   Withdrawn  Revised   NotApplicable     Violated（交裁判）
                                            (修订号+1，回到 Submitted/Locked，旧义务作废)
```

各原型只走其中一段：

| 原型 | 生命周期路径 |
|---|---|
| 光环拦截、被动触发、终局改写、入局约束 | 无 Use；实例 Active 即生效。被动触发按每次发生生成“发生项”：`Detected → (需复核则 Reviewing) → Counted` |
| 赛前声明·结算 | `Draft → Submitted → AutoAccepted/Reviewing → Locked`；之后只在结算推导中出现 |
| 赛前声明·延后定目标 | `Locked → Resolving`（蝮蛇等指定回合当时名次；苍鹰等开局护甲）`→ Bound`；苍鹰另走执行段 |
| 定时指令 | 完整路径：`Locked`（声明回合 r）`→ Resolving`（等 `RecruitStart(r+1)` 榜单或 `Pairing(r+1)`）`→ Bound → Executing`（通知 → 回执 → 裁判确认）`→ Effective/Violated` |
| 局后发动 | `Draft → Submitted → Locked`；锦鲤在提交时由服务器掷骰并写入随机锁定，之后只读 |
| 元能力 | `Locked` 即产生授予；撤回或改目标使旧授予 Revoked |
| 声明式拦截、终局汇聚 | `Locked` 后注册进对应管线阶段 |

次数（`charges`）、可声明阶段、目标限制（不能选自己、熊在作用回合不能被选为目标）、跨局不重复目标，全部由 `declare` 切面声明，内核统一校验。`normalizePayload` 的 250 行 `switch` 拆成各动物的 `schema` 与少量自定义校验。

---

## 6. 推导与结算管线

### 6.1 效果的形状

```js
Effect = {
  key,            // 稳定键：`${useOrInstanceId}:${slot}:${discriminator}`，discriminator 取规范事实身份（击杀事件 ID、战斗登记 ID、接收者 ID）
  kind,           // 'score' | 'placement' | 'constraint' | 'note'
  recipient, delta | rule, round,
  source: { instanceId, useId, origin },
  tags,           // 见 6.3
  label,          // 公开 i18n 键 + 参数
}
```

数组下标、上传顺序、请求时间不进入稳定键（沿用提案中正确的要求）。

### 6.2 固定阶段

```text
① Placement   名次事实 → 河豚等名次改写 → 基础分
② Emit        各实例产出原始效果（积分 / 约束）；对总分而言与顺序无关
③ Intercept   对每条效果按固定链处理：Immunity（熊）→ Reflection（臭鼬）→ Armor（乌龟）
④ Derive      拦截器派生的新效果（反弹的一半收益、场内反转 ±0.5、河豚反转收益），带 derived 标签，重新进入③但跳过 Reflection
⑤ Adjust      裁判修正
⑥ Finalize    鸳鸯连接组按（基础 + 技能 + 修正）平分；平分变化再走④派生反弹收益
⑥b Penalty    内测执行违规罚分（−3），加在平分之后，不经任何拦截器
⑦ Total       汇总；未触发的拦截器写 0 分说明
```

与 §1.5 逐条对应：①=1363–1371，②+③=1412–1699 与 `add`，④=1700–1758，⑤⑥=1759–1794，⑦=1795–1806。约束类效果（狮、猫、兔、狐、穿山甲、苍鹰）在③中同样经过 Immunity 和 Reflection（翻转或改向，见 `runtimeSkillEffect`），不经过 Armor；其 ±0.5 收益仅在对应执行义务完成后于④产生（现行 :1734 的条件）。

### 6.3 标签决定交互

`add` 的位置布尔参数改为显式标签：

| 标签 | 含义 | Immunity | Reflection | Armor |
|---|---|---|---|---|
| `directed` | 作用于接收者的动物技能分 | ✓ | ✓ | ✓ |
| `undirected` | 说明性 0 分、竞猜未中等 | — | — | — |
| `derived` | 拦截器派生收益 | ✓ | ✗ | ✓ |
| `final` | 鸳鸯平分变化 | ✓ | 只派生收益，不翻转 | ✓ |
| `selfSource` | 熊自身、乌龟自身产出 | 熊不拦自己 | — | 乌龟不改自己 |

内核在加载 RuleSet 时检查：每个效果的标签组合合法；每个 `intercept/finalize` 注册到已知阶段；不存在未知阶段、重复键或派生效果重新进入原触发阶段的环。

### 6.4 确定性排序

同一阶段内多个拦截器/汇聚器，只按授予先后序 native→copy→symbiosis 排序（用户确认 D2：反弹层固定为结算规则顺序，与声明/审批先后无关）。同一来源出现多个作用于同一人的拦截器时（规则上不应发生），产生冲突需求交裁判，而不是任意排序。总分与顺序无关；结算说明文字（`note`）的顺序由此排序固定，不依赖文件加载或数组插入位置。

### 6.5 证据不足的表达

`ctx.timeline` 的查询返回三态。动物遇到未知时返回 `need(fact, reason)` 而不是猜测：

- 火烈鸟零击杀扣分：`coverage(window, 'kills')` 未闭合 → `need`，不扣分（现行 :1690–1693 的语义）。
- 狮子：`RecruitStart(r+1)` 未知 → `need(board)`；局已在 r+1 前结束 → `notApplicable`。
- 首局共生能力：需要判断淘汰回合时 → `need(eliminationRound(id))`。

`need` 汇入义务表（§7），自动成为相应阶段出口的阻塞项。

---

## 7. 义务调和

### 7.1 义务是唯一需要稳定身份的派生物

```js
Obligation = {
  key,          // `${useId}:${kind}:${audience}`，不含内容
  kind,         // 'review' | 'notify' | 'acknowledge' | 'confirmExecution' | 'evidence' | 'fact' | 'decide'
  audience,     // 选手 / 裁判 / 本人
  blocks,       // 阻塞的阶段转换
  digest,       // 内容摘要：实际目标、回合、反弹层、提示文本参数
  visibility,   // 谁能看到（火烈鸟目标结算前仅本人与裁判）
}
```

### 7.2 调和规则

每次推导后：

| 推导中 | 记录中 | 动作 |
|---|---|---|
| 有 | 无 | 开启 |
| 有，摘要相同 | 有 | 保留回执 |
| 有，摘要不同 | 有 | 旧的标为 superseded 并保留历史；开启新的，不继承回执 |
| 无 | 有（未完成） | 标为 withdrawn，保留历史 |
| 无 | 有（已完成） | 保留为历史，不复活 |

这一条规则替代现有的 `refreshReflectedCollaborations`（`runtimeEffectSignature` 比对）、`refreshRevisedCollaboration`、`ensureTwoStepCollaborations`、`ensureGlobalNotificationCompletions`、`ensureFoxAcknowledgements`、`applyLionTargetEvidence` 中的失效分支。业务含义不变：“目标或通知摘要实质变化时，旧回执不能自动转给新要求”。

通知投递、SSE 推送、提示音是提交后的投影，以义务 `key + digest` 为幂等编号；不同义务的门槛（是否需要回执、是否需要截图、是否需要裁判确认）由动物的 `execution` 切面声明，不存在所有技能统一的五步。

---

## 8. 一次命令的处理循环

```text
命令（人工动作 / ingest 已接纳事实 / 裁判决定）
  │ 1. 身份、权限、revision 校验
  │ 2. 写入记录（声明、事实、决定、回执、随机锁定）—— 仅此一步改输入
  ▼
derive(ruleSet, records)                          纯函数，同步，无 I/O
  │ 授予 → 窗口 → 目标解析 → ①–⑦ 管线 → 应有义务
  ▼
reconcile(obligations.wanted, obligations.recorded)
  ▼
同事务保存：房间记录 + 义务 + （内测）消费游标与证据
  ▼
提交后：按视角投影、推送、通知
```

`TournamentEngine.action` 末尾的 7 个刷新函数和三份“哪些动作需要重算”的名单消失：每次命令都推导一次。内测两处重复的 8 个 `applyIngestXxxEvidence` 调用变成：证据适配器把已接纳事实写成记录，然后同样走 `derive → reconcile`。

推导结果按（ruleSetDigest、记录摘要）缓存，供同一命令内的多次读取（视角投影、通知）复用。

---

## 9. 目录、契约与数据

```text
lib/rules/
  contracts.mjs            JSDoc 类型：Definition、Instance、Use、Effect、Obligation、Window
  kernel/
    lifecycle.mjs          Match / Game 状态机与 advance 门禁表
    timeline.mjs           回合时间线接口与三态
    windows.mjs            窗口代数
    grants.mjs             native / copy / symbiosis 授予推导
    derive.mjs             derive() 入口
    pipeline.mjs           ①–⑦ 阶段
    obligations.mjs        调和
    ruleset.mjs            装配、静态检查、digest、历史编号映射
  interactions/            immunity / reflection / armor / duck-sharing 的算法
                           （从 reflectionLayerLedger、reflectionScoreLedger、duckSharingGroups 迁入）
  archetypes.mjs           十一种原型预设
  animals/<animalKey>.mjs  28 个模块，每个 < 800 行，可带私有辅助模块
  adapters/
    legacy-room.mjs        旧 room.current → records；instances → 旧 skills[] 投影
    manual-timeline.mjs    主站人工事实 → 时间线
    ingest-timeline.mjs    内测已接纳事实 → 时间线
```

依赖方向只向下：`adapters → kernel → interactions`，`animals → contracts/archetypes`。动物模块之间不互相导入；需要看其他实例时经 `ctx.instances`。

**数据**：前期不改存储形状。`legacy-room` 适配器把 `skills[]` 拆读为“声明 + 审批决定 + 回执”，把 `combatEvents / eliminationRounds / battleReports / lionSurvivorBoards` 读为时间线事实。只有义务表需要新字段，可在 `room.current.obligations` 下增量添加。全部迁移完成后再评估是否改为原生记录形状。

**前端**：表单从 `declare.schema` 的公开投影生成；狮子、猴子、蝮蛇等复杂表单通过 `present.formKey` 指向专用组件。浏览器不收到执行代码或私密证据。

**两站**：`lib/rules` 由主站权威维护，以 digest 校验后移植内测；差异只在 `adapters/`。

---

## 10. 动物模块示例

示意 API，尚未实现。

**大象（被动触发）**

```js
export default defineAnimal({
  key: 'elephant', archetype: 'passiveTrigger',
  emit(inst, ctx) {
    const rank = ctx.placement.rankOf(inst.subject);
    if (rank <= 3) return [note(inst, 'elephant.top3')];
    return [score(inst, inst.subject, ctx.placement.base(rank - 2) - ctx.placement.base(rank), {
      round: ctx.timeline.eliminationRound(inst.subject),   // 未知时内核按需要生成 need
    })];
  },
});
```

首局上帝共生“淘汰早于第 9 回合不生效”不写在这里，由 §4.4 窗口过滤得到。

**狮子（定时指令）**

```js
export default defineAnimal({
  key: 'lion', archetype: 'timedCommand',
  declare: { stages: ['during'], charges: 1, schema: { gameRound: round({ min: 10 }) } },
  window: use => at(use.decl.gameRound + 1, 'recruitStart'),
  resolve(use, ctx) {
    const r = use.decl.gameRound + 1;
    if (ctx.timeline.endedBefore(r)) return notApplicable('lion.endedEarly');
    const board = ctx.timeline.boundary(r, 'recruitStart');
    return board.state === 'known' ? bound(lastLiving(board.value)) : need(board.request);
  },
  emit: (use, ctx, target) => [constraint(use, target, 'lion.eliminate', { tags: ['directed'] })],
  execution: { notify: 'actualTarget', acknowledge: true, confirm: 'judge' },  // 两步执行：通知→回执→裁判确认
});
```

熊免疫、奇数层反弹改为淘汰发动者，由③的拦截链完成，狮子模块不感知。

**臭鼬（声明式拦截）**

```js
export default defineAnimal({
  key: 'skunk', archetype: 'declaredInterceptor',
  declare: { stages: ['pre'], charges: 1, targets: { count: 1, allowSelf: true, directed: true } },
  intercept: { slot: 'reflection', appliesTo: (effect, use) => effect.recipient === use.decl.targetId },
});
```

翻转、逐层一半收益、场内 ±0.5 与反噬的算法在 `interactions/reflection.mjs`，所有臭鼬实例（原生、复制、共生）共用。

**鹦鹉（元能力）**

```js
export default defineAnimal({
  key: 'parrot', archetype: 'meta',
  declare: { stages: ['pre'], charges: 1, targets: { count: 1, allowSelf: false },
             validate: (use, ctx) => ctx.pickOf(use.decl.targetId) !== 'parrot' || reject('parrot.noParrot') },
  grants: (use, ctx) => [{ definition: ctx.pickOf(use.decl.targetId), origin: 'copy' }],
});
```

**鸳鸯（终局汇聚）**

```js
export default defineAnimal({
  key: 'mandarin-duck', archetype: 'finalizer',
  declare: { stages: ['pre'], charges: 1, targets: { count: 1, allowSelf: false, directed: true } },
  emit: (use, ctx) => bitterPairBonus(use, ctx),          // 第 7、8 名各 +1
  finalize: { slot: 'share', edge: use => [use.subject, use.decl.targetId] },  // 内核按连通组统一平分
});
```

---

## 11. 迁移顺序

按用户确认 D3，直接在内测分支实施，不保留旧引擎解释旧规则房间。分 9 个阶段（0 准备与对拍语料 → 1 授予与时间线 → 2 计分管线与 16 只计分动物 → 3 拦截链/河豚/鸳鸯 → 4 约束与义务 → 5 切换权威 → 6 证据统一入口 → 7 结构收尾 → 8 上线），全程影子对拍。逐项步骤、验收和停止条件见[执行清单](animal-rule-engine-refactor-checklist-20261103.md)。

---

## 12. 验收重点

逐动物单测之外，必须覆盖组合：三层反弹（原生→复制→共生）、熊+乌龟+臭鼬同一接收者、复制鼠鼠与原生鼠鼠同目标、三人鸳鸯及平分后的反弹收益、河豚多名幸存者与复制河豚二次引爆、首局共生第 9 回合边界、狮子迟到榜单与更正、火烈鸟零击杀在覆盖未闭合时不扣分、锦鲤重试不重掷、义务摘要变化后旧回执不继承、撤回后重放不复活、窄视角隐私。

## 13. 用户确认（2026-11-03）

1. **D1**：说明文字可在迁移中按需改写；对拍只比数值与结构。
2. **D2**：反弹层固定为结算规则顺序（原生 → 复制 → 共生），不与声明或审批先后关联。
3. **D3**：不支持旧规则房间；新引擎直接在内测分支启用，已归档局只读已保存结果。

## 14. 本轮范围

- 只读调查主站 `master` 与内测工作区源码；未修改产品源码、未读生产库、未重启服务。
- 其他会话在主站有未提交修改（`dist/js/tournament/skill-*.js`、`tests/ui/two-step-execution-ui.test.mjs`、主进度文件），本轮未触碰；主进度文件的 checklist 条目留待主 Agent 统一补登。
- 本稿是设计建议，不构成已实现事实；确认后的结论再提炼到 `project/docs/architecture/`。

---

## 15. 可维护性与扩展（为后续新事实、新能力设计）

目标：以后多数新内容只加数据或单个模块，不改内核，也不改其他动物。

### 15.1 扩展阶梯

| 级别 | 例子 | 需要改动 | 用户确认 |
|---|---|---|---|
| L1 新动物，复用已有事实/效果/约束 | 又一个“击杀某人加分”的动物 | 1 个动物模块 + 图鉴资料 + 一致性测试 | 规则、臭鼬、素材、实战四道门 |
| L2 新事实 | 新采集的“刷新次数”“饰品选择” | 事实目录 1 条 + 来源映射（人工表单和/或 ingest 声明种类） | 来源与可见性 |
| L3 新约束 | “本回合不能卖随从” | 约束目录 1 条（反弹后的反向/改向、合规事实、罚分、通知模板） | 反弹语义 |
| L4 数值调整 | 火烈鸟 1.5 → 2 | 参数 + RuleSet 版本号 | 规则 |
| L5 新交互语义 | 新拦截阶段、新授予来源、改拦截顺序 | 内核 | 必须，属停止条件 |

架构的验收标准之一：L1–L3 不需要碰 `lib/rules/kernel/`。

### 15.2 事实目录：新事实只登记一次

现状：内测 `services/ingest/evidence-rules.mjs` 的 `ANIMAL_RULE_DEPENDENCIES` 是一张手写的“动物 → 声明种类/摘要段”读取权限表，与规则代码实际读了什么没有任何关联，新增事实或动物时两边都要记得改。

改为每种事实在 `lib/rules/facts/` 登记一次：

```js
defineFact({
  kind: 'board.recruitStart',          // 稳定名
  scope: 'turn',                       // turn | turnPlayer | player | game | event
  shape: { players: [{ playerId, place, health }] },
  boundary: 'recruitStart',            // 落在时间线哪个边界
  coverage: null,                      // 可证明“未发生”的覆盖指标；没有则只能证明发生
  visibility: 'judge',                 // public | judge | owner_private
  sources: {
    manual: { formKey: 'lion-board', authority: 'judge' },
    ingest: { claimKinds: ['leaderboard.snapshot'], sections: ['players'] },
  },
  merge: 'humanOverAuto',              // 人工记录优先，自动证据不能覆盖
});
```

- 时间线提供通用查询：`ctx.facts.get(kind, key)`、`ctx.facts.list(kind, window)`、`ctx.facts.coverage(kind, window)`，统一返回三态。§4.3 的具名方法改为这些查询之上的薄封装。
- 动物声明 `uses: ['kill', 'eliminationRound', ...]`。`ctx.facts` 只允许读已声明的种类（测试与开发模式下读未声明种类直接报错），于是依赖清单不可能和代码漂移。
- `ANIMAL_RULE_DEPENDENCIES` 改由定义推导：动物的 `uses` 对应的 `sources.ingest` 并集。
- 人工登记表单由 `sources.manual.formKey` 指向；某站点缺少某事实的全部来源时，启动检查报错，而不是运行时缺证。
- 首批事实（从现行代码整理）：最终名次、淘汰回合、击杀、伤害、战斗胜负、实际对手、招募开始榜单、开局护甲、终局护甲、可击杀存活、种族数量、升本、升本能力、上怪、黑暗之赐次数、上场随从数、终局/提前结束、河豚爆炸前名次、击杀覆盖。

### 15.3 约束目录：场内规则只登记一次

现状：反弹后的约束文案与反向规则写死在 `runtimeSkillEffect`（例如“小猫反弹后改为必须升级酒馆”），违规罚分种类写死在 `FORMAL_EXECUTION_PENALTY_REQUIREMENTS`。

```js
defineConstraint({
  rule: 'tavern.noUpgrade',
  onReflect: { inverse: 'tavern.mustUpgrade' },   // 或 { redirect: 'source' }
  compliance: { fact: 'tavern.upgrade', check: (fact) => fact.upgraded ? 'violated' : 'satisfied' },
  exceptions: ['tavern.affordability'],
  penalty: { requirement: 'do_not_upgrade_tavern', delta: -3 },
  notice: 'constraint.tavern.noUpgrade',
});
```

反弹拦截器只读 `onReflect`，不再按动物分支；罚分种类表由约束目录推导。现有约束：裁决淘汰（改向）、禁止升本 ↔ 必须升本（互为反向）、最多 6 随从（改向）、前两回合不得上怪（反向为必须上怪）、黑暗之赐最多两次（改向）。

### 15.4 交互策略必须显式声明

每个定义有必填的 `interactions` 块，**不提供默认值**：

```js
interactions: {
  targeting: 'bearBlocks' | 'notDirected',      // 熊能否阻止被选为目标
  immunity:  'perRecipient' | 'none',           // 熊免疫
  reflection:'flipScore' | 'constraint' | 'none',// 臭鼬：积分翻转 / 按约束目录 / 不受影响
  armor:     'perRecipient' | 'none',           // 乌龟
  copy:      'allowed' | 'forbidden',           // 鹦鹉能否复制
  symbiosis: 'window' | 'forbidden',            // 上帝能否借用；首局按授予窗口
}
```

缺一项即注册失败。这把[新动物规则](../../../docs/testing/new-animal-checklist.md)里“明确熊免疫、乌龟修正、臭鼬反转、鹦鹉复制和上帝共生”从人工清单变成机器检查，并直接驱动 §15.6 的交互测试矩阵。单条效果可以在此基础上用标签覆盖（例如说明性 0 分记 `undirected`），但只能用目录中已有的标签。

### 15.5 参数与规则版本

- 数值放 `params`，逻辑只读参数：狮子 `minRound: 10`、火烈鸟 `killReward: 1.5, zeroKillPenalty: -1.5`、大象 `promote: 2, minRank: 4`、共生首局 `symbiosisFirstRound: 9`、执行罚分 `-3` 等。
- `RuleSet = { version, kernelVersion, animals: { key: { version, params } }, facts, constraints }`，`digest` 覆盖全部内容。
- **按局冻结**：Game 进入 pregame 时把 RuleSet 版本写进本局记录，进行中的局不受中途发布影响，下一局起使用新版本。归档局只保存结果与 digest（D3：不重算旧局）。
- 数值调整 = 改参数 + 升版本 + 更新对应测试期望，无需改模块代码。

### 15.6 一致性测试套件

`tests/rules/kit/` 提供：

- **场景构造器**：`scenario().players(8).pick('A', 'lion').copy('B', 'A').god('mouse', { bind: 'C' }).declare('A', { gameRound: 10 }).fact('kill', {...}).decide(...)`，产出房间与记录，不依赖 HTTP。
- **`describeAnimal(definition, { baseline, expected })`** 根据定义自动生成：
  1. 确定性：同一输入推导两次结果相同；
  2. 事实顺序无关：打乱事实数组顺序结果不变；
  3. 重放幂等：同一命令重复提交不产生新义务、新效果；
  4. 缺证不当零：逐个移除 `uses` 中的事实，结果必须是 `need` 或 `notApplicable`；
  5. 越权读取：读取未声明事实时报错；
  6. 交互矩阵：按 `interactions` 生成熊接收者、乌龟接收者、臭鼬 1/2/3 层、鹦鹉复制、首局共生第 8/9 回合、后续局共生；
  7. 隐私：无权视角的投影中没有私密目标或证据；
  8. 撤回：撤回后效果与义务消失，历史保留。

  作者只需提供一个基线场景和矩阵各格的期望数值（表格形式）。新动物因此自动获得几十条组合测试。

### 15.7 启动与 CI 检查（registry lint）

注册 RuleSet 时检查：键与历史编号唯一；`interactions` 完整；`uses` 中的事实都在目录中，且在当前站点至少有一个来源；约束存在且反向成对；参数满足 schema；效果标签、管线阶段、义务种类都是已知值；`released` 状态的动物在图鉴 `roles.js`、前端表单注册表和测试目录中都有对应项；推导出的 `ANIMAL_RULE_DEPENDENCIES` 与 ingest 使用的一致。任何一项失败，启动与测试都失败。

### 15.8 发布状态

定义带 `status: 'draft' | 'testing' | 'released' | 'retired'`，以及抽选属性（如 `draft: { firstGameDrawable: false }`，取代 `FIRST_ROUND_DRAW_EXCLUSIONS`）。`draft`/`testing` 只出现在测试、演示和内测测试房间；正式抽选与选禁池只取 `released`；`retired` 仅供历史显示。新动物可以先合入代码、在测试房实战，通过四道用户确认门后再改为 `released`，不需要长期分支。

### 15.9 脚手架与报告

- `node tools/rules/new-animal.mjs <key> --archetype=<原型>`：生成模块骨架（所有必填项留 TODO 且注册检查会失败，直到填完）、`describeAnimal` 测试文件、图鉴占位与场景 fixture；键已存在时拒绝。
- `node tools/rules/new-fact.mjs <kind>`、`new-constraint.mjs <rule>`：同理。
- `node tools/rules/report.mjs`：输出“动物 × 事实 × 来源 × 交互策略 × 状态”矩阵到 `zoo-work/logs/rules/report/`，供设计评审和手册核对，不提交生成物。

### 15.10 模块规范

- 文件头注明规则来源（议题编号、规则版本、最后确认日期）。
- 文案模板与逻辑分开（`present.texts`），D1 之后改文案不需要碰计算代码。
- 动物之间禁止互相导入；共用算法放 `lib/rules/shared/` 并单独测试。
- 单个动物模块一般 ≤ 300 行；超过时拆到 `animals/<key>/` 私有目录，入口仍唯一。

## 16. 测试架构

测试只经公开入口验证行为：内核单元 → 动物一致性（`describeAnimal`）→ 组合场景 → 房间流程 → HTTP 与隐私 → 页面（导入真实 ESM 模块）→ 采集适配器。禁止源码文本切片、`vm` 执行生产源码、说明文案断言、HTML 哈希冻结和数字动物编号；冲突时以用户约定 > 图鉴规则 > 实现 > 测试为准。现有测试的问题清单、分诊分类、棘轮检查器、隔离区与完整编写约束见[执行清单](animal-rule-engine-refactor-checklist-20261103.md) §T、0.11–0.14、7.8–7.11 与 §N。
