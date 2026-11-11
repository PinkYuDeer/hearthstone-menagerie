# 关键行为与重构门槛（2026-11-05）

所有条目标 `guard`；依据优先用户约定，其次当前图鉴。测试层为公开房间 API → 结算，HTTP 项使用实际路由；不直接调用计分函数或修改房间内部状态。动物数字兼容集中在 support/animals.mjs，业务用 animalKey。编号与测试标题一一对应；已知不符编号、证据及 TODO 在 beta-guard-baseline-20261105.md。

| 编号 | 一句话行为 | 依据 | 层级 | 组件 | 门槛 |
|---|---|---|---|---|---|
| A01-1 | lion（原生）：裁决按生效轮完整存活榜确定末位，技能不直接加分。 | roles.js / lion 图鉴 | 房间 API | animal-sources | guard |
| A01-2 | lion（复制）：裁决按生效轮完整存活榜确定末位，技能不直接加分。 | roles.js / lion 图鉴 | 房间 API | animal-sources | guard |
| A01-3 | lion（共生）：裁决按生效轮完整存活榜确定末位，技能不直接加分。 | roles.js / lion 图鉴 | 房间 API | animal-sources | guard |
| A02-1 | elephant（原生）：第4名庇护按第2名基础积分7分结算，实际名次仍为4。 | roles.js / elephant 图鉴 | 房间 API | animal-sources | guard |
| A02-2 | elephant（复制）：第4名庇护按第2名基础积分7分结算，实际名次仍为4。 | roles.js / elephant 图鉴 | 房间 API | animal-sources | guard |
| A02-3 | elephant（共生）：第4名庇护按第2名基础积分7分结算，实际名次仍为4。 | roles.js / elephant 图鉴 | 房间 API | animal-sources | guard |
| A03-1 | mouse（原生）：本人第4名与第2名目标交换基础积分，得7分。 | roles.js / mouse 图鉴 | 房间 API | animal-sources | guard |
| A03-2 | mouse（复制）：本人第4名与第2名目标交换基础积分，得7分。 | roles.js / mouse 图鉴 | 房间 API | animal-sources | guard |
| A03-3 | mouse（共生）：本人第4名与第2名目标交换基础积分，得7分。 | roles.js / mouse 图鉴 | 房间 API | animal-sources | guard |
| A04-1 | deer（原生）：本人第4名采用第2名目标的基础积分7分。 | roles.js / deer 图鉴 | 房间 API | animal-sources | guard |
| A04-2 | deer（复制）：本人第4名采用第2名目标的基础积分7分。 | roles.js / deer 图鉴 | 房间 API | animal-sources | guard |
| A04-3 | deer（共生）：本人第4名采用第2名目标的基础积分7分。 | roles.js / deer 图鉴 | 房间 API | animal-sources | guard |
| A05-1 | turtle（原生）：名次分不变，动物奖励减半、动物扣分免疫。 | roles.js / turtle 图鉴 | 房间 API | animal-sources | guard |
| A05-2 | turtle（复制）：名次分不变，动物奖励减半、动物扣分免疫。 | roles.js / turtle 图鉴 | 房间 API | animal-sources | guard |
| A05-3 | turtle（共生）：名次分不变，动物奖励减半、动物扣分免疫。 | roles.js / turtle 图鉴 | 房间 API | animal-sources | guard |
| A06-1 | weasel（原生）：本人加1且目标减1。 | roles.js / weasel 图鉴 | 房间 API | animal-sources | guard |
| A06-2 | weasel（复制）：本人加1且目标减1。 | roles.js / weasel 图鉴 | 房间 API | animal-sources | guard |
| A06-3 | weasel（共生）：本人加1且目标减1。 | roles.js / weasel 图鉴 | 房间 API | animal-sources | guard |
| A07-1 | parrot（原生）：复制鼠鼠并完成基础分交换；不能复制鹦鹉或自己。 | roles.js / parrot 图鉴 | 房间 API | animal-sources | guard |
| A07-2 | parrot（复制）：复制鹦鹉的申请被拒绝，名次分不变。 | roles.js / parrot 图鉴 | 房间 API | animal-sources | guard |
| A07-3 | parrot（共生）：复制鼠鼠并为共生者完成基础分交换；不能复制鹦鹉。 | roles.js / parrot 图鉴 | 房间 API | animal-sources | guard |
| A08-1 | cat（原生）：全场禁升本执行后不直接加减分。 | roles.js / cat 图鉴 | 房间 API | animal-sources | guard |
| A08-2 | cat（复制）：全场禁升本执行后不直接加减分。 | roles.js / cat 图鉴 | 房间 API | animal-sources | guard |
| A08-3 | cat（共生）：全场禁升本执行后不直接加减分。 | roles.js / cat 图鉴 | 房间 API | animal-sources | guard |
| A09-1 | rabbit（原生）：全场必升执行后不直接加减分。 | roles.js / rabbit 图鉴 | 房间 API | animal-sources | guard |
| A09-2 | rabbit（复制）：全场必升执行后不直接加减分。 | roles.js / rabbit 图鉴 | 房间 API | animal-sources | guard |
| A09-3 | rabbit（共生）：全场必升执行后不直接加减分。 | roles.js / rabbit 图鉴 | 房间 API | animal-sources | guard |
| A10-1 | fox（原生）：实际对手限6随从，执行本身不加减分。 | roles.js / fox 图鉴 | 房间 API | animal-sources | guard |
| A10-2 | fox（复制）：实际对手限6随从，执行本身不加减分。 | roles.js / fox 图鉴 | 房间 API | animal-sources | guard |
| A10-3 | fox（共生）：实际对手限6随从，执行本身不加减分。 | roles.js / fox 图鉴 | 房间 API | animal-sources | guard |
| A11-1 | bear（原生）：自己动物增减分与定向效果免疫。 | roles.js / bear 图鉴 | 房间 API | animal-sources | guard |
| A11-2 | bear（复制）：自己动物增减分与定向效果免疫。 | roles.js / bear 图鉴 | 房间 API | animal-sources | guard |
| A11-3 | bear（共生）：自己动物增减分与定向效果免疫。 | roles.js / bear 图鉴 | 房间 API | animal-sources | guard |
| A12-1 | skunk（原生）：反弹他人的减1使目标加1，反弹主体得0.5。 | roles.js / skunk 图鉴 | 房间 API | animal-sources | guard |
| A12-2 | skunk（复制）：反弹他人的减1使目标加1，反弹主体得0.5。 | roles.js / skunk 图鉴 | 房间 API | animal-sources | guard |
| A12-3 | skunk（共生）：反弹他人的减1使目标加1，反弹主体得0.5。 | roles.js / skunk 图鉴 | 房间 API | animal-sources | guard |
| A13-1 | viper（原生）：数字所指的真实目标扣2，主体不额外得分。 | roles.js / viper 图鉴 | 房间 API | animal-sources | guard |
| A13-2 | viper（复制）：数字所指的真实目标扣2，主体不额外得分。 | roles.js / viper 图鉴 | 房间 API | animal-sources | guard |
| A13-3 | viper（共生）：数字所指的真实目标扣2，主体不额外得分。 | roles.js / viper 图鉴 | 房间 API | animal-sources | guard |
| A14-1 | monkey（原生）：八人名次全部猜中加8。 | roles.js / monkey 图鉴 | 房间 API | animal-sources | guard |
| A14-2 | monkey（复制）：八人名次全部猜中加8。 | roles.js / monkey 图鉴 | 房间 API | animal-sources | guard |
| A14-3 | monkey（共生）：八人名次全部猜中加8。 | roles.js / monkey 图鉴 | 房间 API | animal-sources | guard |
| A15-1 | pangolin（原生）：除发动者外前两回合不能上场，执行本身不加减分。 | roles.js / pangolin 图鉴 | 房间 API | animal-sources | guard |
| A15-2 | pangolin（复制）：除发动者外前两回合不能上场，执行本身不加减分。 | roles.js / pangolin 图鉴 | 房间 API | animal-sources | guard |
| A15-3 | pangolin（共生）：除发动者外前两回合不能上场，执行本身不加减分。 | roles.js / pangolin 图鉴 | 房间 API | animal-sources | guard |
| A16-1 | goshawk（原生）：严格高于主体初始护甲者限黑暗之赐，执行本身不加减分。 | roles.js / goshawk 图鉴 | 房间 API | animal-sources | guard |
| A16-2 | goshawk（复制）：严格高于主体初始护甲者限黑暗之赐，执行本身不加减分。 | roles.js / goshawk 图鉴 | 房间 API | animal-sources | guard |
| A16-3 | goshawk（共生）：严格高于主体初始护甲者限黑暗之赐，执行本身不加减分。 | roles.js / goshawk 图鉴 | 房间 API | animal-sources | guard |
| A17-1 | wolf（原生）：真正击杀三名指定目标之一加2。 | roles.js / wolf 图鉴 | 房间 API | animal-sources | guard |
| A17-2 | wolf（复制）：真正击杀三名指定目标之一加2。 | roles.js / wolf 图鉴 | 房间 API | animal-sources | guard |
| A17-3 | wolf（共生）：真正击杀三名指定目标之一加2。 | roles.js / wolf 图鉴 | 房间 API | animal-sources | guard |
| A18-1 | spider（原生）：自己真正击杀中毒目标加1，其他凶手扣2。 | roles.js / spider 图鉴 | 房间 API | animal-sources | guard |
| A18-2 | spider（复制）：自己真正击杀中毒目标加1，其他凶手扣2。 | roles.js / spider 图鉴 | 房间 API | animal-sources | guard |
| A18-3 | spider（共生）：自己真正击杀中毒目标加1，其他凶手扣2。 | roles.js / spider 图鉴 | 房间 API | animal-sources | guard |
| A19-1 | mandarin-duck（原生）：第4名与第2名最终分5与7在终结步骤平分为6。 | roles.js / mandarin-duck 图鉴 | 房间 API | animal-sources | guard |
| A19-2 | mandarin-duck（复制）：第4名与第2名最终分5与7在终结步骤平分为6。 | roles.js / mandarin-duck 图鉴 | 房间 API | animal-sources | guard |
| A19-3 | mandarin-duck（共生）：第4名与第2名最终分5与7在终结步骤平分为6。 | roles.js / mandarin-duck 图鉴 | 房间 API | animal-sources | guard |
| A20-1 | panda（原生）：第4名自身不加分，高名次者减1低名次者加1。 | roles.js / panda 图鉴 | 房间 API | animal-sources | guard |
| A20-2 | panda（复制）：第4名自身不加分，高名次者减1低名次者加1。 | roles.js / panda 图鉴 | 房间 API | animal-sources | guard |
| A20-3 | panda（共生）：第4名自身不加分，高名次者减1低名次者加1。 | roles.js / panda 图鉴 | 房间 API | animal-sources | guard |
| A21-1 | hedgehog（原生）：单回合对主体造成至少10伤害者扣1且不重复。 | roles.js / hedgehog 图鉴 | 房间 API | animal-sources | guard |
| A21-2 | hedgehog（复制）：单回合对主体造成至少10伤害者扣1且不重复。 | roles.js / hedgehog 图鉴 | 房间 API | animal-sources | guard |
| A21-3 | hedgehog（共生）：单回合对主体造成至少10伤害者扣1且不重复。 | roles.js / hedgehog 图鉴 | 房间 API | animal-sources | guard |
| A22-1 | peacock（原生）：三个声明回合分别补齐种族数量，双方均达标时主体共加3。 | roles.js / peacock 图鉴 | 房间 API | animal-sources | guard |
| A22-2 | peacock（复制）：三个声明回合分别补齐种族数量，双方均达标时主体共加3。 | roles.js / peacock 图鉴 | 房间 API | animal-sources | guard |
| A22-3 | peacock（共生）：三个声明回合分别补齐种族数量，双方均达标时主体共加3。 | roles.js / peacock 图鉴 | 房间 API | animal-sources | guard |
| A23-1 | owl（原生）：分界轮之后主体获胜双方各加0.5。 | roles.js / owl 图鉴 | 房间 API | animal-sources | guard |
| A23-2 | owl（复制）：分界轮之后主体获胜双方各加0.5。 | roles.js / owl 图鉴 | 房间 API | animal-sources | guard |
| A23-3 | owl（共生）：分界轮之后主体获胜双方各加0.5。 | roles.js / owl 图鉴 | 房间 API | animal-sources | guard |
| A24-1 | rooster（原生）：第4名扣4，夺冠加2且有甲再加1。 | roles.js / rooster 图鉴 | 房间 API | animal-sources | guard |
| A24-2 | rooster（复制）：第4名扣4，夺冠加2且有甲再加1。 | roles.js / rooster 图鉴 | 房间 API | animal-sources | guard |
| A24-3 | rooster（共生）：第4名扣4，夺冠加2且有甲再加1。 | roles.js / rooster 图鉴 | 房间 API | animal-sources | guard |
| A25-1 | flamingo（原生）：指定目标击杀第三人，主体加1.5。 | roles.js / flamingo 图鉴 | 房间 API | animal-sources | guard |
| A25-2 | flamingo（复制）：指定目标击杀第三人，主体加1.5。 | roles.js / flamingo 图鉴 | 房间 API | animal-sources | guard |
| A25-3 | flamingo（共生）：指定目标击杀第三人，主体加1.5。 | roles.js / flamingo 图鉴 | 房间 API | animal-sources | guard |
| A26-1 | pufferfish（原生）：真实死亡与下一招募榜触发爆炸，按保护及死后榜确定最终名次。 | 用户约定 / 河豚真实死亡与下一招募榜 | 房间 API | animal-sources | guard |
| A26-2 | pufferfish（复制）：真实死亡与下一招募榜触发爆炸，按保护及死后榜确定最终名次。 | 用户约定 / 河豚真实死亡与下一招募榜 | 房间 API | animal-sources | guard |
| A26-3 | pufferfish（共生）：真实死亡与下一招募榜触发爆炸，按保护及死后榜确定最终名次。 | 用户约定 / 河豚真实死亡与下一招募榜 | 房间 API | animal-sources | guard |
| A27-1 | dog（原生）：可被击杀却存活的战斗每次加1。 | roles.js / dog 图鉴 | 房间 API | animal-sources | guard |
| A27-2 | dog（复制）：可被击杀却存活的战斗每次加1。 | roles.js / dog 图鉴 | 房间 API | animal-sources | guard |
| A27-3 | dog（共生）：可被击杀却存活的战斗每次加1。 | roles.js / dog 图鉴 | 房间 API | animal-sources | guard |
| A28-1 | koi（原生）：服务器双六加6且重试不重新掷骰。 | roles.js / koi 图鉴 | 房间 API | animal-sources | guard |
| A28-2 | koi（复制）：服务器双六加6且重试不重新掷骰。 | roles.js / koi 图鉴 | 房间 API | animal-sources | guard |
| A28-3 | koi（共生）：服务器双六加6且重试不重新掷骰。 | roles.js / koi 图鉴 | 房间 API | animal-sources | guard |
| G01 | 免疫先于反射与护甲，受保护主体不获动物正负分。 | roles.js / bear、skunk、turtle | 房间 API | room-contracts | guard |
| G02 | 反射后再应用护甲，乌龟正分减半负分免疫。 | roles.js / skunk、turtle | 房间 API | room-contracts | guard |
| G03 | 鸳鸯平分→反弹→再平分一次，二次无反弹收益，保留精确分数。 | 用户约定 / K1；skunk-duck-sharing.html | 房间 API | room-contracts、duck-sharing-guards | guard |
| G03-1–8 | 推导页六例、反弹组内乌龟、组内有熊的八条公开动作guard；平分前分数由裁判公开 adjust 命令设置，结算投影须给出八条结果。 | 用户约定 / K1；阶段02第2步；阶段06任务3 | 房间 API | duck-sharing-guards | guard |
| G04 | 河豚真实死亡后使用下一招募榜，熊存活且已死者不复活。 | 用户约定 / 河豚真实死亡与下一招募榜 | 房间 API | room-contracts | guard |
| G05 | 已裁定的执行违规每次独立扣3分。 | roles.js / 技能执行违规 | 房间 API | room-contracts | guard |
| G06 | 鹦鹉复制授予目标真实技能并保留该技能次数与时机。 | roles.js / parrot | 房间 API | room-contracts | guard |
| G07 | 上帝由累计最低分绑定并共享最终分，共生技能授予被绑定者。 | roles.js / 上帝 | 房间 API | room-contracts | guard |
| G08 | 收到执行通知与实际执行是两步，未完成不得结算。 | 用户约定 / 两步执行 | 房间 API | room-contracts | guard |
| G09 | 狐狸招募对手仅预告，实际对位才产生执行通知；幽灵免检，可信时钟或真实终局闭窗后不能补回执，更正重推保留真实审计。 | 用户约定 / 事实guard5；README狐狸与时间模型 | 房间 API | room-contracts、notification-guards | guard |
| G10 | 兔子仅前一轮与生效轮要求收到通知；缺可信时钟以通用人工回合为准，陈旧战果不能打开或重开回执窗口。 | 用户约定 / 事实guard6；README兔子时钟 | 房间 API | room-contracts、notification-guards | guard |
| G11 | 狮子只能用生效轮真实完整存活榜裁决。 | roles.js / lion | 房间 API | room-contracts | guard |
| G12 | 未选完角色不得前进，赛前待审核不得开始游戏。 | 用户约定 / 房间流程 | 房间 API | room-contracts | guard |
| G13 | 赛前和赛后未发动名单须精确确认，过期名单拒绝。 | 用户约定 / 房间流程 | 房间 API | room-contracts | guard |
| G14 | 未完整登记名次不得进入赛后或结算。 | 用户约定 / 房间流程 | 房间 API | room-contracts | guard |
| G15 | 蜘蛛与雄鸡须提交实际触发或无触发局后核对。 | roles.js / spider、rooster | 房间 API | room-contracts | guard |
| G16 | 第一名雄鸡无甲也须记录夺冠护甲后才可结算。 | roles.js / rooster | 房间 API | room-contracts | guard |
| G17 | 选手战报待审，裁判批准后才参与计分且归属不串。 | 用户约定 / 战斗事实 | 房间 API | room-contracts | guard |
| G18 | 演示房公开动作可完整流转且不影响真实房间。 | 用户约定 / 演示 | 房间 API | room-contracts | guard |
| G19 | 实战铸币上限更正须重新审核且仅本人和裁判可见。 | docs/governance/user-agreements.md / 铸币上限 | HTTP | room-contracts | guard |
| G20 | 选手视角不暴露他人秘密目标、通知反弹层和内部效果明细或私密成就数值。 | 用户约定 / 四视角 | HTTP | room-contracts、notification-guards | guard |
| G21 | 裁判可核对完整通知与事实，观战不暴露秘密；结算公开后的通知明细按公开契约呈现。 | 用户约定 / 四视角 | HTTP | room-contracts、notification-guards | guard |
| G22 | 上帝操作权限属于房间上帝且共生来源不混淆。 | roles.js / 上帝；用户约定 / 四视角 | HTTP | room-contracts | guard |
| G23 | 归档局在后续局登记、结算和重载后保持原结果；合法名次更正后的提前/自动完赛也只读冻结名次、分数与上帝结果。 | 用户约定 / 归档不可重算 | 房间 API | room-contracts、settlement-authority-guards | guard |
| G24 | 赛后准备→结算预览→确认仅提交一次；缺证/冲突拒绝准备、快捷结算、确认与加赛归档，补证恢复。 | 用户约定 / 房间流程与事实池权威 | 房间 API | room-contracts、settlement-authority-guards | guard |
| G25 | 配置的可用动物池须为至少 15 个互不重复的合法动物身份，否则引擎与服务启动报错；三局顺序选禁需 6 禁 + 8 选 + 1 个未用上帝能力。 | 旧引擎启动校验（阶段 08 任务 2 恢复） | 房间 API、服务启动 | room-options-guards | guard |
| G26 | 采集只有 `companion` 与 `ingest_reconcile` 两种能力；已删除的 9 个分领域采集命令和能力名一律 403，不写入、不推导。 | 用户裁决 2026-11-10 / 一次上传一条命令只推导一次 | 房间 API | ingest-capability-guards | guard |
| G27 | 公开读取不改动存储房间；每次输出是调用方自己的可写副本，与存储和其他读取不共享对象（四视角、三局各阶段）。 | 阶段 08b 任务 2 / 公开读取只复制一次 | 房间 API | public-read-guards | guard |
| G28 | 河豚爆炸出局就结束能力：被炸出局的公鸡在爆炸后的实际首杀不触发仁，局后核对按爆炸推导范围以“无触发”结清；爆炸前的首杀照常触发（反例）。 | 用户决定 2026-11-10 / 河豚爆炸出局就结束能力 | 房间 API | puffer-blast-windows | guard |

