# 规则引擎阶段3：交互与统一投影

范围：执行清单3.1–3.6；以2026-11-04调整清单和D1–D12为准。工作区`zoo-work/workspaces/rule-engine/wt`，分支`topic/rule-engine`。本记录不表示阶段4–8或线上切换已完成。

日志根：`zoo-work/logs/rule-engine/stage3/`。阶段开始19:24 UTC；3.1–3.4本轮时间盒至22:24 UTC。

## 实现

- 熊、臭鼬、乌龟只注册薄动物定义；公共交互按免疫→反弹→玄甲处理。原生→复制→共生层序不看审批先后；同来源、同目标且窗口重叠的独立反弹保留冲突。
- 乌龟正分除数、臭鼬积分除数/非积分收益与鸳鸯苦命奖励均读取动物params；自定义参数行为测试通过，算法没有旧数值默认。
- 保护使用授予与技能窗口交集。熊/龟合法跨来源光环合并为一次；未知回合保留因果事实查询，部分窗口无法判定时补证，不能借trace默认100回合结算。
- 派生收益不再反弹，仍受免疫/玄甲影响。继承父事件时验证父效果和事实依赖归属，不扩大臭鼬的uses能力。
- 河豚批次在Emit之前统一名次、淘汰与规则终局；不制造真实击杀。多名幸存者缺最终相对名次时阻塞；一/零幸存者采用爆炸终点，允许已淘汰冠军。
- puffer.input仅保逐事件events/physicalEvents，先按因果存活排除来源，再判断归因/边界/同回合顺序。删除本阶段早期单event与测试fallback；更早幽灵候选被排除后可选中后续真实死亡。
- 事实facade的withProjection、restrict及读取器内部查询共用投影；公开deriveScores返回的facts/timeline也使用最终投影。原始物理输入独立读取，避免把规则输出重新当来源。
- 河豚后已出局者的后续击杀、伤害、生存与战报按统一投影停用；保留原始记录，撤回/更正后重评。D5显式人工淘汰回合继续优先。
- 鸳鸯真实无向edge去重，苦命奖励只给实际7/8绑定。平均快照包括基础、普通技能、已完成反弹收益及修正；按连通组一次平均，罚分最后加入。
- 鸳鸯final差值先免疫/玄甲，再按实际差额逐层派生交替半收益；成员差值不翻转，派生收益不回流平均。未被保护改变的final项保存同一个精确平均基准。
- 未触发拦截器输出零分说明；河豚真实保护/自身反弹即使无收益也记作已触发。
- kernel中旧熊专用查询已删除；仅对拍工具保留临时旧形状，切换时删除。旧引擎与ingest规则实现未修改。

## 验证与审核

