# 测试失败分诊与验收

## 2026-10-28 赞助方向扩充

证据`../zoo-work/logs/optimization/sponsorship-kinds-20261028/`。后端35/35、UI36/36、零跳过；涵盖新分类保存/编辑/重启、管理通知和回执、旧已认领会话及幂等重试、失败回滚、快照恢复。4176实际表单和4174内联真实CSS隔离DOM共8项明暗/宽窄检查通过，未提交正式申请。生产只读dry-run后对fresh VACUUM副本迁移，58张原表含sqlite_sequence行哈希完全一致，索引/触发器和rowid保留、quick_check=ok、外键0异常；快照及恢复副本与原内容一致。

首次浏览器脚本用JSON对象键顺序比较选项，CLI输出排序后误报；改为按键比值并检查选中顺序，8项通过。首轮副本迁移发现空表重建新增sqlite_sequence seq=0行，修复保留原序列行有无状态并新增回归后，fresh copy全部一致。新增已认领会话测试首次因fixture缺自身alias导致原工作流补齐一行，补齐真实旧库对应alias后通过；失败均不计通过，未直接试改生产库。

正式后端603ms恢复，PID77688；启动后业务表保留，实际访问正常更新页面足迹。首轮激活脚本要求全部表完全相同，因活动时间变化报错，补充核对原活动键/首访不变、末访不倒退后通过，未忽略业务表差异。发布标准smoke并发2：32/32文件、424/424、零跳过、20.768秒；公网27项通过，探测会话注销。current=sponsorship-kinds-20261028，1030文件；未运行全量、未提交正式申请，4176沿用原数据保留。

## 2026-10-28 账户主页底部与管理申请文案

证据`../zoo-work/logs/optimization/profile-bottom-20261028/`。真实4176账户页scrollHeight1509、body1333.875；分别隐藏云/天空不变，只移除不可见刷新币说明恢复1334。最小修复account.css默认不布局tooltip，悬浮/焦点/点击时恢复显示；独立只读复核通过。99/99既有profile-ui测试、零跳过；浏览器4176最终20项、4174内联真实CSS/隔离DOM最终4项通过，1280/390明暗长短页footer贴底、继续下滑不再移动、说明交互保持。管理申请placeholder完整203字符，390px原输入框可滚动查看；未提交表单。

发布`profile-bottom-20261028`：标准smoke并发2，32/32文件、424/424、零跳过；1030文件构建并原子启用。公网11项通过，完整示例/新CSS摘要/修复规则、压缩缓存与旧哈希兼容，测试会话注销成功；无服务重启，未运行全量。

首次浏览器脚本在底部点击视口外标签超时，改为瞬时滚入视口；第二次统计页已卸载资产浮层，指标读取null报错，改为允许浮层不存在。4174夹具首次未解析CSS根路径、随后误把SVG编码片段当图片路径，修正后4项通过；失败均未计通过，首次before截图输出目录缺失已建立后重拍。仅改一份CSS三条规则及HTML占位文案；发布smoke和正式资源结果见进度与外置发布日志。

## 2026-10-27—28 工坊、皮肤资产与教程上线

证据`../zoo-work/logs/optimization/workshop-release-20261027/`。正式publish标准smoke并发2，32/32文件、424/424、零跳过、20.884秒；1030文件构建并激活workshop-skins-tutorial-20261027。公网最终62项通过（public-verification.json），含教程新脚本、页面/接口、20MiB存储约束、旧哈希兼容与缓存；未运行全量。维护备份完整校验通过，启动快照先于迁移；原49表中47表行内容启动后相同，另2表变化为1条申请自身别名、正常页面足迹。preservation.json确认原键、首次时间与成绩保留、quick_check=ok、外键0异常。

首次内联PowerShell重启命令被自动审批拦截，未执行、服务未停；改为具备已验证备份、进程完整命令/创建时间、双端口归属校验的独立维护脚本。第一次脚本因PowerShell日期本地/UTC比较拒绝执行，修正为双方ToUniversalTime后才成功重启，约600ms恢复。Windows定点停止，不宣称优雅退出；最终PID25072。

公网验收初轮误用`/animal`导致404，改用实际`/animal.html`；首轮logout缺JSON请求头返回415，该轮登录会话未主动注销且原始token未保存，不直接改生产会话表或撤销其他登录。第二轮误用`js/main.js`，改为发布清单真实入口`js/tournament/main.js`。首/二轮报告独立保留，不计通过；最终62项及注销均成功。未创建正式议题、上传测试附件、发码/兑换或调整皮肤选择。

## 2026-10-27 工坊指定四色与20MB附件