## 采集

阶段05使用合成来源与真实上传/证据接纳接口；以下30组（原29组加蝮蛇裁判优先对照）覆盖上传契约和28种动物。规则结果必须实际断言，依赖齐备不能替代结果；缺证不视为零，人工更正优先。旧入口验证后，同一批场景由新入口重新验证。

| 编号 | 行为 | 组件 | 门槛 |
|---|---|---|---|
| I01 | 无效或已撤销设备凭证拒绝上传，不推进确认序号或改变原始证据。 | ingest-upload-contracts | guard |
| I02 | 相同上传重试只保存一次，确认序号和来源摘要不重复推进。 | ingest-upload-contracts | guard |
| I03 | 乱序上传不越过缺口，连续重传后按原始序号接纳。 | ingest-upload-contracts | guard |
| I04 | 非法帧、事件或对象字段原子拒绝，不妨碍后续合法上传。 | ingest-upload-contracts | guard |
| I05 | lion：真实生效轮八人榜进入事实后，裁决目标为仍存活的末位。 | ingest-animal-special-evidence | guard |
| I06 | elephant：来源实际名次参与庇护计分，声明不代替死亡。 | ingest-animal-evidence | guard |
| I07 | mouse：来源实际名次参与互换，采用真实目标名次。 | ingest-animal-evidence | guard |
| I08 | deer：来源实际名次用于联动分数。 | ingest-animal-evidence | guard |
| I09 | weasel：真实终局和目标事实支持窃取计分。 | ingest-animal-special-evidence | guard |
| I10 | parrot：已接纳复制授予与来源事实共同产生实际复制结果。 | ingest-animal-special-evidence | guard |
| I11 | cat：实际升本证据用于禁升本规则评估。 | ingest-animal-evidence | guard |
| I12 | rabbit：实际升本或不能升本证据用于必升本规则评估。 | ingest-animal-evidence | guard |
| I13 | fox：真实对位及开场阵容用于目标和限制评估。 | ingest-animal-evidence | guard |
| I14 | skunk：真实伤害与动物作用用于反弹结果，不以设备结论代计分。 | ingest-animal-evidence | guard |
| I15 | viper：保存真实回合榜位，按裁判确认的对象计分；榜位一致时被确认者扣2分。 | ingest-animal-evidence | guard |
| I16 | monkey：来源实际名次用于预测命中计分。 | ingest-animal-special-evidence | guard |
| I17 | goshawk：完整初甲与真实主动选择观测用于限制评估。 | ingest-animal-evidence | guard |
| I18 | wolf：真实击杀事实用于登记狩猎结果。 | ingest-animal-evidence | guard |
| I19 | spider：目标真实死亡与唯一击杀者用于投毒结果。 | ingest-animal-evidence | guard |
| I20 | mandarin-duck：真实名次与有效绑定用于最终平分。 | ingest-animal-evidence | guard |
| I21 | panda：真实淘汰时点与名次用于翻滚结果。 | ingest-animal-evidence | guard |
| I22 | hedgehog：来源实际伤害数值用于反甲阈值。 | ingest-animal-evidence | guard |
| I23 | peacock：真实开战种族数量用于声明回合计分。 | ingest-animal-evidence | guard |
| I24 | owl：真实战斗结果用于声明回合得分。 | ingest-animal-evidence | guard |
| I25 | rooster：真实生命、护甲或击杀事实用于五德对应结果。 | ingest-animal-evidence | guard |
| I26 | flamingo：真实目标击杀证据用于连结结果，缺覆盖不冒零击杀。 | ingest-animal-evidence | guard |
| I27 | pufferfish：真实死亡与死后下一招募榜用于爆炸推导。 | ingest-animal-evidence | guard |
| I28 | dog：真实开战可击杀、生还与保护观测用于存活奖励。 | ingest-animal-evidence | guard |
| I29 | bear、turtle、pangolin、koi：自动授予或服务器锁骰不伪造采集证据，其真实规则结果仍须验证。 | ingest-animal-special-evidence | guard |
| I30 | viper裁判优先：可信榜单第2名为A、裁判确认B时仍由B扣2分，榜单与裁判确认记录都保留；新层的裁判专见冲突标记在任务2验证。依据：用户约定2026-11-08。 | ingest-animal-evidence | guard |