- 原16动物80个保护/鼬矩阵全部启用，无pending通过；16动物及kit456/456通过，`matrix-affected.tap`，精确身份见`matrix-enablement-evidence.json`。
- 代表矩阵修前112/122（10失败）、修后122/122；派生因果授权回归保留RED，不以跳过消除失败。
- 鸳鸯新动物26项及纯图归约、保留旧接线测试：`duck-migration-final.tap`，41/41，0失败/跳过/取消。环仅为纯图算法输入，不声称三份鸳鸯授予在现行选角可达。
- 事实投影专项覆盖raw与restricted读、护甲上下文、边界回合、幽灵死亡撤回和伤害entry攻击者。`duck-projection-final.tap`是其较早32/32联合检查，最终受影响运行另记下方。
- 独立审核：`independent-review.md`；公开复现保留`independent-projection-red-observations.json`与`independent-projection-green.json`。RED为原修复前工具观察的修后转录，未声称回退重跑。
- 独立审核曾发现二次幽灵引爆、幽灵死亡错误关局、伤害entry攻击者未进入过滤；都保留原始来源并按统一因果资格修复，最终复核见阶段门槛。
- 最终公开四例`independent-projection-current.json`全部resolved，4例公开facts/timeline与返回投影一致；D5人工更正、撤回恢复也已复核。河豚自有43/43与拦截器192/192均零跳过。
- 最终受影响51文件1043/1043通过（`final-gates/affected.tap`）；lint、source通过。check:tests发现纯图测试2处私有导入，改走公开动物finalize切面后0增长；保留`tests-private-import-red.log`及1/1复验。
- 首次smoke554/556，2项教程出现新回归：覆盖候选适配器创建的context缺compiled interactions，火烈鸟查保护时返回500；保留原始`smoke-2026-11-04T20-50-57-294Z.*`与`coverage-runtime-red.tap`。
- 修复：计分/覆盖候选共用activation-runtime的激活、保护层与Placement；纯animals/implementations列表共用于启动和适配器，消除直接导入bootstrap造成的TDZ环（`activation-runtime-affected.tap`保留RED）。只补现有入口，无Emit/覆盖递归、无新增房间动作/字段；独立审核已复核。
- 最终53文件1075/1075，零失败/跳过/取消（`final-gates/affected-final.tap`）；lint-final、source-final、tests-final全部通过。smoke556/556、45/45文件全绿：`smoke-2026-11-04T21-05-55-048Z.*`。前次失败不被复验覆盖。
- 首次ingest1426/1429，3项两人HTTP/SSE场景失败：公共pre-Emit运行时误带计分分表人数校验。仅将分表校验移回runPipeline，未改fixture、未补假选手；3完整失败文件及pipeline联合51/51，`partial-roster-affected.tap`，静态`*-qualified.log`全过。原失败`ingest-2026-11-04T21-06-46-211Z.*`保留，完整ingest复验另记门槛。
- 默认并发12全量出现文件超时后主动中止，保留`all-default12-aborted-*`和事件目录；未计通过。改用阶段2最终已用的运行器并发8，不改变文件/套件时限。
- 首轮完整all7412/7454，39失败、3跳过、0超时/取消/未运行；`all-2026-11-04T21-22-40-046Z.*`。独立比对确认新增恰15项旧臭鼬入口，因无覆盖需求仍编译无关拦截器；增加纯需求短路，原测试不改。37/37复验与`*-frozen.log`静态通过。旧24失败保留，账户导入本次通过；首轮完整比对见`independent-all-comparison-first-stage3-red.*`。

## 测试处置

旧数学断言迁到公开新引擎；旧鸳鸯成就/归档owner接线两个测试保留到阶段5，不把它们当新消费链已切换的证据。

Test-removed: tests/unit/rules/animals/elephant.test.mjs#elephant architecture §15.6: all eight contracts and nine interaction entries → five unimplemented interceptors stay explicit pending metadata — 替代同文件real interceptor checks execute without pending及五个实际交互格。
Test-removed: tests/unit/duck-connected-settlement.test.mjs#copied duck binding p1 shares three untouched totals once with full precision — 替代mandarin-duck#copied connected group及sharing graph的order invariance。
Test-removed: tests/unit/duck-connected-settlement.test.mjs#copied duck binding p3 shares three untouched totals once with full precision — 替代mandarin-duck#copied connected group及describeAnimal determinism/replay。
Test-removed: tests/unit/duck-connected-settlement.test.mjs#separate groups stay separate and a three-binding cycle shares each member only once — 替代mandarin-duck#native and copied bindings form separate groups及sharing graph#cycle with a separate component。
Test-removed: tests/unit/duck-connected-settlement.test.mjs#decimal adjustments cannot make members of one sharing group differ by floating point cancellation — 替代mandarin-duck#positive and negative decimal adjustments。
Test-removed: tests/unit/duck-connected-settlement.test.mjs#unlucky bonus belongs to the real bottom pair and enters the group total before sharing — 替代mandarin-duck#only a real bottom pair earns unlucky reward。
Test-removed: tests/unit/duck-connected-settlement.test.mjs#group sharing preserves immunity, turtle protection and one reflection reward per actual change — 替代mandarin-duck五格交互及positive final delta after turtle。
Test-removed: tests/unit/duck-wolf-rework.test.mjs#duck averages final scores including mouse, theft, panda and judge adjustments — 替代mandarin-duck#mouse, theft, panda and judge corrections，保留数值与重排不变；说明文字按D1不冻结。