最终相关7文件177/177、零跳过；标准smoke并发2，32/32文件、424/424、零跳过、21.189秒（smoke-2026-10-28T06-30-23-566Z）。全仓eslint、source guard（12源码/0问题）、diff通过；发布dry-run构建1030文件通过，未激活、未运行全量。证据沿用外置workshop-layout-20261027/。

初轮新增迁移CLI用例结束时SQLite尚未关闭，清理报EBUSY，176/177不计全绿；将关闭与清理合并到同一个after回调后177/177。测试覆盖20MiB完整边界及多1字节拒绝、9MiB HTTP越过旧JSON限制、8MiB旧表快照/升级/rowid/索引/触发器/子表外键及失败回滚。4176沿用原数据重启，10条原议题与旧ZIP内容保持一致；实际浏览器20MiB ZIP上传并下载哈希一致。首次发布点击未落到按钮，瞬时滚入视区后再次原生点击成功，未将首次点击计为通过。

四色与提亮在4176实际页面、4174源CSS/JS独立夹具核对明暗与390px截图；附件在描述下方，弹窗client/scroll均322、文档375。生产只读一致性副本累计迁移与自动快照核对50张原表内容一致，quick_check=ok、外键0异常；生产库未改。

## 2026-10-27 工坊彩色标签、统一尺寸与网站ZIP

最终7个相关文件174/174、零跳过；标准smoke并发2，32/32文件、423/423、零跳过、21.428秒（smoke-2026-10-28T05-33-28-940Z）。全仓eslint、source guard（15源码/0问题）、diff通过；发布dry-run构建1030文件通过、未激活，未运行全量。最终独立复核无剩P1/P2。证据在外置workshop-layout-20261027/。

原生浏览器复现背面滚动条占宽；最终两面使用相同gutter，保留自然换行。明暗主题核对彩色前缀/边框/淡底及子类颜色，分类/状态实测同为25.25px、11px字体、卡片2px/3px内间距、5px圆角。390px文档375、卡片两面宽/滚动宽均331，无横溢；4174独立夹具复用实际CSS/JS，未写生产。翻页动画期间矩形高度受透视变化，未将该瞬态读数计为最终尺寸；稳定后offsetHeight及计算高度一致。

ZIP单元/HTTP/迁移测试覆盖大小、目录/内容校验、归属、事务回滚、鉴权、保留/替换/移除及级联删除，UI覆盖迟到读取失效。初轮UI夹具把全部文件输入数量仍当作4，新增ZIP后改为分别核对4个PNG与1个ZIP；读取错误夹具补齐FileReader.onerror后通过，未跳过断言。独立构造的真实331字节ZIP上传、编辑保留、下载及隔离预览重启后哈希一致。生产只读VACUUM副本累计迁移与自动快照验证50张原表行内容一致、quick_check=ok、外键0异常。最终重启后探测脚本初次误读响应的topic字段，按实际discussion字段修正，失败不计通过；产品接口未改。

## 2026-10-27 议题背面微调、七字标题与收益标题

相关150/150、零跳过；最终smoke并发2，32/32文件、423/423、零跳过、23.459秒（smoke-2026-10-28T05-12-31-869Z）。全仓eslint、source guard（3源码/0问题）、diff通过，发布dry-run构建1030文件通过，未激活、未运行全量。4176实际浏览器背面按钮28px/间距4px，标签与标题区域底部均78px；标题700/正文400，明暗分别读回绿红颜色。正面七字、背面全文，390px无横溢；4174实际CSS/JS隔离夹具截图已看。

原生工具两次等待返回连接读超时，未计为验收；后续重新读取页面、瞬时滚入视区并核对翻转矩阵/几何/截图通过。4174重复注入夹具一度碰到已声明fixtureStyle，重载独立页面后重新注入成功；失败不计通过。产品未改动滚动/计数/投票流程，未提交投票或修改生产库。

## 2026-10-27 工坊卡片排版与预览计数

最终顶部结构调整后相关169/169、零跳过；标准smoke并发2，32/32文件、423/423、零跳过、21.059秒（smoke-2026-10-28T05-02-59-614Z）。全仓eslint、source guard（8源码/0问题）及diff通过；紧接smoke的发布dry-run构建1030文件通过，未激活，未运行全量。最终390px相同卡片有无预览均263.328px，作者/日期首字对齐，无卡片横溢；背面完整标题、上下支持/反对真实点击与独立复核通过。

实际浏览器检查过按钮翻面定位、同行拉伸、浅色工坊标签对比及作者内边距；最终按用户约定保留正反页各自的预览入口、整卡背面滚动，正面五字标题、背面全文，反对仅在背面支持下方。390px九类卡片检查文档宽375、卡片无横溢，作者/日期首字均x=33；预览按钮26px，有无按钮的相同卡片高度均294.328px（最后顶部结构调整前的对照，不当作最终固定高度）。滚轮实测背面到底时页面513→613、到顶时613→513，计数实际HTTP正面预览1→2、背面再次预览仍2，遵守一小时去重。未提交反对票。

