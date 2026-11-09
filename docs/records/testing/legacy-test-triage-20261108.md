# 旧全量测试整理（2026-11-08）

对象：基点 `3503ae84` 中被移走的旧测试——JS 541 个文件（`tests/`，按用例名计约 5345 条，含少量 describe）与 C# 伴侣测试 153 个文件（其中 12 个是测试入口或夹具）。
依据：图鉴 `src/main/web/js/roles.js`（与旧版逐动物比对）、`docs/governance/user-agreements.md`、`docs/testing/key-behaviours.md`、`docs/testing/test-writing-rules.md`、完成计划 `beta-new-engine-20261107`（只读，未执行）。
方法：按文件读用例标题、导入的模块（是否已删除、是否属阶段08要删的旧引擎）、是否读源码文本或用数字动物编号；与图鉴冲突的条目抽读了断言。**没有运行任何旧测试。**归类以文件为单位，文件内的例外（错误条目、旧兼容条目）单独列出。

## 1. 总览

| 归类 | JS 文件 | JS 用例（约） | C# 文件 | 含义 |
|---|---|---|---|---|
| 有必要 | 419 | 4136 | 136 | 行为仍存在，需在新结构里有测试；按第3节合并重写，已被现有 guard 覆盖的部分合并时去掉 |
| 没必要 | 117 | 1156 | 5 | 被测代码已删/将删，或行为已被现有新测试覆盖，或违反测试约束 |
| 错误 | 5 | 53 | 0 | 断言与图鉴或用户约定冲突 |

另外：“有必要”文件里还有 **70 条**规则/房间/采集领域的旧兼容条目（旧存档、旧流程版本、旧数字编号），按 README 第4节第11条一律不再重写；账号、社区、成就、发布运维领域有 **106 条**旧兼容条目，按 Q3 的决定：保留 65 条（账号/社区每类合并为一条），删除、不重写或并入迁移 41 条，逐条去向见附录。原待定的 8 项已于 2026-11-08 决定（第5节）。错误条目共 16 组，涉及 14 个文件（第2节）。

重写时的共同要求（来自测试编写约束，旧测试普遍不满足）：
- 168 个旧文件读取生产源码文本或在 vm 中执行源码片段，185 个使用数字动物编号；重写一律改为公开接口 + animalKey。
- 同一行为常在 unit / integration / ui 三层各测一遍；合并后只在能证明它的最低一层保留一条。
- 原生 / 复制 / 共生三种取得方式（关键行为清单 A01–A28 每只 3 条）可以用一条参数化测试表达，标题仍分别列出。

## 2. 错误：与图鉴或用户约定冲突的旧断言

“已核实”是读过断言；“推定”是按标题和规则判断，删除前再看一眼断言即可。这些条目都不要重写，替代测试列在最后一列。

| 旧文件 | 测试 | 状态 | 旧断言 | 依据 | 替代 |
|---|---|---|---|---|---|
| new-lion-survivor | 整个文件（23 条） | 已核实 | 狮子目标＝“最后一个真实出局者”（record_formal_lion_target，按实际死亡审计目标） | 图鉴狮子：下一回合招募开始时，在仍存活选手中按游戏真实榜单确定末位；用户事实同。盘点表 A 把 record_formal_lion_target 标为“删除旧行为”。 | A01-1~3、G11；engine/rules/animals 中狮子用例；room 层 record_lion_survivor_board |
| formal-manual-exceptions | automatic lion derives the authority target from actual combat order…；lion rejects earlier deaths…；lion cannot substitute a no-elimination declaration…；native and copied lions record their own agreement…；changed real elimination facts invalidate old lion records… | 推定 | 同上：狮子目标取自实际出局顺序 | 同上 | 同上（本文件的狐狸、兔子条目归 K4 保留） |
| formal-target-evidence | Lion compares actual death timing and ignores a living ranking as target authority；Lion preserves historical directed declarations… | 推定 | 狮子按实际死亡时间、忽略存活榜 | 同上 | 同上 |
| ingest/pufferfish | 整个文件 | 已核实 | 河豚被击杀时按死亡时刻的榜单（pufferfishPreRankings）立即登记全部八个名次 | 图鉴河豚（2026-11-05 改）：真实死亡（含投降、自伤）后，按死亡后下一回合招募开始的真实榜单推导；不依赖击杀归属。用户约定 2026-11-06：多只河豚同回合死亡按死后榜名次更靠后的先爆炸。 | A26-1~3、G04、I27；engine/rules/animals/pufferfish.test.mjs；web/pufferfish-*.test.mjs |
| ingest/pufferfish-http | 整个文件（C-P01~C-P06） | 已核实 | 河豚按“因果击杀”（killer）绑定八源榜单 | 同上 | 同上 |
| ingest/pufferfish-authority | 整个文件（C-PA01~C-PA06） | 推定 | 以“确认真实击杀”作为河豚触发的前提 | 同上 | 同上 |
| ingest/pufferfish-public-memory-http | 整个文件 | 推定 | 公开视角看到河豚死亡即结束爆炸、登记其他出局 | 同上 | 同上 |
| unit/pufferfish-reflection | ranking the last protected survivor closes the blast immediately…；changing the earliest pufferfish death invalidates its old registration snapshot；an earlier death of the same pufferfish invalidates the event snapshot…；an explicit legacy living roster never revives absent players | 推定 | 按死亡时刻快照立即结束爆炸 | 同上 | 同上（本文件其余反弹/熊免疫条目已由新规则覆盖） |
| ingest/copy-opening-http | C07 copy pangolin HTTP executes two distinct server entry uses and merges only a genuinely shared violation | 已核实 | 鹦鹉复制穿山甲后，原持有者被复制者的禁上怪罚 −3，复制者也被原持有者罚 −3 | 用户约定 2026-11-08：穿山甲与鹦鹉复制的禁上怪共同豁免原持有者与复制者；图鉴鹦鹉交互第7条、穿山甲交互第1条。 | 需新增（当前 guard A15 只测“除发动者外”）：复制穿山甲时原持有者与复制者都不受限，第三人只记一次违规 |
| unit/skills | monkey independently scores both winner and last-place guesses | 已核实 | 猴子只猜冠军与末名，分别 +2/+1 | 图鉴猴子：为8名选手各选一个名次，每猜中一人 +1。计划阶段08任务4要求“猴子旧竞猜”在代码中不存在。 | A14-1~3；engine/rules/animals/monkey.test.mjs |
| unit/skunk-reflection | duck averages last without reflection while the doomed-pair bonus reflects before the average | 已核实 | 鸳鸯最后平分且平分差值不受臭鼬反弹 | 用户决定（README 第4节第6条，K1）：平分 → 臭鼬反弹 → 再平分一次；推导见 skunk-duck-sharing.html。 | G03、G03-1~8（duck-sharing-guards）；engine/rules/animals/duck-sharing-k1.test.mjs |
| unit/skunk-reflection | reflection covering both duck partners shares opposite halves without reversing the final average；a duck partner earns its skunk share after averaging without feeding that share back into the average；late duck averaging retains role ${protection} score protection | 推定 | 同上：平分不进入反弹；熊按“参与平均但差值被挡”处理 | K1；熊不参与平分（推导页第1节） | 同上 |
| unit/duck-wolf-rework | bear immunity independently blocks a duck averaging delta while the other player still averages | 推定 | 熊参与平均、自己的差值被挡，另一人仍按含熊的平均值 | K1：熊不参与平分，只剩一人时不平分 | G03-1~8 |
| unit/duck-connected-settlement | group sharing preserves immunity, turtle protection and one reflection reward per actual change | 推定 | 平分后不再反弹 | K1 | G03-1~8 |
| unit/skills-audit | mandarin duck averages only two different players initial points and bears block their own delta | 推定 | 鸳鸯平分“初始名次分” | 图鉴鸳鸯：平分双方其他技能与裁判修正后的最终得分；K1 熊不参与 | A19-1~3、G03 |
| unit/skills-audit | elephant approval needs a known fourth-to-eighth elimination rank without changing actual ranking | 推定 | 大象需要审批 | 图鉴大象：淘汰时自动生效，无需选手申请或裁判确认 | A02-1~3 |