## 阶段门槛

- 最终源码受影响53文件1075/1075；后续分表校验与无需求短路分别51/51、37/37。最终lint/source/check:tests均通过，日志`final-gates/*-frozen.log`；测试棘轮0增长、37 reductions，不代表全仓违规清零。
- 最终smoke：556/556、45/45文件、0跳过，`final-gates/smoke-2026-11-04T21-37-59-937Z.{json,tap}`。
- 完整ingest：1429/1429、160/160文件、0跳过，`final-gates/ingest-2026-11-04T21-15-26-810Z.{json,tap}`；最后短路后的完整all也执行全部采集文件，未见新增失败。
- 最终all：7427/7454、24失败、3跳过、0取消/超时/未运行，`final-gates/all-2026-11-04T21-31-44-141Z.{json,tap}`。全量未通过。
- 独立精确比对`final-gates/independent-all-comparison-final.{json,md}`及`-explanation.json`：相对阶段2新增0，原24失败与3跳过保留；雄鸡demo错误仅随机UUID变化，账户导入仅本次通过。首次39失败原始证据未覆盖。
- **停止：清单§L4曾触发。** 覆盖context修复后阶段门槛仍在ingest发现回归，分表校验修复后首轮完整all仍新增15失败；第三次短路修复恢复无新增，不能追溯取消“连续两次修复后仍未通过”的停止报告要求。独立审核结论见`independent-review.md`末节。
- 本次保存为可恢复提交，不勾3.1–3.6或阶段门槛；A3参考对拍本阶段尚未运行，阶段4–8未开始。push因GitHub TLS握手失败尚未完成，直连和既有系统代理均失败；未更改全局网络配置或关闭证书验证。
- 逐项复核仍有缺口：3.1新targetAvailability已有定向/非定向及窗口测试，但旧目标选择入口尚未切换，依D10/B4留待阶段5删除，不把新查询等同旧入口替代完成；3.6有pipeline未触发说明专项。E4超200行的elephant/peacock/wolf均已用矩阵，全面去重检查未完成。
- 建议用户确认继续后：先完成阶段3唯一一次A3及差异判读，补齐逐项验收与测试体量检查，再决定阶段3门槛；保持D10冻结和阶段5统一切换边界，不修旧引擎、不补历史兼容。目标仍为阶段0–8全部完成。

E1旧语料删除此前两次被自动审批拒绝（blocked by policy），无删除发生，继续保持未勾选。E3阶段0/1原5份979行收拢为39/57行两份，5条Test-removed原文保留；详细分诊原字节移到test-triage/triage-review-20261103.md，SHA256与原文件相同。阶段0–3目前各一份且≤150行。E2已清10份成功中间日志639635字节，保留最终替代、失败与门槛；清单和SHA见`e2-previous-stages-cleanup.json`，全项目清理及阶段4–8继续。

## 移入 beta 后复验（2026-11-05）

- 规则目录已按调整三移至 `src/main/server/engine/rules/`，规则测试及 fixtures 移至 `src/test/server/engine/rules/`。
- 交互与规则测试 1041/1041，通过；全量1146/1146（guard105/105、规则测试1041/1041）、冒烟 17/17，零失败、取消、跳过和 TODO。
- lint、源码、导入、语法与规则边界检查通过；规则边界 94 个模块零违规。
- 4.4 的局后核对回归已用最小修补恢复；该修补只区分击杀事实和独立护甲/勇气报告，不扩大 coverage 权威。