4174生成夹具首次因嵌套模板转义失败、随后因CSS根路径import未处理失败，均未计通过；改为独立生成卡片与上传表单、内联实际CSS/图片后验证通过。预览示例脚本首次误用超过五字的机制标题，重试产生一条相同动物调整示例；仅用4176隔离API按精确内容识别，补齐管理删除理由后清掉该重复示例，最终新增7条、合计9条，未写生产库。原生滚轮检查脚本曾在持久eval作用域重复声明变量，后续改IIFE独立作用域并重测通过。全部证据在`workshop-layout-20261027/`，不将失败夹具或未结束的翻转点击计为验收通过。

## 2026-10-27 工坊其他分类与实景浏览

接续收尾恢复4176隔离预览，首轮检查误把已登录访问`/auth`的正确303跳转预期为200；修正夹具后，已登录303、退出后200、工坊与浏览资源200、两类示例和四图读取均通过。过程未修改产品源码，原smoke与相关测试结果不重复运行或合并计数；最终证据`workshop-browse-20261027/preview-restored.json`。

39个相关文件417/417、零跳过（workshop-browse-20261027/related-final.log）；标准smoke并发2，32/32文件、423/423、零跳过、25.569秒。独立复核131/131、发布1030文件依赖闭包完整。预览首次实测发现正式CSS background简写重置了图片铺设方式，已显式设置cover/center/no-repeat并在四个区域读回确认。4174独立DOM夹具首次因未登录、外链资源401而未渲染子帧，不计通过；最终在该origin复用实际HTML、打包后的共享renderer、CSS及内联原图片素材，4个子帧各1区域/1真实星空装饰，390px文档宽375，截图已看。4176真实HTTP账户完成4图草稿浏览/发布后浏览及其他分类创建/刷新/筛选；不把4174模拟资产当作整站验收。未运行全量测试。

## 2026-10-27 开发者资产发放

数据模块首跑持久化夹具在关闭SQLite前删除文件，Windows报EBUSY；调整清理顺序后相关51/51。HTTP/兑换首轮19/22，失败来自夹具普通账号仍携带开发者expectedAccountId以及邀请码示例32位而实际格式为30位，修正后再发现新账号切换本身会重置表单；迟到响应测试改为比较切号后的重置次数并保留新草稿，最终该组41/41。最终25相关文件362/362、零跳过；未改变业务断言或跳过用例，未运行全量。

首次标准smoke并发4时skill-visibility文件25秒超时，31/32文件、396个已完成用例通过，该次不算全绿；同一文件单独运行27/27、零跳过、18.046秒。关闭隔离浏览器/服务后以并发2再跑标准smoke，32/32文件、423/423、零跳过、27.117秒，未改变文件/总超时门槛。原始日志与后续验收留在外置 `asset-distribution-20261027/`，不能据此断定超时根因。浏览器首次预览默认未启用刷新币，实际验证了关闭刷新币时仍可发皮肤；再以同一隔离库显式启用刷新币重启，旧入口的直接发放及3账户收据通过，生产服务未停启。

## 2026-10-27 创意工坊与皮肤文案

相关44文件548/548、零跳过。首次smoke423/423通过；随后发布dry-run与548项相关套件同时运行时，skill-visibility文件25秒超时，31/32文件及396个已完成用例通过，该次不计全绿，不能据此断定超时根因。相关套件结束后独立运行同一发布dry-run，32/32文件、423/423、零跳过、15.831秒，构建997文件通过。未修改超时门槛或跳过用例，未运行全量测试。日志位于外置 `creative-workshop-20261027/` 的 `related-final.log`、`release-ready-dry-run.log`（失败）和 `release-ready-isolated.log`（最终通过）。

浏览器首次390px投稿表单发现长条构图示例触发横向溢出；修正容器与SVG宽度约束并增加断言后，实际dialog client/scroll均322px、四示例均252px，截图已复查。迁移副本首次摘要按列位置序列化造成误报，逐字段比对无差异，改为字段名排序后所有原表内容一致；原失败证据保留，不当作数据丢失或迁移通过依据。

## 2026-10-27 皮肤与结算完赛修复

皮肤首轮smoke默认并发12时skill-visibility文件25秒超时，31/32文件、394个已完成用例通过，不能算全绿；并发4复跑421/421、零跳过，发布时再次421/421。结算修复初轮新测试两处夹具断言错误：两局共生总分的冠军应为上帝；HTTP拒绝回滚后引擎已替换房间，修复夹具须重新取房间引用。两项均已纠正，最终定向26/26、共享演示/裁判/护甲/河豚135/135、smoke422/422，全部零跳过。首轮失败证据保留于外置`skin-finish-20261027/`，本轮未运行完整全量套件。