顺带发现的图鉴/清单问题：
- 图鉴鸳鸯交互第2条仍写“连锁最后统一平分……平均产生的差值不再反转”，与 K1（平分→反弹→再平分）冲突。按 README 第4节第8条，这条文案应在内测直接改（阶段08任务5），并记入阶段20“待同步回主站”。在改之前，任何按图鉴写鸳鸯×臭鼬测试的人都会写错。
- 图鉴鹦鹉/穿山甲已写入 2026-11-08 的复制豁免，但关键行为清单 A15 只写“除发动者外”，没有复制场景；建议补一条 guard。

## 3. 有必要：合并后的测试、前置与位置

每一组是“逻辑一体、合并成一处写”的单位：组内旧文件不再分块，按“保留的行为”重写成目标位置里的一组用例。前置按计划第4节第15条（依赖还没写的模块，先不写）与阶段文件确定；“可立即写”指依赖的模块在阶段00–05已完成。目标位置相对于 `src/test/`。

| 组 | 合并后测什么 | 前置 | 目标位置 | 旧文件/旧用例 | 合并后约 |
|---|---|---|---|---|---|
| **K1** 房间成员、座位与在线状态 | 断线保座、重连回原座；主动离开/踢出/恢复；锁定名单后保留战绩；辅助裁判与上帝转移；解散房间；同名重进；改名、换座不改身份；房间短链与房间流 Cookie。 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 | engine/room/rooms.test.mjs（扩充）+ server/room-presence.test.mjs（HTTP/SSE） | 10 / 97 | 15 |
| **K2** 抽签、选禁、刷新动物与上帝选角 | 首局直接随机，并排除不能首局抽到的动物；后续局第8/7/6名依次选1个、禁1/2/3个；其余五人同时选择并确认就绪；过期的阶段上下文不能覆盖；裁判代选；刷新动物的截止时间与资格；发布池只取 released；上帝：八人选完后裁判选未禁用的能力，首局按第8回合完整榜、后续局按累计末位（含并列）自动绑定，加赛重新绑定，上帝与共生者各自保留申报流程；所有视角共用同一个抽签揭晓截止时间（揭晓间隔不测，见第5节 Q7）。 | 阶段02已完成，可立即写；“首局可抽/发布池”部分等阶段10任务2（status 与 firstGameDrawable 取代旧表） | engine/room/draft.test.mjs（扩充） | 6 / 78 | 12 |
| **K3** 赛前声明、确认与撤回 | 合法声明经服务端校验后自动接受（2026-11-08 约定）；撤回后可重报；裁判在结算预览前更正目标，旧协作随之失效；鹦鹉先定复制再声明；未发动名单精确确认（G13）；熊不能被选为目标。 | 阶段03已完成，可立即写 | engine/room/pregame.test.mjs（扩充） | 7 / 67 | 12 |
| **K4** 通知、收条与两步执行 | 收到通知与实际执行分两步（G08）；全场类规则的收条；只有实际被作用者能完成；反弹后通知改发给实际承受者；兔子收条窗口只在前一轮与生效轮（G10）；狐狸实际对位后才通知（G09）；裁判代确认不免除截图要求。 | 阶段04已完成，可立即写 | engine/room/playing-execution.test.mjs（扩充） | 9 / 115 | 15 |
| **K5** 对局登记：出局顺序与战斗记录 | 七人出局后自动推出第一名；撤销、移动出局；手动名次留空；同一版本并发登记；选手战报待审，批准后才计分且归属不串（G17）；同一真实击杀只记一次。 | 阶段04已完成，可立即写 | engine/room/playing-combat.test.mjs（扩充） | 3 / 34 | 10 |
| **K6** 赛后核对、结算、归档与重开 | 赛后准备→预览→确认只提交一次（G24）；雄鸡“仁”与蜘蛛的局后核对（G15）；冠军护甲（G16）；提前结束/完赛只读冻结结果（G23）；同分比较（总分→最高单局→从最后一局往前比）；BO 局数与加赛；内测重开保留归档。 | 阶段06（进行中）完成后 | engine/room/postgame*.test.mjs、settlement.test.mjs（扩充） | 13 / 139 | 20 |
| **K7** 演示、教程与测试视角 | 四个视角（玩家教程、裁判教程、自动演示、测试视角）能完整走完，且不影响真实房间；机器人只补空座、只在启用的测试房里；演示动作不能伪造私有能力；教程版本与裁判资格。教程只测“每一步高亮的真实控件存在、能推进到下一步、四个视角都能走完”，不断言文案（Q6）。测试房（Q1）：玩家可建八人测试房且不因此成为裁判；虚拟上帝不计分、不算裁判出勤；机器人可代完成选禁与就绪，但具体战斗事实与 selfOnly 执行仍须真人记录；只有机器人时不能完成结算；服务端关闭该能力后委托事实消失。旧文件中的“八名真人逐一投票”条目不重写（改由 K12 裁判复核）。 | 阶段07任务1、2 | server/demo-views.test.mjs（G18 扩充）+ server/tutorial.test.mjs | 22 / 196 | 16 |
| **K8** 四视角隐私（技能、证据、显示名） | 秘密目标只给本人和裁判；结算后按公开契约公开；上帝借用的动物不泄露；鸳鸯绑定提示只给双方和裁判；选定自己英雄前看不到他人英雄（用户事实）；游戏显示名的确认证据只给本人。 | 对局中部分可立即写；“结算后公开”部分等阶段06 | engine/room/privacy.test.mjs、report-privacy.test.mjs（扩充） | 6 / 41 | 10 |
| **K9** 物理事实：名次、同回合出局、上帝绑定、能否升本 | 同回合多人出局按结算时负血排序，无法排序时等裁判；终局榜与已知出局回合矛盾时不采用；首局上帝按第8回合完整榜末位绑定；第三方视角补充他人事实；兔子“无法升本”按可用铸币判断；第9回合前真实终局时的上帝门禁。 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 | engine/rules/facts/*.test.mjs | 9 / 56 | 12 |
| **K10** 采集规划与依赖表 | 按房间实际动物只订阅需要的事实；复制、共生按实际取得的动物；28 只动物都声明了依赖且不用数字编号；缺依赖时明确报告；规划结果确定、可重放。 | 阶段11任务1（规划器改用新引擎）、任务2（依赖表由定义推导） | server/ingest/capture-plan.test.mjs + engine/rules/ 依赖表测试 | 6 / 98 | 8 |
| **K11** 铸币上限（私密事实与成就） | 铸币上限只有本人和裁判可见（G19、用户事实）；可靠终局值自动判定黄金矿工/百万英镑；终局值未知时撤销自动授予；观战不能代填；提交失败整体回滚。 | 阶段11任务3（铸币上限进事实池） | engine/rules/facts/coin-cap.test.mjs + 成就测试 | 7 / 40 | 8 |
| **K12** 采集事实：人工优先、复核与原子回滚 | 同一事实人工登记优先（README 第4节第1条）；裁判登记相同值即取得所有权；明确删除是持久的“墓碑”；复核绑定当前摘要，新证据使旧摘要失效；待审的选手报告压不过可靠的自动事实；写库失败整体回滚。 | 阶段05已完成，可立即写；结算路径部分等阶段06 | engine/room/ingest-reviews.test.mjs、ingest-records.test.mjs（扩充） | 10 / 63 | 12 |
| **S1** 采集服务：配对、上传、会话与续传 | 配对只由内部权威确认；上传按连续序号确认，乱序不越过缺口，重试不重复（I01–I04）；压缩流与增量快照在缺口后重置；会话过期续期；心跳保活与过期；独立入口启动恢复。 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 | server/ingest/upload.test.mjs（与现有 ingest-upload-contracts 的 I01–I04 合并） | 11 / 63 | 15 |
| **S2** 采集服务：来源归并、对局范围与规则快照 | 一个捕获只汇总当前对局；非酒馆战棋对局不进房间；本人来源优先于观战，同级冲突待审；时钟只由真实边界推进；终局与投降；规则快照私密、可缓存、可重放；镜像视角去重。 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 | server/ingest/sources.test.mjs、rule-snapshot.test.mjs | 30 / 243 | 20 |
| **S3** 采集服务：名单、英雄、选择面板与伴侣状态 | 组队名单含房主、已加入、正在加入（用户事实）；英雄候选只给本人，裁判看已验证归属；选择面板过期即撤下；匹配状态；本机原生阵容摘要补充未见座位；伴侣状态含结算分与上帝。 | 阶段16（伴侣领域），可提前 | server/ingest/companion-views.test.mjs | 15 / 83 | 12 |
| **S4** 开发者实时页 live-dev | 页面仍在使用（Q2，用户确认）。只留约5条：只有认证会话能看；不同对局、不同会话不串；迟到的旧数据（更低序号、已退役会话）不覆盖新数据；网站投影不带凭据；同一对局多视角的分歧照实显示、不擅自选一个。逐字段的采集细节已由 S2、S3 与 CS5 覆盖，不在此重复；7 条旧存档兼容不重写。 | 阶段16（伴侣领域），可提前；不依赖新引擎 | server/ingest/live-dev.test.mjs | 3 / 67 | 5 |
| **A1** 账号：注册、登录、邀请与权限 | 邀请码注册、战网 ID 登录；密码与管理密钥只存哈希；认证限流与并发上限；邀请撤销与名额；创始人/酒馆创始人身份；管理密码登录不新建账号；账号与房间座位恢复；人机验证只用于高风险操作，故障时不降级放行。 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | server/accounts/*.test.mjs | 19 / 179 | 20 |
| **A2** 账号隐私与公开主页 | 隐私默认公开；隐藏成就时只露出已获得的教程认证；公开主页不泄露私密字段；主页短链接。 | 阶段16，可提前 | server/accounts/privacy.test.mjs | 5 / 32 | 6 |
| **A3** 刷新币、兑换码与资产 | 发放与通知同一事务，失败整体回滚；按北京时间的每日/每周保护上限；兑换码；发放记录分页与过滤；全局供给对账。 | 阶段16，可提前 | server/accounts/refresh-coins.test.mjs | 5 / 76 | 8 |
| **A4** 数据迁移与导入（启动迁移、主站账号同步） | 迁移代码保留（Q4）；测试合并成一个文件，每个仍在启动时运行的迁移只留“重跑零改动、失败整体回滚”一条，dry-run 不写入共用一条；历史规则版本迁移只测标注本身，按版本计分的分支及其测试删除（Q5）；主站账号同步与导入保留原 ID 和密码，同名冲突整体中止；迁移参数 dry-run 与 apply 互斥。 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | server/migrations.test.mjs（合并为一个文件） | 14 / 83 | 14 |
| **C1** 社区：讨论、投票、反对、到期与推荐 | 发帖、评论、回复的通知；支持与反对切换是原子的；第5个领先的反对使话题作废；作者自投不计数；14天到期与5人支持豁免；推荐随机不重复；Boost 与审核；附件鉴权；奖励有效性。 | 阶段16，可提前 | server/community/discussions.test.mjs | 24 / 206 | 20 |
| **C2** 社区：动物反馈、管理申请与赞助 | 反馈只有本人和有权限的管理者能看；管理申请通知所有管理者，只能一人认领；申请对话私密；赞助意向只通知有权者。 | 阶段16，可提前 | server/community/feedback.test.mjs | 7 / 58 | 8 |
| **C3** 站内通知 | 收件人按稳定账号归属（改名不丢）；未读汇总；成就通知只发一次；失败回滚。 | 阶段16，可提前 | server/community/notifications.test.mjs | 3 / 42 | 5 |
| **H1** 成就（对局成就、身份成就、纪念成就） | 真实确认的结算才授予（G16 已有五德鸡）；按反弹、免疫、修正后的最终分判定；自动上帝与机器人不获成就；重放不重复授予；各动物成就按图鉴条件；纪念成就名单；成就分页与目录。 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | server/achievements/*.test.mjs | 14 / 125 | 20 |
| **H2** 统计与历史 | 账号战绩与动物统计只计已确认的真实对局（排除演示、教程、未确认局、机器人）；技能影响均值；历史分页；辅助裁判归档；裁判资格只计已确认的选手局。 | 阶段10（已保存数据转换）后 | server/achievements/stats.test.mjs | 7 / 84 | 10 |
| **H3** 上帝局（神职） | 神职门槛四档；按不可变归档计数；隐私开关；神职值班时间设置。 | 阶段16，可提前（读取结算的部分等阶段08） | server/achievements/god-bureau.test.mjs | 4 / 41 | 6 |
| **P1** 页面：图鉴与动物资料 | 28 只动物各出现一次并按时机分组，上帝单列；搜索；交互引用指向当前技能名；臭鼬逐动物交互表（阶段12任务6）；修订历史与署名；卡片翻面，键盘可达。 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | web/catalog.test.mjs | 17 / 162 | 12 |
| **P2** 页面：房间（选禁、赛前、对局、赛后、结算、演示） | 各阶段按钮与表单发出正确的 data-action 与数据；只给有权限的视角显示操作；快速出局与更正；断线重连后同步最新快照；分数最多两位小数；裁判修正只在结算时编辑；技能表单（孔雀三回合与种族、苍鹰初甲、猴子八人名次、白狼三目标、蝮蛇回合+名次）；教程与演示复用正式控件；demo-guide-ui、demo-toolbar-ui 只保留流程断言，不测文案（Q6）。 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | web/room/*.test.mjs | 61 / 792 | 40 |
| **P3** 页面：账号、个人主页、历史与社区 | 个人主页与导航；隐私开关保存及失败回滚；历史归档分页与并列；邀请记录；教程证书；通知页；讨论页；钱包与发放；管理申请与赞助入口；伴侣授权与配对交接（凭据不进 URL）；人机验证页按需加载；归档局只读显示当时的规则版本标签（Q5，一条）。 | 阶段16，可提前（历史/战绩显示等阶段10） | web/account/*.test.mjs、web/community/*.test.mjs | 35 / 566 | 25 |
| **P4** 页面：伴侣数据展示（名单、英雄、选择面板） | 英雄候选与选择面板只给本人；名单按观察到的榜单排序；铸币上限只有本人可见；原生阵容摘要补充未见座位；未知/冲突来源保持区分。 | 阶段16，可提前 | web/roster.test.mjs | 6 / 50 | 6 |
| **U1** 伴侣更新源与打包发布 | 签名清单与文件哈希校验；内容寻址复用；发布锁；匿名元数据限流；未授权不能读 blob（HEAD/Range/ETag 不绕过）；gzip 协商与解压上限；断点续传、重试、超时；拒绝重定向；可选运行时包完整；Windows 框架依赖包检查；签名密钥选择。 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | server/release/companion-updates.test.mjs | 12 / 71 | 15 |
| **O1** 网站发布、部署、备份与运维脚本 | 发布流水线（冒烟失败不切指针、内容哈希、原子指针、锁、回滚校验）；启动快照（含 WAL、保留10份、迁移前快照、失败即停）；站点守护与计划任务注册；服务时区；SQLite 持久化；v2 运行入口配置。 | 阶段16（备份与部署领域），可提前 | server/operations/*.test.mjs（与现有 backup-daily 放一起） | 19 / 89 | 14 |
| **CS1** 伴侣采集器：日志解析与语义事实 | 只用合成日志：酒馆战棋对局识别、英雄与选择面板、配对与战斗结算、淘汰证据、招募计数、黑暗之赐/饰品/任务、铸币上限、组队名单与账号、卡牌关键字与元数据、本地投降。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有；终局护甲部分另加阶段11任务4 | src/test/companion/Collector.Tests/（按“阶段/英雄选择/战斗与淘汰/招募计数/经济与铸币/名单身份/卡牌元数据”合并为约7个文件） | 45 个 C# 文件 | 30 |
| **CS2** 伴侣内存读取（身份桥） | 组队名单（含 Duos 分数仅裁判可见）、名单监视每0.5秒只在变化时发送（用户事实）、原生阵容摘要、公开战斗缓存。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有；阶段18任务5 Mac 内存读取须满足同一组契约 | src/test/companion/IdentityBridge.Tests/ | 4 个 C# 文件 | 8 |
| **CS3** 伴侣采集器 Windows 部分 | 当前对局启动识别、战斗流显示、元数据读取调度。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有 | src/test/companion/Collector.Windows.Tests/ | 4 个 C# 文件 | 4 |
| **CS4** 卡牌定义与元数据 | 卡牌定义生成、稀有度与元数据。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有；狗/孔雀依赖验签卡牌目录 | src/test/companion/CardData.Tests/（两个项目合并） | 1 个 C# 文件 | 3 |
| **CS5** 伴侣 Agent：上传、批次、续传与语义投影 | 批次合并、紧凑线格式、待提交与崩溃恢复、上传授权恢复、快照去重、各类事实（铸币、黑暗之赐、手牌锁、升本、配对、淘汰结算、阵容、选择面板）的传输、匹配状态、闲置覆盖、退出时的采集意图。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有 | src/test/companion/Agent.Tests/Upload*、Transport* | 38 个 C# 文件 | 20 |
| **CS6** 伴侣 Agent：网页登录授权、会话与本机连接 | 网页登录与恢复、记住登录、会话过期、错配账号硬暂停、IPC 访问控制、卡牌数据授权、目录变化与连接、与炉石进程的握手/身份/任务绑定、伴侣上下文。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有 | src/test/companion/Agent.Tests/Login*、Native* | 20 个 C# 文件 | 15 |
| **CS7** 伴侣自更新与运行时部署 | 暂存目录访问控制、安装与进程替换、更新中断恢复、更新时关闭伴侣、框架版传输、运行时部署。与 JS 侧 U1 共用同一套签名清单夹具。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有 | src/test/companion/Update.Tests/（Update、Transport、Transport.Framework、Runtime.Deployment 四个项目合并） | 6 个 C# 文件 | 10 |
| **CS8** 伴侣桌面程序 | 启动登录、Agent 启动/退出/恢复、关闭行为、默认配置、主页呈现、悬浮窗单实例与位置、协议激活、房间生命周期、更新客户端、网页登录、数据目录迁移、初始化搞怪提示每秒轮换且不连续重句（用户事实）。 | 阶段16任务2–8（伴侣领域）与任务9（dotnet 纳入 npm test）；阶段18任务3（Mac 平台抽象）开工前必须已有 | src/test/companion/Desktop.Tests/ | 18 个 C# 文件 | 15 |

“合并后约”是按“每条关键行为在最低一层只测一次”估的条数，合计约 536 条（旧的有必要部分约 4136 条 JS 用例加 C# 检查）；阶段16任务1要求关键行为清单总数不超过150条，清单条目与测试用例不是一一对应，一条清单可对应几条用例。

### 各组包含的旧文件

括号内为用例数；`†` 表示读源码文本或用 vm，`#` 表示用数字动物编号，`L n` 表示其中 n 条是旧兼容条目（规则领域不重写；非规则领域去向见附录）。

- **K1**：integration/presence（37# L3）、integration/room-stream-cookie（1）、integration/seat-inheritance（5 L1）、integration/server（4）、integration/short-room-links（7 L2）、integration/sse-publish（1）、unit/assistant-referee-participation（6）、unit/battletag（4）、unit/offline-reseat（25# L3）、unit/room-management（7# L1）
- **K2**：formal-release-pool（5#）、integration/sequential-draft（14# L2）、unit/animal-refresh（17#）、unit/concurrent-draft（18# L2）、unit/first-round-draw（3# L1）、unit/god-engine（21# L3）
- **K3**：formal-declaration-acceptance（5#）、formal-pregame-readiness（4#）、integration/auto-score-skills（11# L1）、unit/bear-target-selection（12#）、unit/judge-skill-revision（11#）、unit/pregame-preparation（13#）、unit/pregame-withdrawal（11#）
- **K4**：formal-completion-paths（7#）、formal-manual-exceptions（14#）、integration/fox-knowledge（15# L1）、integration/rabbit-confirmation（1#）、integration/skill-collaboration（18# L1）、integration/skill-notification-override（11#）、integration/two-step-execution（21# L1）、rabbit-notification-window（6#）、unit/reflection-execution（22#）
- **K5**：ingest/combat-registration（9#）、integration/combat-reports（9#）、integration/elimination-order（16 L1）
- **K6**：formal-beta-restart（13# L1）、formal-tournament-authority（8#）、ingest/settlement-ledger-domain（11 L1）、integration/finish-match-http（1）、integration/postgame-armor-checks（11# L1）、integration/postgame-combat-checks（11# L1）、integration/tournament（27# L3）、settlement-facts-http（3）、unit/early-settlement（2#）、unit/finish-match（7#）、unit/history-room-summary（8）、unit/postgame-preparation（20# L3）、unit/standings（17#）
- **K7**：beta-test-automation（9#）、beta-test-bots（5#）、combat-demo-review（3）、demo-early-game-end（2#）、demo-lion（3）、demo-matchmaking（3†）、demo-selection-previews（5†）、formal-demo-adapter（13†#）、formal-room-scheduler（6#）、integration/demo-observer（23#）、integration/demo-refresh-tutorial（2#）、integration/demo-rooms（23†# L1）、integration/demo-views（54#）、integration/tutorial-refresh-reward（5†#）、integration/tutorial-version-certification（1†）、lion-demo-review（6† L1）、manual-demo-facts（4#）、test-bot-room（4）、unit/demo-combat-targets（2#）、unit/demo（18# L1）、unit/restore-judge-tutorial（1† L1）、unit/tutorial-versions（4† L1）
- **K8**：ingest/hero-selection-visibility（5）、ingest/review-privacy（2）、ingest/room-game-names（6†）、integration/skill-visibility（25# L1）、ui/viper-registration-details（2†#）、unit/lion-projection（1#）
- **K9**：formal-elimination-order（9）、formal-game-coverage（3）、formal-god-binding（7#）、formal-native-context（5†#）、formal-placement-reconciliation（7）、formal-shared-player-evidence（9）、formal-upgrade-affordability（10#）、ingest/game-termination（3）、ingest/manual-early-game-end-http（3#）
- **K10**：capture-plan（14#）、formal-animal-automation（36†#）、formal-automation（34# L1）、ingest/animal-verdict（6）、ingest/evidence-rules（4）、ingest/summary-fidelity（4）
- **K11**：ingest/coin-cap-evidence（4）、ingest/coin-cap-http（5）、ingest/coin-cap-multisource（2）、ui/achievement-reports-ui（9）、ui/coin-cap-roster（3†）、unit/achievement-reports（11 L1）、unit/million-pounds-achievement（6）
- **K12**：ingest/battle-review（5）、ingest/combat-authority-http（12）、ingest/combat-execution-http（3）、ingest/combat-human-plan-ownership（6#）、ingest/combat-manual-scope-http（10）、ingest/combat-manual-scope（3#）、ingest/combat-pending-authority-http（2）、ingest/manual-damage-revision-http（5#）、integration/combat-reader-audit（9）、integration/ingest-combat-adapter（8）
- **S1**：ingest/authority（6）、ingest/clock-liveness（6）、ingest/eight-source-recovery-http（1）、ingest/gateway（23 L2）、ingest/log-feeder（4）、ingest/main（3）、ingest/pairing-status-http（1†）、ingest/start-local（2）、ingest/store（11）、ingest/website-pairing（4）、ingest/website-proxy（2）
- **S2**：ingest/archive-assemble（1）、ingest/battle-claims（6）、ingest/capture-games（4）、ingest/combat-proof-boundary（9）、ingest/combat-proof（6）、ingest/consumer-roster-alias（6）、ingest/game-clock（7）、ingest/game-over（12）、ingest/live-source-priority（12）、ingest/pairing-proof（6 L1）、ingest/public-combat-deaths-http（4）、ingest/public-combat-memory（4）、ingest/room-consumer（7）、ingest/room-events（5）、ingest/room-game-scope（4）、ingest/room-review-recovery（4）、ingest/room（16）、ingest/rule-evidence-cache（11）、ingest/rule-evidence-http（8）、ingest/rule-snapshot-channel（18 L1）、ingest/rule-snapshot-combat（9）、ingest/rule-snapshot-storage（7 L3）、ingest/rule-snapshot（20）、ingest/settlement-outcomes（6）、ingest/source-game-views（8）、ingest/source-roster-bindings（13）、ingest/source（14）、ingest/upgrade-resource-proof（8）、ingest/verified-card-catalog（5）、ingest/website-room-events（3）
- **S3**：formal-hero-selection（19）、ingest/companion-standings（1）、ingest/companion-state（6†#）、ingest/hero-portrait（7）、ingest/leaderboard-current（3†）、ingest/live-stage（4）、ingest/matchmaking（5†）、ingest/native-warband-http（3）、ingest/native-warband（5）、ingest/party-roster（5）、ingest/player-loadout（3）、ingest/pre-game-roster（4）、ingest/roster-panel-facts（10 L1）、ingest/selection-previews（6）、ingest/upcoming-opponents（2†）
- **S4**：live-dev-loadout（3）、live-dev-website（4#）、live-dev（60 L7）
- **A1**：integration/account-auth（16†# L3）、integration/account-identity-cli（6† L1）、integration/account-seat-recovery（7† L2）、integration/accounts-admin-cli（6）、integration/battletag-session（7# L2）、integration/global-invites（2†）、integration/invite-revocation（2）、integration/management-login-file（3）、integration/meng-site（1）、integration/oracle-assets-auth（1†）、integration/tavern-founder-invites（3†）、unit/account-http（3）、unit/accounts（58 L9）、unit/companion-update-access（1）、unit/formal-oracle-config（1）、unit/founder-identity（6†）、unit/management-login（7）、unit/oracle-gate（42 L1）、unit/tavern-founder-identity（7†）
- **A2**：integration/profile-privacy（4†# L1）、integration/public-profile（6†# L1）、integration/short-profile-links（12†）、unit/account-achievement-privacy（4）、unit/account-privacy（6）
- **A3**：integration/refresh-coins-http（25†#）、integration/reward-redemption-http（6† L1）、unit/refresh-coin-distribution（8）、unit/refresh-coin-protection（12）、unit/refresh-coins（25 L2）
- **A4**：formal-account-import（8 L1）、formal-account-sync（13 L2）、integration/historical-rules-versions（4†# L2）、migration-dry-run（2）、unit/accepted-achievements-migration（2）、unit/accepted-birds-migration（3）、unit/account-identities-migration（20 L4）、unit/account-identity-certification（5 L2）、unit/achievement-naming-credits（4）、unit/assistant-referee-migration（2）、unit/discussion-governance-migration（1）、unit/discussion-migrations（6 L2）、unit/historical-rules-versions（7# L1）、unit/new-achievement-topics-migration（6）
- **C1**：integration/achievement-discussions（3† L1）、integration/animal-discussion-sections（2† L1）、integration/attachments（6†#）、integration/boost-moderation（5†）、integration/discussion-expiry（2）、integration/discussion-opposition-threshold（1）、integration/discussion-opposition（1）、integration/discussion-quota-rewards（6†）、integration/discussion-recommendations（3†）、integration/discussion-reward-counts（1）、integration/discussion-reward-validity（9 L2）、integration/discussions-votes（3 L1）、unit/achievement-discussions（7 L1）、unit/animal-discussion-sections（8 L1）、unit/discussion-boost-moderation（16 L2）、unit/discussion-boosts（4）、unit/discussion-expiry（8）、unit/discussion-opposition-threshold（11 L1）、unit/discussion-opposition（7 L1）、unit/discussion-recommendations（12）、unit/discussion-self-votes（11）、unit/discussion-vote-events（4 L1）、unit/discussions（71 L4）、unit/website-discussions（5）
- **C2**：integration/animal-feedback-http（5†）、integration/management-applications-http（7†）、integration/sponsorships-http（5†）、unit/account-applications（7）、unit/animal-feedback（14）、unit/management-applications（10）、unit/sponsorships（10）
- **C3**：integration/notifications-http（7†）、unit/achievement-notifications（15 L2）、unit/notifications（20 L1）
- **H1**：beta-test-rewards（5†# L1）、formal-automatic-achievements（3# L1）、integration/gameplay-achievements-http（12†#）、integration/monkey-achievements-http（4†# L1）、unit/accepted-gameplay-achievements（10#）、unit/account-achievement-pagination（6）、unit/achievement-catalog（2†）、unit/achievement-events（7 L2）、unit/commemorative-achievements（9）、unit/gameplay-achievement-store（7）、unit/gameplay-achievements（25# L3）、unit/lion-forest-achievement（4）、unit/monkey-achievements（11# L1）、unit/new-animal-achievements（20# L2）
- **H2**：integration/animal-history-generators（1†）、integration/animal-stats-http（6#）、unit/account-skill-impact（19# L2）、unit/account-stats-pagination（10#）、unit/account-stats（28# L2）、unit/animal-stats（19# L3）、unit/seat-history-stats（1#）
- **H3**：integration/god-bureau-http（6†）、unit/divine-office（10# L2）、unit/god-bureau-privacy（5 L1）、unit/god-bureau（20 L2）
- **P1**：integration/animal-catalog-http（3†）、integration/catalog-route（2†）、ui/animal-card-front（5†）、ui/animal-credit-feedback（17†）、ui/animal-detail（29†# L2）、ui/animal-history-lazy（3†）、ui/animal-history（10† L2）、ui/animal-interactions（5†）、ui/animal-reference-preview（9†）、ui/animal-revision-credits（5†）、ui/card-visuals-lazy（6）、ui/catalog-card-interaction（13†）、ui/catalog-discussion-sources（3†）、ui/catalog-ui（26†）、ui/reflection-reference（5†）、ui/role-catalog（7†）、ui/skunk-rule-link（14†#）
- **P2**：settlement-facts-ui（6†）、ui/animal-refresh-ui（28）、ui/armor-ledger-ui（6†# L1）、ui/assistant-referee-history（6 L2）、ui/battletag-copy-ui（12†）、ui/bear-target-ui（8†# L1）、ui/beta-test-room-ui（13†#）、ui/bird-skills-ui（28# L1）、ui/combat-automatic-forms（2#）、ui/copied-lineup-state（6†#）、ui/damage-revision（3）、ui/demo-guide-ui（89†#）、ui/demo-later-round-notifications（2#）、ui/demo-loader（4）、ui/demo-observer-controls（10†）、ui/demo-rabbit-rounds（6#）、ui/demo-render-ui（14†）、ui/demo-toolbar-ui（67†#）、ui/dog-report-ice-block-ui（1†#）、ui/early-game-end（1†）、ui/elephant-automatic（2†#）、ui/finish-match-ui（3†）、ui/form-drafts-ui（2）、ui/formal-binding-wait（3†）、ui/formal-companion-ui（61†# L2）、ui/formal-execution-review-ui（14†#）、ui/formal-upgrade-review-ui（14†#）、ui/fox-target-registration（4#）、ui/frontend-reminders（6† L1）、ui/frontend-standings（1†）、ui/god-borrow-navigation（7#）、ui/god-round-eight-binding-ui（4†#）、ui/ingest-review-reminder（11†）、ui/ingest-review-ui（19†）、ui/judge-skill-edit（5#）、ui/judge-work-reminders（26# L1）、ui/leaderboard-precision（3）、ui/lion-survivor-ui（9#）、ui/lobby-presets（2†）、ui/manual-evidence（8†）、ui/monkey-predictions（17†#）、ui/offline-reseat-client（15† L1）、ui/phase-progress-status（17# L1）、ui/pick-progress-layout（9†）、ui/player-random-controls（10†）、ui/postgame-combat-ui（9†# L2）、ui/postgame-ui（23#）、ui/pregame-ui（13）、ui/pufferfish-reflection（3†#）、ui/quick-elimination（18）、ui/random-player-selection（8†）、ui/reflection-ui（9#）、ui/room-reconnect-client（19†）、ui/seat-inheritance-ui（7†）、ui/sequential-draft-ui（21†# L1）、ui/settlement-adjustments-ui（4#）、ui/settlement-public-skills（10†#）、ui/settlement-scoreboard（15# L1）、ui/tournament-modules（8†# L1）、ui/two-step-execution-ui（34†#）、ui/viper-immune-record-ui（7†# L1）
- **P3**：ui/account-assets（17†）、ui/account-protection（5†）、ui/achievement-previews（15†）、ui/achievement-progress-ui（10†）、ui/achievement-visibility-ui（2†）、ui/application-conversations-ui（1†）、ui/application-review（25† L1）、ui/beijing-time-ui（1†）、ui/bureau-navigation（4†）、ui/coin-distribution-ui（11†）、ui/commemorative-achievements-ui（7†）、ui/companion-authorize（4†）、ui/discussion-expiry-ui（9†）、ui/discussions-ui（100†# L4）、ui/divine-office-ui（30† L1）、ui/god-bureau-page（16† L1）、ui/god-service-achievements-ui（8†）、ui/history-archive（4†）、ui/history-identity（34† L2）、ui/invite-records-ui（14†）、ui/management-application-ui（15†）、ui/monkey-achievements-ui（7†）、ui/new-animal-achievements-ui（1†）、ui/notifications-ui（30†）、ui/oracle-gate-ui（20†）、ui/pairing-handoff（6†）、ui/profile-history-ui（13†）、ui/profile-navigation（19† L1）、ui/profile-privacy-ui（6†）、ui/profile-ui（84†# L2）、ui/refresh-coins-ledger-ui（3†）、ui/refresh-wallet-ui（20† L1）、ui/sponsorship-ui（10†）、ui/tavern-founder-ui（5†）、ui/tutorial-versions-ui（10†）
- **P4**：ui/hero-selection-preview（23†）、ui/player-loadout（4）、ui/roster-hero-arrival-lifecycle（6†）、ui/roster-leaderboard-order（3†）、ui/roster-record（11†）、ui/selection-preview-categories（3†）
- **U1**：companion-download（1† L1）、companion-update-auth-chain（4）、companion-update-compression（12† L1）、companion-update-shutdown（1）、companion-update-transport-e2e（20†）、companion-update-windows-e2e（1†）、companion-updates（12†）、formal-client-distribution（4）、publish-update-cli（5†）、signing-key-location（2）、windows-lightweight-package（5）、windows-optional-runtime（4†）
- **O1**：battlegrounds-art（4）、formal-beta-v2-archive（1）、formal-beta-v2-config（3 L3）、formal-beta-v2-entrypoints（2）、formal-beta-v2-smoke（1 L1）、integration/release-http（5）、integration/server-timezone（1）、integration/site-supervisor（15）、integration/site-task-registration（3）、integration/site-task-runner（8）、integration/sqlite-persistence（2）、integration/windows-launcher（3）、maintenance-governance（9# L1）、release-module-bundle（8†#）、release-pipeline（12†）、startup-snapshot（3）、unit/business-time（4）、unit/public-data-ignore（1）、unit/server-cli（4†）
- **CS1**：BattlestreamClassificationChecks、CoinCapChecks、CombatPairingChecks、DarkGiftChecks、DetailedProcessChecks、EliminationEvidenceChecks、EntityKeywordChecks、EventDetailChecks、EventSemanticsChecks、ExtendedObservationChecks、GameStateChecks、GeneratedRegexChecks、GrowthCounterChecks、HandLockChecks、HeroCleanupChecks、HeroCombatSettlementChecks、HeroSelectionChecks、IdentityMetadataChecks、LocalConcessionChecks、LogFieldCatalogChecks、NativeWarbandSummaryChecks、ObjectiveProgressChecks、OriginChecks、ParserCompatibilityChecks、PartyRosterClientChecks、PlayerLoadoutChecks、PowerIdentityChecks、PowerMetadataChecks、PublicCombatHistoryChecks、PublicCombatMemoryChecks、QuestChecks、RecruitmentCounterChecks、RecruitmentTraceChecks、ReplayStateChecks、SelectionReplayChecks、SemanticFactChecks、SessionContextChecks、ShopActionParserChecks、ShopSnapshotExtractorChecks、SparseDefinitionChecks、TavernUpgradeAffordabilityChecks、TrinketTraceChecks、UnusedLogChecks、UsefulLogObservationChecks、ZoneLobbyAccountsChecks
- **CS2**：NativeWarbandSummaryChecks、PartyRosterChecks、PartyWatchChecks、PublicCombatCacheChecks
- **CS3**：BattlestreamDisplayChecks、CurrentGameBootChecks、LogObservationDisplayChecks、MetadataReadScheduleChecks
- **CS4**：RarityChecks
- **CS5**：ArchiveRangeChecks、BatchChecks、ClosedNativeGameChecks、CoalescingChecks、CoinCapTransportChecks、CollectorFailureChecks、CompactWireChecks、CurrentGameBootstrapChecks、DarkGiftTransportChecks、EliminationSettlementTransportChecks、ExitCaptureIntentChecks、HandLockTransportChecks、IdleCoverageChecks、IngestV2Checks、IngestV2MapperChecks、IngestV2TransportChecks、IngestV2UploadChecks、KeywordProjectionChecks、LargeNativeDefinitionChecks、MatchmakingChecks、MatchmakingStatusChecks、NativeWarbandChecks、PartyRosterStatusChecks、PendingCommitChecks、PendingNativeRecoveryChecks、PlayerLoadoutTransportChecks、PublicCombatHistoryChecks、PublicCombatMemoryChecks、RealtimeChecks、RecruitPairingTransportChecks、SelectionPreviewPlanChecks、SelectionReportChecks、SelectionStatusChecks、SemanticChecks、SemanticSourceContextChecks、SnapshotDeduplicationChecks、UpgradeBoundaryTransportChecks、UploadAuthorizationRecoveryChecks
- **CS6**：CardDataAuthorizationChecks、CardDataChecks、DirectoryChangeChecks、DirectoryConnectionChecks、IngestCompanionContextChecks、IngestV2CaptureGateChecks、IngestV2DeadlineChecks、IngestV2ErrorStatusChecks、IngestV2SessionChecks、IngestV2WebLoginChecks、IngestV2WebRecoveryChecks、IpcAccessChecks、NativeBoundaryChecks、NativeChecks、NativeConnectionIdentityChecks、NativeHandshakeWaitChecks、NativeStartupChecks、NativeTaskBindingChecks、OracleLoginChecks、RememberMeChecks
- **CS7**：UpdateRecoveryChecks、UpdateShutdownChecks、Tests、CompanionProcessChecks、StagingAccessTests、Tests
- **CS8**：AgentExitChecks、AgentExitSessionChecks、AgentRecoveryChecks、AgentStartupChecks、CloseBehaviorChecks、DataDirectoryMigrationChecks、DefaultProfileChecks、HomePresentationChecks、LoadingQuipChecks、OverlayInstanceChecks、OverlayOrbPlacementChecks、OverlayReceiptChecks、PackageBoundaryChecks、ProtocolActivationChecks、RoomLifecycleChecks、StartupLoginChecks、UpdateClientChecks、WebLoginChecks

建议的先后（与计划阶段对齐）：
1. 现在即可：K2、K3、K4、K5、K9、K12 中依赖阶段02–05的部分，以及 K1、K8 的命令层部分。这些模块已写完，属“写了哪个模块就写哪个模块的测试”的补课。
2. 阶段06完成后：K6、K8 的结算公开部分、K12 的结算路径。
3. 阶段07：K7（与 G18 同一处）。阶段07任务3筛选当前 `src/test` 旧测试时，可直接引用本文的“没必要/错误”结论。
4. 阶段08后：K1 与 S2 的 HTTP/SSE 部分、H1；阶段09任务1：P2；阶段10后：A4、H2、K2 的发布池；阶段11：K10、K11；阶段12任务4后：P1。
5. 阶段16：A*、C*、H3、P3、P4、S1、S3、S4、U1、O1 与全部 C#（CS1–CS8）。其中伴侣相关（S1、S3、S4、U1、CS*）必须在阶段18任务3（Mac 平台抽象）之前完成，作为改动前的守护。

## 4. 没必要

| 组 | 原因 | 已有替代 | 旧文件/用例 |
|---|---|---|---|
| **N1** 被测工具已删除，或已被新运行器取代 | 被测模块已不在 HEAD（c8b/c9/loadgen 压测工具、旧测试运行器与冒烟排程、v2 边界审计脚本）。阶段19任务3会另行判断这些脚本是否重写；重写时再给新脚本写测试。 | — | 10 / 48 |
| **N2** 旧引擎的逐动物规则单测（行为已由新规则测试与 guard 覆盖） | 直接调用旧 skills.mjs/tournament.mjs 计分，并使用数字动物编号；旧代码在阶段08删除。仍然有效的行为已由新规则测试覆盖（28 只动物在 rules/ 下都有用例）。其中与图鉴或约定冲突的条目另列在“错误”一节。 | 已有：engine/rules/animals/*、interactions/*、kernel/*；animal-sources（A01–A28）；smoke/room-contracts（G01–G24） | 30 / 359 |
| **N3** 旧采集流水线的逐动物证据测试（已由 I05–I30、rules/ingest-*、room/ingest-* 覆盖） | 测的是旧采集账本（ingest/rules 下狮子、苍鹰、狗、穿山甲、开局阵容、升本的账本，ingest/combat 下的战斗账本）。新引擎只复用 opening-proof 等少数证明模块，其行为已在 rules 的 R1.5 系列覆盖；旧账本在阶段08后没有调用方。其中“人工优先、回滚、隐私”等跨动物行为已提到 K12、K8 保留。 | 已有：server/ingest-animal-evidence.test.mjs、ingest-animal-special-evidence.test.mjs；engine/rules/ingest-*.test.mjs；engine/room/ingest*.test.mjs | 59 / 604 |
| **N4** 实现参数与视觉细节（违反测试编写约束） | 断言动画毫秒、颜色、尺寸、WebGL 绘制、音色包络、图片边距、与冻结实现逐串比对等；test-writing-rules 禁止复制计时、颜色、尺寸，禁止冻结实现。其中若有用户约定的参数，应从配置读取，在 P2/P3 中按行为断言。 | — | 12 / 109 |
| **E1** 整个文件按已改变的规则断言 | 见“错误”一节逐条说明。 | 替代见“错误”一节 | 5 / 53 |
| **N5** “八名真人逐一投票”解决证据冲突 | Q1 决定：投票机制不保留。2026-11-08 约定改为合法声明自动接受，缺证或冲突由裁判补充复核；表 A 没有投票动作。beta-test-automation 里的两条投票条目同样不重写。 | 已有：K12（裁判复核绑定当前摘要）；盘点表 A 的 review_formal_* | 1 / 7 |
| **N6** beta 公网入口：HTTPS/ACME 证书与 Sakura 隧道 | Q8 决定：beta 公网入口不需要测试。代码与 docs/operations/formal-beta-deployment.md 是否保留不在本文范围。 | — | 5 / 29 |
| **CN1** 用真实日志做的审计程序 | RealEconomyAudit、RealPlayerAudit、RecruitmentCounterAudit 读取真实对局日志，属于审计工具而不是测试（测试只用合成日志）。需要时改为 scripts/ 下的只读审计脚本（阶段19任务3判断）。 | — | 3 个 C# 文件 |
| **CN2** 悬浮球动效参数 | 断言波动/动画参数（测试约束禁止复制计时与尺寸）。若有用户约定的效果，按行为（减少动画时静止等）在 CS8 中保留一条。 | — | 2 个 C# 文件 |

- **N1**：formal-beta-v2-boundary-audit（1 L1）、ingest/c8b-auth-fixture（11）、ingest/c8b-public-full-run（6#）、ingest/c9-capacity-run（3）、ingest/c9-oracle（10）、ingest/loadgen-fixture（2）、ingest/loadgen-stream（2 L1）、ingest/loadgen（1）、unit/smoke-schedule（3）、unit/test-runner（9）
- **N2**：integration/accepted-birds（12# L1）、integration/bird-battle-reports（16# L1）、integration/elephant-automatic（3#）、integration/pangolin-lion-flow（2#）、integration/passive-skills（17# L3）、integration/rooster-skills（22# L2）、unit/accepted-topics-skills（13# L1）、unit/bird-skills（13# L2）、unit/deer-condition（4#）、unit/dog-ice-block（7# L2）、unit/duck-binding-lifecycle（9# L1）、unit/duck-connected-settlement（7#）、unit/duck-wolf-rework（15#）、unit/elephant-automatic（11#）、unit/flamingo-goshawk（19# L1）、unit/god-skills（21#）、unit/lion-survivor-domain（9# L2）、unit/monkey-predictions（5# L1）、unit/mouse-collision（8#）、unit/mouse-condition（4#）、unit/pufferfish-reflection（17# L1）、unit/role-rules-1007（12†# L6）、unit/skills-audit（13#）、unit/skills-revisions（10# L1）、unit/skills-stage（6# L1）、unit/skills（18#）、unit/skunk-auto-passive（9# L1）、unit/skunk-reflection（31#）、unit/skunk-single-hit（12# L4）、unit/viper-immune-record（14# L1）
- **N3**：formal-board-boundary-conflicts（4†#）、formal-dog-boundary-conflicts（19†#）、formal-execution-penalties（6#）、formal-fox-lifecycle（9#）、formal-remaining-lifecycle-review（14†#）、formal-target-evidence（13# L1）、ingest/animal-combat-http（5#）、ingest/battle-registration（15#）、ingest/combat-evidence-boundaries（9# L9）、ingest/combat-ledger（9 L2）、ingest/combat-rules-http（14）、ingest/combat-scope-http（9）、ingest/combat-scope（6#）、ingest/combat-state（1）、ingest/combat-variants-http（3）、ingest/copy-opening-http（5）、ingest/copy-source-scope（2）、ingest/dog-execution-http（13）、ingest/dog-proof（23#）、ingest/dog-rules-http（10）、ingest/dog-scope（12# L1）、ingest/god-opening-http（5）、ingest/hawk-authority（9#）、ingest/hawk-display（2）、ingest/hawk-early-end-http（1）、ingest/hawk-evidence（10）、ingest/hawk-manual-evidence-http（10）、ingest/hawk-rules-http（9）、ingest/lion-authority-http（8）、ingest/lion-boundaries-http（10）、ingest/lion-display（3 L1）、ingest/lion-execution-http（7）、ingest/lion-ledger（15# L1）、ingest/lion-proof（12#）、ingest/lion-rules-http（10）、ingest/lion-variants-http（5）、ingest/manual-rule-http（5#）、ingest/manual-verdict-http（1）、ingest/opening-deep-evidence（29# L1）、ingest/opening-evidence（9 L1）、ingest/opening-rule（6）、ingest/opening-rules-http（19†#）、ingest/pangolin-board-contract（9#）、ingest/pangolin-evidence（33# L4）、ingest/pangolin-rule（22）、ingest/protection-matrix-http（3#）、ingest/registration-display（9）、ingest/settlement-boundaries-http（11）、ingest/settlement-proof（17）、ingest/settlement-protection-http（15）、ingest/settlement-rules-http（11）、ingest/settlement-scoring-http（14）、ingest/settlement-variants-http（11）、ingest/tavern-public-tiers（7）、ingest/tavern-upgrade-evidence（19# L3）、ingest/tavern-upgrade-http（9）、ingest/tavern-upgrade-rule（21#）、integration/skunk-armor-entry（4#）、ui/skunk-armor-entry（3#）
- **N4**：ui/animal-stats-motion（7†）、ui/art-crops（2†）、ui/dimensional-identity（5†）、ui/draw-presentation-timing（22 L2）、ui/native-effects（16†）、ui/prestige-materials（15†）、ui/reminder-audio（6†）、ui/roster-effects-motion（5†）、ui/skill-card-wheel（4）、ui/theme-assets-loading（18† L3）、unit/battletag-parity（4 L1）、unit/oracle-deployment（5†）
- **E1**：ingest/pufferfish-authority（6#）、ingest/pufferfish-http（6）、ingest/pufferfish-public-memory-http（6）、ingest/pufferfish（12）、new-lion-survivor（23# L3）
- **N5**：formal-conflict-review（7）
- **N6**：formal-acme-http（9）、formal-certificate-storage（7）、formal-maintain-https（8）、formal-public-origin（4）、formal-sakura-restart（1）
- **CN1**：RealEconomyAudit、RealPlayerAudit、RecruitmentCounterAudit
- **CN2**：OrbWaveMotionChecks、OverlayOrbPresentationChecks

另有：`tests/support/frozen-reducer/` 与 `build-reducer-fixtures.mjs`（冻结旧实现做对照）没必要；`tests/helpers/*-http-fixture.mjs` 是按动物搭 HTTP 房间的夹具，新层已有 `src/test/server/support/`，不搬；`tests/fixtures/ingest-v2/` 的合成日志与真值文件可在 S1/S2 中复用。旧 `Zoo.Launcher/Tests.cs`（启动器测试，位于源码目录）在整理目录时已删除，若启动器的运行时检查仍需守护，归入 CS8。

## 5. 原待定项的决定（2026-11-08）

你的答复：按我的倾向；live-dev 仍在使用；beta 公网入口不用测试；抽签间隔不用测试。

| 编号 | 测的是什么 | 涉及的旧测试 | 决定 | 落实到 |
|---|---|---|---|---|
| Q1 | 全伴侣内测房：玩家自己建八人测试房、虚拟上帝不计分、机器人自动做选择；证据冲突时“八名真人逐一投票” | formal-conflict-review（7）、beta-test-automation（9）、formal-room-scheduler（6） | 保留测试房与机器人补位；删除八人投票（由裁判复核取代） | formal-room-scheduler、beta-test-automation → K7（两条投票条目不重写）；formal-conflict-review → N5 |
| Q2 | 开发者实时页 live-dev（看伴侣原始投影的开发页面） | live-dev（60）、live-dev-loadout（3）、live-dev-website（4） | 页面仍在用，保留约5条 | 新组 S4（阶段16，可提前）；旧存档兼容 7 条不重写 |
| Q3 | 账号、社区、成就、统计里的旧数据形状兼容测试 | 附录“旧兼容条目”中非规则领域的条目 | 按倾向：阶段10任务3写明“账号与社区的表不碰”，只转换房间、成就与统计。所以账号/社区上的兼容保留（每类合并为一条）；读旧房间、旧结算、旧成就记录的兼容随转换删除 | 附录逐条标了去向：保留（A1–A3、C1–C3、H3 的隐私与神职设置、P3）、删（H1、H2、unit/god-bureau）、并入迁移（A4）、不是数据兼容照常保留（U1 旧版伴侣客户端、O1 与主站平台隔离） |
| Q4 | 已在 beta 库跑过的一次性启动迁移 | A4 组的迁移测试 | 迁移代码保留；每个迁移只留“重跑零改动、失败整体回滚”一条 | A4（合并成一个文件） |
| Q5 | 归档局的“规则版本”标签（如 v26.10.13） | unit/integration historical-rules-versions、ui/tournament-modules 的 legacy wire 条目 | 保留归档局只读标签显示；删除按版本计分的分支及其测试 | P3 一条页面测试；A4 只测版本标注迁移本身 |
| Q6 | 教程文案测试 | ui/demo-guide-ui（89）、ui/demo-toolbar-ui（67）、settlement-facts-ui 的 teaching explain 等 | 只测流程能走通，不测文案 | K7、P2 |
| Q7 | 抽签揭晓间隔（400ms → 150ms） | ui/draw-presentation-timing（22） | 不测间隔 | 仍归 N4。“所有视角共用同一揭晓截止时间”是行为不是参数，作为一条并入 K2；若你认为这条也不需要，从 K2 删掉即可 |
| Q8 | beta 公网入口：HTTPS/ACME 证书维护与 Sakura 隧道重启 | formal-acme-http（9）、formal-certificate-storage（7）、formal-maintain-https（8）、formal-public-origin（4）、formal-sakura-restart（1） | 不测 | 从 O1 移到 N6 |

逐文件明细、全部旧兼容条目的标题见附件 [legacy-test-triage-20261108-files.md](legacy-test-triage-20261108-files.md)。
