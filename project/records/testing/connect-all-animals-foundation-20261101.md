# 全28动物：判定契约、实际战斗与权威时钟基础验收

日期：2026-11-01。分支：`codex/formal-room-companion-beta`。唯一进度在主站 `project/records/progress/optimization-progress.md`；本记录是阶段证据，不把基础接入计为28/28完成。

## 已实现范围

- `animal-verdict.mjs` 定义六状态、规则版本、声明、窗口、真实闭窗引用及规范证据摘要；深冻结，否定事实须有限范围完整闭合。
- SourceReducer 保留已采的实际生命/护甲损失、升本前后值、兔子资源能力计数和选择证明。默认规则 reader 无法经 rounds/context/players 绕过私密 section 权限。
- 现行 `applyIngestRoomEvents` 在河豚专线之后调用真实击杀和实际战斗适配：`registerIngestCombats`、`registerIngestBattles`。不加载退休 `createFormalAutomation`。
- 真实击杀要求已绑定双方、完整八人轮初存活榜、当轮出局、真实配对和明确致命归属；幽灵、自杀、先前出局、来源/配对冲突不登记。不以展示伤害生成实际损失。
- 刺猬按实际生命加护甲损失≥10登记；猫头鹰按明确胜负及双方空场证明的平局登记，排除声明黄昏回合。复用领域扣分、反射、熊免疫与共生生效校验；没有相应动物不写技能结果。
- 持久登记溯源防重放、重启和裁判撤回后复活。晚到实质反证生成摘要绑定复核，五条结算入口阻止未处理复核；普通 HTTP 不能冒充内部证据权限。
- 裁判正式控件支持保留/撤销、必填说明，草稿按种类/ID/摘要隔离；非裁判及历史无复核载荷。浏览器使用展示白名单，不暴露内部 cursor/seal/来源复核/登记溯源。
- 四种演示视角复用正式控件，演示操作只写隔离状态；选手/裁判教程同步解释。
- v2 技能时钟只读单一聚合 `game.clock`。来源 seq 与可靠边界决定阶段；单人结束不冒充整局。持久服务器心跳二十秒过期撤销，心跳不能复活旧阶段，须新语义边界。启动即检查过期，定时器关闭清理，失败原子回滚。

## 真实入口与分数证据

`tests/ingest/animal-combat-http.test.mjs` 启动实际 `startFormalBetaIngestV2` 网站、ingest及两端SQLite；八来源通过配对、session、capture和frames HTTP入口，经过SourceReducer、RoomAggregator、seal、网站消费和领域动作。

5项通过、0失败/跳过：

1. 普通真实击杀写入唯一领域事件，白狼+2、蜘蛛对击杀者−2，最终分数与trace吻合；重复帧、两服务真实SQLite重启仍不重复。
2. 网站应用表触发器故障使领域状态、应用去重和游标一起回滚；解除故障后补消费成功。
3. 权威recruit→combat；八来源gap后时钟为空；新round_changed才恢复。
4. 10点实际护甲损失写入刺猬与猫头鹰登记，攻击值99不作为损失；最终owl方−0.5、hedgehog方+0.5，重启/重放只作用一次。
5. 9点真实损失不触发刺猬；来源未证明的零伤害不生成猫头鹰平局或击杀。

补充领域反例覆盖：晚到幽灵/对位/初始榜冲突、旧摘要拒绝、不同反证重开、裁判撤回保持权威、原生/复制/共生、熊免疫/臭鼬反射、settlement合法迟到和分数预览刷新。雄鸡仁未证明完整首杀范围与该轮末存活时不推测奖励；狮子缺可信对象时不按到达/UUID选人。

## 测试与现场

- 本阶段 ingest 首轮289/289，0失败/超时/跳过。日志：`zoo-work/logs/optimization/beta/connect-all-animals-foundation-ingest.log`。
- `npm run test:ingest`最终306/306，0失败/超时/跳过；比首轮增加独立私密快照builder的17项测试。日志：`zoo-work/logs/optimization/beta/connect-all-animals-foundation-ingest-final.log`。快照尚未接管线，不能据此声称A4完成。
- UI/隐私/演示相关定向75/75，0跳过；其中两种复核表单实际提交和四视角隔离均有断言。
- 待办提醒把待复核计入总数并阻止可完赛提示；局后及结算阶段只增加复核提醒，不扩展旧技能待办窗口。通知知晓不替代裁决，新摘要重新提醒，首要链接定位摘要绑定的正式表单。
- 提醒、表单及隐私最终定向27/27，0跳过；更广相关回归121/121，0跳过。日志：`zoo-work/logs/optimization/beta/connect-all-animals-review-ui-final.log`。
- 主Agent最终smoke：37/37文件、477/477测试、0跳过。证据：`zoo-work/logs/optimization/beta/smoke-2026-11-01T15-55-01-730Z.{json,tap}`。
- `npm run check:source`、`npm run check:lint`通过；`git diff --check`通过。
- 浏览器使用真实createServer及当前dist，合成八人和正式applyIngestRoomEvents。裁判保留一次、撤销两次，pending依次3→2→1→0；领域击杀2→1，反甲报告withdrawn，猫头鹰报告保持approved。选手和旁观者HTTP200、JSON无内部字段、DOM无复核表单。提醒修复后重建三项pending，顶部显示3项复核且不提示可完赛；截图06、07验证提醒与表单定位。证据与复现：`zoo-work/evidence/connect-all-animals/foundation-ui/`。使用隔离临时DB，不触及生产库。
- 阶段提交结果在提交后补入唯一进度；本节尚未声称线上已加载新后端。

## 明确未完成范围

- 28动物映射已写在 `project/records/analysis/animal-ingest-map-20261101.md`；映射不是逐动物端到端完成证据，C01–C28保持未勾选。
- 统一判定契约尚未在所有规则窗口使用；私密阵容、资源与选择尚未传入网站受信规则层。下一阶段的独立 `rule-snapshot` builder及其17项测试尚未接生产管线，不计为A4完成。
- 否定事实、零击杀/零选择、完整范围与机械待办闭合、更正seal和全部生命周期仍需补接。
- 狮子用户新清单的目标含义待用户澄清；当前v2安全门不实现新目标语义。穿山甲须由旧出牌活动改为完整开战阵容判断。
- 穿山甲未来契约预检13项中7通过、6失败，0跳过；失败表明动作层尚缺完整性/闭窗/计数/判定一致性门控。待修测试及原exit1日志保存于 `zoo-work/evidence/connect-all-animals/stage2/`，未计为当前阶段通过测试。
- 本阶段未改伴侣输入或协议，不重新构建伴侣。领域差异仅针对v2内部证据与复核，主站无此入口；没有移植或发布主站规则变化。
- 未改生产库；尚未重启内测或宣称F项完成。goal保持active。