## 2026-10-26 计划 E M3

修复后完整复验为4010/4011通过、1环境跳过、0失败，142.963秒，证据`round-20261026e/m3/full-fixed/all-2026-10-26T10-45-11-053Z.json`。环境跳过不计通过；本轮未改变生产启动脚本或系统执行策略。

正式发布后首次全量为4005/4011通过、5失败、1环境跳过，142.786秒，原始证据`round-20261026e/m3/full/all-2026-10-26T10-39-59-329Z.json`保留。图鉴路由夹具读取正式release却与dist逐字比较，现显式隔离releaseRoot；注册测试被PowerShell RemoteSigned拒绝从原仓库路径执行，现将待测脚本原始字节复制到隔离fixture执行，未修改系统执行策略或减少断言，具体路径安全区判定原因未证实。修复提交`6d96190`的changed为5/5通过；全量复验另记，不能用定向通过替代。

## 2026-10-26 计划 E M2

主站采集、平台桥、伴侣发布与卡牌渲染专属测试随退役实现删除；Oracle 纯签名上下文测试迁入 `tests/unit/oracle-gate.test.mjs`，账号、赛事、身份预览及三项跨站密钥迁移安全测试保留。下文旧测试名和计数均是历史证据，不是当前待运行清单。

BattleTag 首次冒烟与大型 changed 并跑时，skill-visibility 文件在 25905 毫秒超时；原失败保留，单独复跑 421/421 通过。服务端删除的 changed 为 930/931（1 环境跳过、0 失败），独立冒烟 421/421；页面清理定向 9/9、changed 4/4、冒烟 421/421。阶段全量另行记录，不将环境跳过写成通过。证据在外置 `round-20261026e/m2/`。

## 2026-10-25 C轮阶段2

恢复更新API9项、automation47项、主站timezone1项、签名库/迁移6项与Oracle原生边界测试。签名CLI/构建/handoff3项及真实publisher CLI完整链5项在beta72917c8，避免引用已移交实现。独立Reviewer审查来源/覆盖，补回三条真实recordOutcome失败路径；Oracle最终定向40/40（新8+旧32）。主站低风险登录L0与beta L1为既有分叉，不改规则。

实际全量 `round-20261025c/stage2/main-full/all-2026-10-25T16-29-29-888Z.json`：340文件338pass/1全跳过/1fail，4281测试4278pass/2fail/1skip，零超时取消未运行。唯一失败windows-launcher，两个启动场景因线上占用4174，退出前EADDRINUSE，与阶段3计划问题一致。该全量在Oracle最后三项补充前执行，未包含新增三项；它们随后定向40/40验证，不合并为虚构单次全量数。冒烟32/32、421/421、零跳过。无服务重启或生产写入。