## 页面

阶段 09 任务 1：房间页面会提交载荷的表单，每类一条。房间由服务器夹具经真实命令（含阶段 08b 存档与密封证据入口）生成，页面拿到的是该视角的公开投影；生产页面模块渲染、按真实按钮打开、填合法值提交，断言动作名与载荷完全相等，并把动作转给房间，服务器拒收即失败。DOM 替身在 `src/test/web/support/`。

| 编号 | 行为 | 动作 | 组件 | 门槛 |
|---|---|---|---|---|
| W01 | 选手本人技能声明：表单由动物声明生成，19 只可声明动物各填合法值后发出服务器接受的载荷（锦鲤带操作编号且重试沿用，A28）；9 只被动动物按钮禁用、不出表单。 | request_skill | room-declaration-forms | guard |
| W02 | 裁判编辑已接受的声明：带打开时的 revision；他人先改过则 409，保留新值。 | revise_skill | room-judge-forms | guard |
| W03 | 当前上帝（transfer_god 后的裁判）发动共生技能。 | request_god_skill | room-judge-forms | guard |
| W04 | 苍鹰开局后登记八人初始护甲，只带 initialArmorByPlayer。 | declare_hawk_armor | room-declaration-forms | guard |
| W05 | 狩猎/投毒选手登记对声明目标的击杀，待裁判核对。 | record_combat | room-record-forms | guard |
| W06 | 裁判登记关键战斗；必填项为空不提交。 | record_combat | room-record-forms | guard |
| W07 | 伴侣首局在共生绑定前结束：裁判确认提前终局候选；选手与观战无此表单。 | review_early_game_end | room-review-forms | guard |
| W08 | 补充事实：选手提交、更正、撤回，裁判核对；同内容重试沿用操作编号；裁判无提交表单。 | submit/revise/withdraw/review_settlement_fact | room-record-forms | guard |
| W09 | 裁判事实登记表单由服务端事实定义生成（选手、整数、布尔、枚举、列表、八行榜、按人记录、可空与可选字段），登记、更正、撤回。 | record/revise/withdraw_rule_fact | room-record-forms | guard |
| W10 | 狮子生效回合八人榜由裁判补录，自动确定存活末位。 | record_lion_survivor_board | room-record-forms | guard |
| W11 | 蜘蛛等击杀类技能整局无触发时，裁判核对完整战斗范围；非裁判无此入口。 | review_combat_coverage | room-review-forms | guard |
| W12 | 视角：主裁判、当前上帝（第二名裁判）、被绑定选手、其他选手、观战；秘密目标、借用动物与上帝专属操作只在应有的视角出现。 | （渲染） | room-views | guard |
| W13 | 裁判在声明卡片上撤销已接受的声明，说明必填；复制的连带撤回由服务器处理；上帝声明只有当前上帝能撤销；选手无此入口。 | resolve_skill（approved:false） | room-judge-forms | guard |
| W14 | 裁判确认毒液对应玩家，只补实际目标，声明的回合与名次不变。 | confirm_viper_target | room-judge-forms | guard |
| W15 | 无伴侣整局：推导缺的事实只对裁判列为“待补证”，每项带对应的登记入口（事实表单、狐狸实际对手、首局共生者）；逐项登记后列表清空并能完赛。狐狸生效回合的实际对手只走狐狸入口。 | record_rule_fact、bind_formal_fox_opponent、bind_god | room-evidence-needs | guard |
| W16 | 刺猬为被动动物、没有声明行：反甲登记表按持有者显示，选手在页面登记作用人、裁判在页面确认；上帝借用的刺猬按共生者与上帝持有者登记；鹦鹉复制刺猬的持有者同样显示。 | report_skunk_damage、resolve_skunk_damage | room-hedgehog-ledger | guard |

走不到的表单（2026-11-10 核对，不列为 guard）：待审对话框 `review-skill-form` 及待审卡片上的“退回申请”“确认发动”（声明现在全部自动接受，阶段 09 任务 2 已删除；裁判撤销改由 W13）；`manual-rule-evidence-form`、`hawk-manual-evidence-form`、`hawk-manual-armor-form`（服务器不产生其条目），阶段 09 任务 4 已删除，所登记的信息由待补证列表上的事实表单与苍鹰护甲入口承担（W15）。