更新时间：2026-10-24；主站 `master`。本文件记录实际执行结果，跨轮计划仍以 [optimization-progress.md](../progress/optimization-progress.md) 为入口。日志时间戳均为 UTC，证据统一保存在仓库外 `..\zoo-work\logs\optimization\`。

## 本轮 checklist

- [x] 批次04主站完整首跑：355文件通过、2全跳过，4302通过/9环境跳过，0断言失败；demo-views单文件45秒超时，未算通过。该64例旧基线37.158秒、独立复验64/64为40.356秒，已给全量该文件90秒明确上限；冒烟55秒总预算和超时失败分类不变。
- [x] 新发布工具在工作区时复跑主站完整测试：359文件357通过2全跳过，4374通过9跳过，零失败/取消/超时/未执行，129.913秒。证据all-2026-10-24T13-26-24-650Z.json；原超时记录保留。

- [x] 记录首次托管CI在job创建前失败：job.env使用非法runner上下文；修复到step后，两站actionlint真实校验通过。托管测试运行结果另记，不把语法检查当CI通过。

- [x] 明确列出 32 个完整核心测试文件，覆盖六类核心行为；增加 `npm run test:smoke`。
- [x] 为完整测试递归发现测试文件，限制并发、用例/文件/整体期限，保留每文件 TAP 与 JSON。
- [x] Windows 默认日志目录移出仓库；超时清理拥有的进程树；环境跳过单列，不写成通过用例。
- [x] 修复 fox 首局池夹具，提前注册 HTTP/SSE 清理，读写加实际超时；独立和整批均验证。
- [x] 逐项分类本轮首轮 28 个失败文件（111 个失败用例、1 个取消用例），修复有合同依据的过时期望。
- [x] 对讨论接口 `fetch failed` 做独立复测，并保留原始失败证据。
- [x] 为 Windows/.NET/维护与大量真实等待的集成文件保留明确合理期限。
- [x] 修订标识保留显式外部事实；狮子与免疫窗口测试按正式规则验证真实效果。
- [x] 确定性复现并修复教程狩猎自动登记错误；两站共享演示驱动四视角回归、关联测试和最终冒烟通过。
- [x] 完整分诊基线回填：0 失败、0 超时、0 未执行；环境跳过明确列出。
- [x] 演示驱动与备份最终修复冻结后由主 Agent 统一执行最终完整测试并回填结果。
- [x] 独立 Reviewer 验收及主 Agent 统一提交：主站 `3eabd55`，内测 `21e6076`；最终 runtime 与备份路径窄审均无剩余阻断，原发现及修复日志保留于仓库外。

## 执行证据

批次03阶段1–5最新完整执行：主站 `all-2026-10-24T11-24-43-913Z`，357文件中355成功、2全环境跳过，4361用例中4352通过/9环境跳过，0失败/取消/超时/未执行，110.375秒。此前M1首轮4项catalog/short-profile旧no-store/HEAD未压缩长度断言按新发布缓存合同修正，失败原日志 `all-2026-10-24T10-26-15-842Z`保留。完整执行之后详情来源入口修复与监督器真实CLI冲突分别专项通过；新增加的回归首轮URL相对/绝对期望错误保留在main-review-fixes.tap，修正后37/37。冒烟 `smoke-2026-10-24T11-36-56-324Z` 421/421、16.520秒。最终完整冻结复跑及提交记录继续更新，不抹去已有失败证据。

| 执行 | 结果 | 证据前缀（目录同上） |
| --- | --- | --- |
| 初轮完整 `npm test` | 343 文件；315 个文件进程成功、28 失败；4,283 用例中 4,162 通过、111 失败、1 取消、9 环境跳过；108.289 秒 | `all-2026-10-24T06-35-20-160Z` |
| 冒烟 `npm run test:smoke` | 32/32 文件，421/421 用例通过，0 跳过；15.936 秒 | `smoke-2026-10-24T07-20-45-180Z` |
| 完整复测一 | 347 文件（新增 4 份 M0 测试）；331 文件进程成功、15 失败、1 超时；4,303 用例中 4,269 通过、25 失败、9 跳过；123.713 秒 | `all-2026-10-24T07-21-08-271Z` |
| 完整复测二 | 347 文件；344 个文件进程成功、3 失败；4,307 用例中 4,292 通过、6 失败、9 跳过；122.902 秒。剩余三份合同测试随后独立复测 41/41 | `all-2026-10-24T07-25-56-051Z`；`contracts-final-recheck-2-2026-10-24.tap` |
| 最终冒烟中的新增发现 | 31/32 文件，420/421 用例通过、1 失败、0 跳过；15.322 秒。该轮不可标全绿 | `smoke-2026-10-24T07-29-28-903Z` |
| 教程认证独立复测 | `node --test --test-reporter=tap tests/integration/account-auth.test.mjs`：16/16，0 跳过；6.390 秒。单次复测通过不能抹去随机失败 | `account-auth-recheck-2026-10-24.tap` |
| 讨论配额独立复测 | `node --test --test-reporter=tap tests/integration/discussion-quota-rewards.test.mjs`：6/6，0 跳过；1.908 秒 | `discussion-quota-recheck-2026-10-24.tap` |
| 在线状态独立复测 | `node --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap tests/integration/presence.test.mjs`：39/39，0 跳过；31.162 秒 | `presence-recheck-2026-10-24.tap` |
| 演示修复前完整 `npm test` | 347 文件：345 个文件通过、2 个文件全部环境跳过；4,308 用例中 4,299 通过、9 环境跳过，0 失败/取消/超时/未执行；117.690 秒。该次成功不消除此前发现的教程随机错误 | `all-2026-10-24T07-30-28-708Z` |
| 演示错误确定性复现 | 新回归在两站旧代码均为 2/6 通过、4/6 失败；auto/test/player/judge 四模式均触发同一狩猎校验异常 | `demo-combat-before-fix-2026-10-24.tap`；`beta-demo-combat-before-fix-2026-10-24.tap` |
| 主站演示与教程关联 | 9 文件，157/157 用例通过，0 跳过/取消；56.459 秒，包括完整选手与裁判教程 | `main-demo-related-2026-10-24.tap` |
| 内测演示与教程关联 | 首轮 9 文件，158/159 通过；随机演示旧夹具遗漏隔离教学时钟。修正后受影响的演示单元与新回归两文件 24/24 通过，4.262 秒；其余 135 项使用首轮通过证据 | `beta-demo-related-2026-10-24.tap`；`beta-demo-unit-final-2026-10-24.tap` |
| 主站最终冒烟 | 32/32 文件，421/421 用例通过，0 跳过/取消/超时；25.400 秒 | `smoke-2026-10-24T07-41-51-992Z` |
| 内测最终冒烟 | 32/32 文件，423/423 用例通过，0 跳过/取消/超时；24.541 秒 | `beta\smoke-2026-10-24T07-41-51-969Z` |
| 主 Agent 最终冒烟 | 32/32 文件，421/421 用例通过，0 跳过/取消/超时；15.324 秒 | `smoke-2026-10-24T07-43-38-332Z` |
| 最终冻结代码完整 `npm test` | 348文件：346通过、2全环境跳过；4316用例中4307通过、9环境跳过，0失败/取消/超时/未执行；118.972秒。含新演示6例和备份16例 | `all-2026-10-24T08-33-07-031Z` |

旧计划中的“2026-10-23 126 失败”是历史统计，当前代码与文件数已有变化；本次使用上述原始完整日志建立可复核的新基线，没有把历史统计当成本轮重跑结果。

## 初轮失败逐文件分类

以下数量来自初轮 JSON 的 `fail`；取消另列。修复只调整测试夹具、文案/数据合同或运行期限，未改变比赛规则。所有原失败名称和断言堆栈保留在初轮 TAP/JSON，可按表中文件定位。

| 文件（均在 `tests/`） | 初轮失败数 | 分类与处理依据 |
| --- | ---: | --- |
| `companion-update-windows-e2e.test.mjs` | 1 | 更新合同已淘汰旧 `app/plugins`，测试仍要求保留；按主站原更新合同（2026-10-24移到内测 `docs/archive/history/companion-hot-update-contract-master-2026-10-24.md`）改为确认移除，仍验证外部账号与配置保留。真实 Windows 下载、安装、启动复测通过。 |
| `integration/auto-score-skills.test.mjs` | 23 | 首局随机池排除狮子/猴子；旧 Fisher-Yates 流仍按全池计算。真实首局按新池抽签；必须覆盖的历史狮子/猴子技能 fixture 显式安装，不放宽正式抽签规则。43/43 复测通过。 |
| `integration/combat-reports.test.mjs` | 10 | 同类旧首局池；不相关猴子占位改为孔雀，保留击杀登记与隐私断言。11/11 复测通过。 |
| `integration/discussion-quota-rewards.test.mjs` | 1 | 首轮 HTTP `fetch failed`；独立 6/6 与后续完整执行均通过，尚未复现同一连接失败，保留为已知瞬态，不归因于文案或跳过。 |
| `integration/passive-skills.test.mjs` | 20 | 旧首局池和猴子/狮子占位；历史快照补全已存在的 `achievementReports: []` 标准字段，保留历史/累计分不变断言。21/21 复测通过。 |
| `integration/rooster-skills.test.mjs` | 2 | 锦鲤加入后动物总数不再是 27；仍锁定公鸡位置、自动技能和 God 独立身份。历史夹具补标准字段。22/22 复测通过。 |
| `integration/skill-collaboration.test.mjs` | 16 | 旧首局池打乱后导致前置角色错误；修正池，所有回执/截图/通知隐私断言保留。17/17 复测通过。 |
| `integration/tournament.test.mjs` | 1 | M0 新增启动前 SQLite 快照，临时目录合理增加 `backups/`；明确验证存在 `pre-start-*.sqlite`，未忽略目录内容。27/27 复测通过。 |
| `integration/windows-launcher.test.mjs` | 2 | 启动器临时 fixture 未复制前端新依赖 `tutorial-versions.js`；补夹具，3/3 真实 Windows 启动/替换/无关进程保护通过。 |
| `publish-update-cli.test.mjs` | 1 | 旧测试写死三份配置均为 0.1.2；MSBuild 项目可覆盖共享默认。按实际有效版本验证 Desktop/Agent 相同且版本语法合法，不改发布版本。4/4 复测通过。 |
| `ui/animal-reference-preview.test.mjs` | 1 | 现有交互说明从 77 增至 80；更新总数，保留逐项动物名称、技能、链接、转义验证。 |
| `ui/animal-revision-credits.test.mjs` | 3 | 167→170 条、8→10 项提案；新两项使用持久化 `topic-UUID` 和显式署名，来源没有可重建作者。严格保留显式事实；旧八项仍验证 source.author 推导，排序/编辑重应用后所有 ID/署名稳定。见下方合同说明。 |
| `ui/catalog-discussion-sources.test.mjs` | 3 | VM fixture 缺 `rules-version-label` 与 `animal-stats-motion` 依赖；加载真实模块，保留来源去重与恶意链接断言，避免异步 unhandled rejection 假通过。 |
| `ui/lobby-presets.test.mjs` | 1 | VM fixture 缺 `demoEntryMarkup`，补空入口 stub，保持 BO2/BO3/BO5 默认值断言。 |
| `ui/postgame-combat-ui.test.mjs` | 1 | 正式动物说明改为 `鹦鹉「复制」取得投毒时`；更新精确文案，保留独立登记要求。 |
| `ui/pufferfish-reflection.test.mjs` | 1 | 正式文案使用“本技能主体”；保留主体/其他存活者反弹差异以及首页/手册规则表同步断言。 |
| `ui/reflection-reference.test.mjs` | 2 | 图鉴交互说明替代旧“逐动物规则表”导语，且技能名加引号；保留三层有符号收益、禁用与唯一重复借用例外断言。 |
| `ui/skunk-rule-link.test.mjs` | 1 | 同类图鉴导语更新；仍要求正式面板单一安全规则链接、精简描述与共享显示。 |
| `unit/achievement-catalog.test.mjs` | 1 | 缺议长成就的已有目录；按实际公开成就来源合并，保留唯一性与分类覆盖。 |
| `unit/achievement-events.test.mjs` | 1 | 缺纪念、God 服务、议长等已有目录；补覆盖，保留空库零人/零占比与隐私字段断言。 |
| `unit/bear-target-selection.test.mjs` | 1 | 已采纳的新狮子无预选目标，旧用例仍要求请求时拒绝熊。改验无目标申报，再登记真实熊对象，仍严格要求 `immune` 与 `ineffective`。 |
| `unit/flamingo-goshawk.test.mjs` | 1 | 动物总数不再是 27；从角色名表校验总数，仍锁定火烈鸟位置、自身/熊不可选等行为。 |
| `unit/god-skills.test.mjs` | 1 | 全动物循环新增锦鲤却无骰子/局后阶段夹具；加入合法骰子和正确阶段，保留独立次数/主体/计分追踪。66/66 复测通过。 |
| `unit/postgame-preparation.test.mjs` | 9 | 旧首局池、非关猴子/狮子占位和漏列锦鲤的局后技能；补全真实阶段，19/19 复测通过。 |
| `unit/reflection-execution.test.mjs` | 4 | 第二局正式众选增加本人就绪确认；通过真实 `confirm_pick_animal` 完成五名众选者就绪，未关闭门禁。26/26 复测通过。 |
| `unit/restore-judge-tutorial.test.mjs` | 0，取消 1 | 子进程检查已有 30 秒窗口，初轮 Node 内部 20 秒强制取消；维护集成改明确 90 秒用例/180 秒文件预算，完整实跑 30.4 秒通过。 |
| `unit/skills-revisions.test.mjs` | 1 | 历史 fixture 缺 `achievementReports: []`；补标准字段，保留旧 spider 通知抑制与历史不变验证。20/20 复测通过。 |
| `unit/viper-immune-record.test.mjs` | 2 | 一个同类旧狮子指向案例；另一个将计划免疫窗口误当已生效窗口。按实际完赛回合筛选窗口，仍要求毒液真实 −2、无免疫。14/14 复测通过。 |

## 合同核查证据

- 首局池：`tests/unit/first-round-draw.test.mjs` 同时锁定新旧草稿流程均排除狮子/猴子，后续局仍可选择。技能历史夹具不改变这些正式规则。
- 狮子：`tests/unit/accepted-topics-skills.test.mjs` 中 `lion records only its activation round and resolves the next round last elimination`；`dist/js/roles.js` 明确“无需指定目标或登记存活名单”。熊仍不能成为实际执行对象，新增断言没有删除这项保护。
- 免疫窗口：`tests/unit/bear-target-selection.test.mjs` 的 `God bear target eligibility...` 在实际生效前即预期 `{ fromRound: 9 }`；`lib/visibility.mjs` 将窗口投影给 UI；技能消费者按作用回合与 `fromRound` 比较。窗口 API 保留未来计划不等于提前获得免疫，毒液用例仍验证结束于第 8 回合时 −2 分。
- 修订元数据：`dist/js/animal-history.js` 的显式 `topic-9a773477-...` 与 `topic-5176a380-...`、fallback 的 `event.revisionId ||=` 和导出器“Preserve IDs when re-exported”合同。显式狮子署名是“议事厅采纳记录”（不是臆测的人名），锦鲤是“被炸的鱼#5688”；来源没有 author 时不能先删持久事实，再要求生成器凭空恢复。
- 有效发布版本：共享 `Directory.Build.props` 默认 0.1.2，两个可执行项目显式覆盖为 0.1.4；测试按 MSBuild 有效值比较，不强制默认值等于覆盖值。

## 后续复测中新发现

| 问题 | 实际证据与处理 |
| --- | --- |
| `integration/presence.test.mjs` 完整文件期限 | 07:21 运行 39 个用例全通过，累计 45.138 秒，触发 45 秒文件期限；独立 31.162 秒通过，首轮也曾 41.977 秒通过。确认是实际等待总量与并发开销，不是句柄泄漏；明确文件预算 90 秒，未启用强制退出。 |
| `signing-key-location.test.mjs` 首次加入的两项失败 | 07:21 日志包含公钥对象重复转换错误和 Windows ACL 验证失败；由签名专项所有者修复，07:25 完整运行 5/5。分诊收尾 Agent 未修改该文件/实现。 |
| `integration/account-auth.test.mjs` 教程狩猎随机错误 | 07:29 冒烟第 5 项 `complete player and referee tutorials...` 在 player playing 报“狩猎只能登记自己击杀狩猎目标，或被狩猎目标击杀”。现已用四模式确定性回归定位并修复共享演示驱动，详细依据见下节；保留原失败。 |
| 内测 `unit/demo.test.mjs` 随机演示夹具 | 关联 TAP 第 151 项 `random demonstrations complete across different copy, reflection and God combinations` 在 playing 等待相关选手确认收到、排名 0/8。正式引擎没有采集投影时兔子窗口关闭；测试改用现有 `DemoTournamentEngine` 的隔离教学时钟，并以 `tutorialExamples: false` 保留随机动物组合。未修改正式回执规则。 |

## 演示狩猎确定性回归与修复

- [x] 先在两站旧驱动复现，再修改产品代码；原失败日志保留。
- [x] 对比两站 `lib/demo.mjs`，只移植 `reportPlan` 同一目标选择块，保留内测独有兔子时钟与上帝兜底排名逻辑。
- [x] 新增 `tests/unit/demo-combat-targets.test.mjs`：固定零随机流，先声明包含未来宿主的三个狼目标，再在第 8 回合绑定该宿主。auto/test/player/judge 四模式通过真实 `applyPlan` 和正式击杀校验，不复制校验条件。
- [x] 同时验证原始声明、技能主体不变；本体狼和复制狼仍由选手申报并等待裁判确认，不凭空生成正式击杀事件。
- [x] 两站演示、教程关联验证和最终冒烟通过；本轮没有 UI 修改，四视角均使用共享驱动。

已批准的延迟上帝声明可以包含后来绑定的宿主，`payload.targetIds` 和规范 `request.targetIds` 都保留该声明事实。旧驱动若选宿主作受害者，会从所有其他选手任挑击杀者；当该击杀者不在狼的目标内时，正式狩猎校验正确拒绝，随机宿主与目标顺序令教程间歇失败。修复仅让模拟驱动从规范 `request.targetIds` 中排除技能主体后选择受害者；无可用目标时不造非法事件。正式规则、`tournament.mjs` 校验和用户 UI 均未改变。

关联命令（两站同名文件）：`node --test --test-concurrency=1 --test-timeout=90000 --test-reporter=tap tests/unit/demo-combat-targets.test.mjs tests/unit/demo.test.mjs tests/integration/demo-views.test.mjs tests/integration/demo-rooms.test.mjs tests/integration/demo-observer.test.mjs tests/integration/demo-refresh-tutorial.test.mjs tests/integration/account-auth.test.mjs tests/integration/tutorial-version-certification.test.mjs tests/integration/tutorial-refresh-reward.test.mjs`。内测夹具修正后复测受影响的前两份文件；最终两站均执行 `npm run test:smoke`。

## 环境跳过（未验证）

本轮存在 9 个主动条件跳过：不计通过用例，不声称相关外部系统已经验收。全部跳过的文件由 runner 显示 `SKIPPED`；部分跳过单列数量。

| 条件 | 文件 / 跳过数 |
| --- | --- |
| 未设置 `ZOO_MENG_TEST_PROJECT`，缺独立酒馆项目 | `integration/meng-site.test.mjs`：1 |
| 未设置 `PLATFORM_TEST_DATABASE_URL`，缺隔离 PostgreSQL 测试连接 | `live-test-simulation.test.mjs`：1；`platform/compact-events.test.mjs`：1；`platform/device-presence.test.mjs`：1；`platform/native-sessions.test.mjs`：3；`platform/observation-batch.test.mjs`：1；`platform/platform.test.mjs`：1 |

Windows 启动器与 .NET 更新测试在本机真实执行，没有以环境条件跳过。不得为消除跳过而指向生产数据库。
