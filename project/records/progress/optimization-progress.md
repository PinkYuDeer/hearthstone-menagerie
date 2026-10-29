# 整体优化执行与验收进度

> 唯一进度入口。按桌面原计划逐项拆分；只有实现并验证通过才勾选。隔离测试、正式启用、跨日及真实游戏验收分别记录。更新：2026-10-29，America/Los_Angeles。

## 当前接续点

- **2026-10-29 酒馆战棋皮肤图片来源调查（本轮）**：用户请求调查网站展示来源；[调查记录](../research/battlegrounds-hero-skin-image-sources-20261029.md)，原始证据 `../zoo-work/evidence/bg-hero-skin-sources-20261029/`。
  - [x] HearthstoneJSON 中文完整卡表实测：603英雄皮肤、51酒保外观；核对父关联与截图牛头人5款皮肤，未宣称当前客户端或全库图片已全量验收。
  - [x] 核对原画、完整卡面与拱形头像区别；HS BG Cards皮肤接口及默认+5款图片HEAD均200，三类样图GET及目视核对完成。两处Wiki直读403，未绕过；官方文档未承诺完整战棋皮肤枚举。
  - [x] 给出目录/原画主源、现成头像备选、自托管与版权条件；只调查记录，不改页面、服务或数据库，不批量抓图。
  - [x] 文档改动后标准smoke：32/32文件、424/424、零跳过，14.407秒；diff检查通过，未运行全量。只审核本轮两份记录，提交推送结果见Git。

- **2026-10-28 内测头像与动物名牌比例统一（追加）**：证据沿用`../zoo-work/logs/optimization/pregame-default-portrait-20261028/`。
  - [x] 名牌宽高、文字/描边、内边距与底部偏移随头像同比缩放；手机68px头像对应约62.1px名牌，消除左右超出。
  - [x] 320/390/480/600/768/1280px、明暗、默认/正式头像、四视角共96组隔离浏览器检查通过，手机截图已看；相关80/80、最终smoke32/32文件423/423、零跳过，19.066秒。内测CSS原地生效；仅审核本轮CSS和文档提交push。

- **2026-10-28 赛前抽签刷新上限五次（本轮）**：证据根`../zoo-work/logs/optimization/draw-refresh-limit-20261028/`。
  - [x] 主站与内测每人刷新上限由2次改5次，同步剩余次数、确认弹窗和四种模拟视角的教程说明；保留独立模拟钱包与单次教学练习。
  - [x] 两站定向各197/197、零跳过，覆盖前5次成功、第6次无变更拒绝、单次1币、自动就绪、动画等待及HTTP保存/重启/重试；主站发布smoke424/424，内测重启后smoke423/423，均32/32文件、零跳过。两站eslint/diff通过，未运行全量。
  - [x] 4174鉴权源文件逐字匹配；主站原管理员进程停止被Windows拒绝，用户确认手动重启后PID43516，内存演示实测剩余5次。源码`6bcf83f`经publish.mjs发布1030文件，公网25项通过（摘要/压缩/immutable/旧资源及页面）；内测源码`d6f2f81`原地重启PID40620，本机及公网303/ingest200，数据沿用且备份校验通过。独立只读审核无具体缺陷；审核提交push结果见Git，失败及纠正见[验收记录](../testing/draw-refresh-limit-20261028.md)。

- **2026-10-28 内测赛前成员默认头像（本轮）**：证据根`../zoo-work/logs/optimization/pregame-default-portrait-20261028/`。
  - [x] 找到图2精确匹配的170×194透明原图（hearthstone.wiki.gg的Battlegrounds_hero_temp.png），原字节缓存；赛前默认头像保留动物名牌，空榜位列不占位，真实英雄展示沿用。
  - [x] 1280/600/390px、明暗、四视角、有无动物共48组隔离浏览器检查通过，含英雄切换及等待入局操作列；80/80相关回归、最终smoke32/32文件423/423、零跳过，eslint/source guard通过。内测dist原地更新、公网303/200正常；匿名资源401，鉴权后摘要未验。详见内测同名验收记录；仅审核本轮文件提交push。

- **2026-10-28 赞助伙伴支持方向扩充（本轮）**：证据根`../zoo-work/logs/optimization/sponsorship-kinds-20261028/`。
  - [x] 首项“日常内战触发条件发放奖金”、第二项“组织赛事发放奖金”，扩充赛事奖品/实物、社区福利/抽奖、网站/服务器运营、直播/内容制作四项，保留其他；表单/回执/管理详情/通知一致。
  - [x] 升级旧类型约束，后端35/35、UI36/36，零跳过；覆盖旧申请/请求/沟通/认领/通知、序列高水位、失败回滚、快照恢复、新分类HTTP编辑和重启。生产只读dry-run及fresh VACUUM副本apply，58张表（含sqlite_sequence）行哈希完全一致，rowid/索引/触发器保留，quick_check=ok、外键0异常；快照及恢复副本均与原一致。
  - [x] 4176实际表单及4174真实CSS隔离DOM共8项通过：1280/390px、明暗下七项可选、必填、无横溢；窄屏截图已看。隔离4176已沿用原数据恢复到PID64040；正式备份SQLite/附件校验通过，启用和发布待下项验收。
  - [x] 源码提交`6c851e8`，正式SQLite/附件完整备份`20261028T082616555Z-ebea272a-015f-4bb8-9ea0-9893816b2082`；Windows核对精确进程后定点重启，PID25072→77688，本机603ms恢复，4173/4174及公网200。启动前快照完成，新CHECK已生效；57/58张表原行哈希一致，仅页面足迹因访问更新，原键/首访保留、末访不倒退。4176 PID64040原数据同样保留，仅活动/足迹更新；quick_check=ok、外键0异常。
  - [x] `publish.mjs --id sponsorship-kinds-20261028`标准smoke并发2：32/32文件、424/424、零跳过、20.768秒；1030文件正式发布，previous=management-placeholder-20261028。公网27项通过，七选项/新CHECK、回执API、资源摘要/压缩/缓存及旧哈希兼容、管理申请原文和263px高度保持；探测会话已注销。lint/source guard/diff通过，未运行全量或提交正式申请；浏览器关闭、保留4176，审核提交push及最终状态见final-checks.json。

- **2026-10-28 管理申请分行示例与输入框高度（追加）**：证据根`../zoo-work/logs/optimization/management-placeholder-20261028/`。
  - [x] 按用户提供的HTML逐字更新六项分行提示（引导加六项，共7行），保留rows=5/maxlength=1500/必填，高度263px。
  - [x] 4176实际表单及4174内联真实CSS/隔离DOM共8项通过：1280/390px、明暗下placeholder逐字相等、7行、高263px、空值/必填/1500上限保留、弹窗及文档无横溢；窄屏截图已看，未提交申请。首次外置验收脚本换行转义报错修正后重测，失败不计通过。
  - [x] 提交`1895d44`后经`publish.mjs --id management-placeholder-20261028`正式发布，标准smoke并发2：32/32文件、424/424、零跳过、22.162秒；1030文件构建，current为该版本、previous=profile-bottom-20261028。公网12项通过，包括占位文案逐字/分行、263px内联高度、页面资源与服务，探测会话已注销；浏览器已关闭，4176预览保留。未重启后端或提交申请，未新增测试/运行全量；审核本轮2文件提交并push，最终见final-checks.json。外置公网页面验证脚本准备首次PowerShell引号解析失败未执行，改用补丁写入后通过。

- **2026-10-28 账户主页底部多余滚动修复（本轮）**：用户截图显示版权页脚下仍有大片云层可继续滚动；证据根`../zoo-work/logs/optimization/profile-bottom-20261028/`。
  - [x] 追加：小酒馆管理申请的示例占位文案逐字替换为用户提供的四组职责及特殊技能完整说明（203字符）；390px实际打开申请框核对完整属性及可滚动提示，未提交申请。
  - [x] 4176实际复现：隐藏刷新币说明浮层仍计入scrollable overflow，页面1509px、body1333.875px，页脚下多175px。单独隐藏背景无变化，仅移除隐藏浮层恢复1334px。account.css默认display:none，悬浮/焦点/点击展开时display:block；沿用原点击、Escape、移出与失焦行为。
  - [x] 4176实际浏览器20项通过：1280/390px、明暗、账户/统计/皮肤的长短页底部与继续下滑稳定，浮层hover/键盘/点击/Escape均正常。4174独立DOM内联当前真实CSS、页面/背景图并复用隔离账号展示，4项明暗/宽窄布局通过；截图已看，footer底与视口差<1px、无横溢。99/99既有profile-ui用例通过、零跳过；未新增测试或运行全量，发布smoke另记。
  - [x] 功能提交`3f4fe9f`后，`publish.mjs --id profile-bottom-20261028`标准smoke并发2全绿：32/32文件、424/424、零跳过；1030文件构建成功，current=profile-bottom-20261028、previous=workshop-skins-tutorial-20261027。公网11项通过：完整203字符示例、profile新CSS哈希/内容摘要、默认隐藏修复、Brotli/immutable及旧CSS兼容；探测会话已注销。4173/4174 PID25072持续运行、4176保留，无后端重启或生产试写；仅审核本轮4文件并提交push，最终见final-checks.json。

- **2026-10-27 工坊、皮肤资产与教程正式上线（本轮）**：用户明确“上线正式服务”并追加包括教程修复；候选源码`393bd3f`，证据根`../zoo-work/logs/optimization/workshop-release-20261027/`。
  - [x] 核对源码干净、教程`1c90086`已包含，正式原PID61916、4173/4174及公网正常；保留4176隔离预览。
  - [x] 主站维护备份范围明确为SQLite及附件，`D:/zoo-backups/main-site-maintenance/snapshots/20261028T064813345Z-0dd7f45f-2b8b-4d88-b0c6-9d16ce452a3d`完整校验通过（5文件、3附件、8248753字节）。定点Windows停止原PID61916后按原命令启动PID25072，约600ms本机恢复，4173/4174及公网200；不宣称优雅退出。4176 PID16460保留。
  - [x] 正常启动先自动一致性快照再迁移；49张原业务表中47张启动后行内容一致，另外仅补1条申请自身别名及正常页面足迹更新。原别名/足迹键与首次时间保留、末次时间不倒退；88账户、29个已结束房间与原成绩保留。6份星空资产（4既有赠送、2赞助）及4原装备成功；8张新表、20MiB CHECK、quick_check=ok、外键0异常，见data-after.json/preservation.json。
  - [x] `publish.mjs --id workshop-skins-tutorial-20261027`标准smoke并发2：32/32文件、424/424、零跳过、20.884秒；1030文件/43686295字节构建发布成功，current为该版本、previous=bacon-skin-20261027。包含教程`1c90086`及全部皮肤、资产发放、工坊/ZIP与议题卡修改；未运行全量。
  - [x] 公网最终62项全部通过：既有开发者管理登录、皮肤资产/4原装备、发放记录、3工坊分类、受保护HTML与静态资源；教程选禁文案/兔子确认指引及loader哈希链接、Brotli/Vary/ETag304/immutable、4174 no-store、旧main哈希兼容。未创建正式测试议题、兑换码或调整资产；最终探测会话已注销，首轮地址/请求头及第二轮资源名错误如实留在test-triage，不计通过。
  - [x] 前述三项正式启用已更新，独立只读复核现有发布/迁移/公网证据无阻断事项；运维手册同步现行快速重启约定。本轮仅审核3份记录/文档，提交并push；提交与最终服务、工作区检查见Git及外置final-checks.json。

- **2026-10-27 创意工坊指定四色（追加）**：接续`ab82a04`，证据复用`../zoo-work/logs/optimization/workshop-layout-20261027/`。
  - [x] 彩色前缀、边框与淡底按用户指定顺序应用#64C6B5→#8195D5→#B789D1→#D99BAD；子类分别取紫/青/粉。按追加反馈提亮文字（浅色62%原色混入深字色，暗色85%原色混入亮字色）、边框32%→45%，淡底仍6%。统一尺寸保留。
  - [x] 网站ZIP区域移至创意描述下方，缩小为“附件（可选）”；上限20MiB（页面20MB），工坊JSON上限28MiB，普通请求64KiB与PNG原上限保留。新增既有8MiB CHECK升级，保留BLOB/rowid/索引/触发器及子表外键，失败回滚有专项测试。
  - [x] 177/177相关测试、零跳过，覆盖完整20MiB及超限1字节、9MiB真实HTTP、旧表升级与回滚。最终smoke并发2，32/32文件、424/424、零跳过、21.189秒；全仓eslint、source guard（12源码/0问题）、diff通过，未运行全量。发布dry-run构建1030文件通过，仅检查未激活。
  - [x] 4176实际页面及4174源CSS/JS隔离夹具明暗/390px截图已看。附件位于描述后，弹窗client/scroll均322、文档375；标签统一尺寸保留。真实浏览器上传完整20971520字节ZIP，下载200且SHA256一致；隔离新增“云光主题附件”，合计11条。预览重启升级前10议题/1旧ZIP的rowid、元数据与内容哈希一致，quick_check=ok、外键0异常。
  - [x] 生产只读dry-run与一致性副本累计迁移/快照验证通过：50张原表行内容完全一致，quick_check=ok、外键0异常。保留4176 PID16460，正式4173/4174仍PID61916且current未激活；证据zip-20-copy-migration.json、preview-20-after.json、attachment20-real-download.json，提交与最终探测见final-checks-20.json。

- **2026-10-27 创意工坊标签色系收敛（追加）**：接续`111ce01`，证据复用`../zoo-work/logs/optimization/workshop-layout-20261027/`。
  - [x] 按最新反馈降低霓虹感：改用低饱和黄铜、鼠尾草、雾蓝和灰紫；底色混合9%→6%、边框45%→32%，分类文字同步灰紫、灰青、灰玫瑰，保留彩色前缀及统一尺寸。
  - [x] 4176实际页面及4174实际CSS/JS隔离夹具明暗截图已看。390px文档375、卡片宽/滚动宽均331；分类/状态高度仍25.25px、内间距2px/3px。开始时4176连接被拒，核对端口空闲后沿用原隔离数据恢复至PID59892，10条议题保留，失败导航不计通过；正式4173/4174仍PID61916。
  - [x] 最终标准smoke并发2，32/32文件、424/424、零跳过、21.415秒（工作区包含另一会话正在进行的教程测试）；全仓eslint、source guard（10源码/0问题）、diff通过，未新增测试或运行全量。发布dry-run仅检查，不激活；仅审核提交本轮CSS/产品事实及本条进度，保护另一会话的教程改动。

- **2026-10-27 教程选禁输入与兔子视角修复（本轮）**：证据根 `../zoo-work/logs/optimization/tutorial-input-camera-20261027/`。
  - [x] 桌面左键选择、右键禁用；手机点卡片空白区域选择，点“禁用”按钮禁用。移除普通点击的设备猜测；共享正式控件、教程文案与回归同步，保留禁用/撤回按钮、键盘与触屏长按防误操作。
  - [x] 兔子第二次发动后引导至下方技能确认区域，所有人确认后引导至上方进度条；保留3.5秒阅读时间，轮询与暂停恢复不重复拉动视角。只用既有后端第二次发动标记，auto/test观察视角不驱动镜头，裁判教程继续共用正式控件。
  - [x] 4174隔离DOM内联实际CSS/JS/共享renderer验证1280与390px：桌面真实左右键、窄屏选择/禁用按钮分别落正确状态；两段镜头与重复轮询通过，明暗窄屏截图已看，文档宽390无横溢。不调用生产API或写库；无实体手机验收。首次窄屏点击无状态变化，显式滚动至控件后复验通过，原截图不计通过。
  - [x] 最终定向192/192、demo-views集成64/64、零跳过；标准smoke并发2，32/32文件、424/424、零跳过、22.651秒。全仓eslint、source guard（9源码/0问题）与diff通过；独立只读复核无P1/P2，已采纳自动确认文案建议，未运行全量。
  - [x] 紧接smoke的发布dry-run构建1030文件通过，仅检查未激活。最终本机/公网首页303、认证状态200，4174认证页200；正式4173/4174仍PID61916、current仍bacon-skin-20261027。测试浏览器已关闭、重复生成脚本产物已清理；正式发布受前述皮肤/工坊后端待启用约束，本轮不切全量页面指针。
  - [x] 本轮13个文件已审核并保存为独立修复提交；提交与推送结果见Git历史。

- **2026-10-27 创意工坊彩色标签与正反面宽度（追加）**：接续`96a8956`，证据复用`../zoo-work/logs/optimization/workshop-layout-20261027/`。
  - [x] 按最新澄清，“创意工坊·”前缀、边框和低亮度底色使用彩色渐变；网站紫、皮肤青、其他粉文字保留。分类/状态标签统一11px字体、25.25px实测高度、2px/3px卡片内间距与5px圆角，明暗主题截图已看。
  - [x] 标签缩短为“创意工坊·皮肤”“创意工坊·网站”，分类控件保留完整称呼。
  - [x] 网站主题支持可选一个ZIP（8MiB），上传/编辑保留、替换、移除与鉴权下载；按当前议题校验附件归属并与议题同事务。ZIP有界校验目录、路径、CRC及展开内容，原样附件下载。真实浏览器上传331字节ZIP、编辑保留及预览重启后下载哈希一致；新增“晨光主题包”隔离示例，列表合计10条。
  - [x] 复现背面滚动条占宽导致“园中音乐”标签换行差异；两面共用stable/thin gutter，缩小标题/标签间距。保留整卡滚动、右侧投票和标签贴底。390px文档375、两面卡片宽/滚动宽均331；分类/状态高度均25.25px，无横溢。
  - [x] 生产只读dry-run和VACUUM一致性副本累计迁移、自动快照内容核对通过：50张原表行内容完全一致，quick_check=ok、外键0异常、新ZIP表0行；证据zip-copy-migration.json。
  - [x] 7个相关文件174/174、零跳过；最终smoke并发2，32/32文件、423/423、零跳过、21.428秒。全仓eslint、source guard（15源码/0问题）、diff通过；紧接smoke的发布dry-run构建1030文件通过，未激活，未运行全量。独立最终复核无剩P1/P2。
  - [x] 4176完整页面及4174实际CSS/JS隔离夹具已核对明暗/390px截图和ZIP控件；4174未写生产。保留4176 PID76336，正式4173/4174 PID61916、current=bacon-skin-20261027不变，生产库未改。最终探测与提交见final-checks-zip.json。

- **2026-10-27 议题背面投票与标签微调（追加）**：接续`b22a149`，证据复用`../zoo-work/logs/optimization/workshop-layout-20261027/`。
  - [x] 背面支持/反对椭圆37→28px、间距6→4px；左侧标签贴标题区域底部，实测标签/上方区域底部均78px，保留背面全文及整卡滚动。
  - [x] 按澄清仅加粗动物描述的“正收益部分”“负收益部分”标题（700），正文保持400；正反卡片与详情一致，转义保留且正文内同词不误标。
  - [x] 正收益标题绿色、负收益标题红色；明暗主题实测颜色与截图已核对。
  - [x] 正面标题上限按最新要求从五字改为七字，悬浮提示、背面和详情保留全文；含Unicode字符及七字边界回归通过。
  - [x] 4176真实页面及4174实际CSS/JS隔离夹具验证；390px文档375、卡片宽/滚动宽均341，无横溢。150/150相关测试、零跳过；标准smoke并发2，32/32文件、423/423、零跳过、23.459秒；全仓eslint、source guard（3源码/0问题）、diff通过，未运行全量。紧接smoke的发布dry-run构建1030文件通过，仅检查未激活。保留4176 PID71256，正式站4173/4174 PID61916与生产库未改。
  - [x] 收尾本机/公网首页303、认证状态200，4174/4176认证页200；证据`final-checks-compact.json`。本轮两个自动验收浏览器已关闭，保留用户4176预览。

- **2026-10-27 工坊预览入口与议题卡片排版（追加）**：接续`3eacf24`，证据根`../zoo-work/logs/optimization/workshop-layout-20261027/`。
  - [x] 发起皮肤特效议题的按钮移到四张图片下方，统一命名“预览”；同步列表、详情及弹窗称呼。
  - [x] 按用户最新补充，正面保留五字标题与完整悬浮提示、背面完整标题；上方左右分区，左上标题/左下标签，右上支持/右下反对（反对只在背面）。真实浏览器验证同列上下排列及原反对理由弹窗，取消未提交票。
  - [x] 预览固定右下角且不单独增加卡片高度，发起者首字与日期首字对齐；不同正文高度的同行卡片保持完整外框。最终390px对照同内容有无预览均263.328px，作者/日期首字一致；文档宽375，无卡片横溢。
  - [x] 预览按钮随正反面翻页；两面及详情/草稿入口一致。进入已发布皮肤预览计入原浏览数，实际HTTP正面1→2、背面再次仍2，沿用一小时/账号去重；草稿与未打开预览不计入，迟到响应有专项断言。
  - [x] 4176隔离API新增7条，合计9条覆盖动物新增/调整、成就、机制、网站新增/调整及工坊三分类。背面整卡滚动，标题/正文/作者/按钮共同移动，滚动条贴右侧；长内容完整展开。
  - [x] 卡片滚动到顶部/底部后继续滚动页面，原生滚轮实测到底页面513→613、到顶613→513。
  - [x] 169/169相关测试、零跳过；标准smoke并发2，32/32文件、423/423、零跳过、21.059秒。全仓eslint、source guard（8源码/0问题）、diff通过；独立布局及计数复核无剩P1/P2，未运行全量。紧接smoke的发布dry-run构建1030文件通过，仅检查未激活。
  - [x] 桌面/390px明暗截图已看；4174独立DOM复用实际CSS/JS/图像验证卡片和上传预览，未写生产数据。正式4173/4174仍PID61916、current仍bacon-skin-20261027，4176 PID71256继续供用户预览。
  - [x] 根Agent审核12个文件后提交并push `217ed62`。本机/公网首页303、认证状态200，4174/4176认证页200；最终证据`final-checks.json`。本轮测试浏览器已关闭，4176保留，正式服务与生产库未改。

- **2026-10-27 目录、项目事实与分支整理（本轮）**：用户要求 project/docs 分类维护实时事实/沟通约定/思路、project/data 珍贵数据、每轮落结论并清理；[本轮 checklist](project-organization-20261027.md)。主站79项、内测148项资料分类完成；累计按清单回收152.17GiB，删除8对冗余本地/远端分支。构建固定latest并复用，运行旧采集器包待正常退出清理，详见[构建登记](../../docs/governance/builds.md)。两站最终smoke各423/423、零跳过，公开数据/参考图及原历史check标记保留；整理已提交并push主站e21ab70、内测78d7544；两处本轮临时worktree及任务分支已清理，逐项状态见本轮清单。保护实时采集与其他会话现场；证据根 zoo-work/logs/maintenance/project-organization-20261027/。

- **2026-10-27 工坊其他分类与实景浏览（追加）**：接续`171ec0c`，证据根`../zoo-work/logs/optimization/workshop-browse-20261027/`。
  - [x] 新增“其他”分类，创建/编辑/筛选/详情及持久化兼容既有工坊数据；旧分类CHECK升级保留图片BLOB、rowid、索引/触发器及外键，事务失败回滚有专项测试。
  - [x] 皮肤特效草稿/列表/详情新增“浏览”，四图铺到入座、积分榜长短条、冠军；0图/缺图及载入失败回退原样，限定同源帧消息与受控图片URL/PNG。关闭清空草稿图片并卸载帧，所有模拟控件禁用。
  - [x] 四上传示例复用正式seatsMarkup/leaderboardMarkup/finishedMarkup及CSS、真实星空与nebula等图像素材；独立模拟状态/动作，无真实赛事连接或账户资产请求。正式局中源/教程/演示未改，继续共用原渲染器。
  - [x] 生产只读dry-run及VACUUM一致性副本累计迁移通过，50张原表行内容完全一致、quick_check=ok、外键0异常，自动快照路径与摘要保存在copy-migration.json。4176隔离库快照后升级既有分类CHECK，预览重启为PID29900；正式4173/4174 PID61916未动。
  - [x] 39相关文件417/417、零跳过；标准`npm run test:smoke`并发2，32/32文件、423/423、零跳过、25.569秒。全仓eslint、source guard（18源码/0问题）、diff通过。紧接smoke执行`publish.mjs --id workshop-browse-ready-20261027 --dry-run --skip-smoke`1030文件构建通过（仅检查，未激活）；独立复核131/131、17项依赖闭包及共享哈希runtime通过，无剩P1/P2。未运行全量。
  - [x] 4176真实HTTP创建4PNG投稿，草稿/已发布浏览4区各1背景、cover/no-repeat、无可用模拟控件；其他创建/刷新/筛选通过。明暗及390px截图已看，无整页溢出。4174独立DOM内联实际HTML/CSS/共享renderer/真实图像，4帧各1真实星空区域，文档375≤390、弹窗宽/滚动宽均322，最终截图已看；首次外链鉴权失败夹具不计通过。架构/运维/失败分诊已同步。
  - [x] 22个已审文件提交并push `acf407d`；最终本机/公网首页303、认证状态200，4174/4176认证页200；正式current仍bacon-skin-20261027，未写生产库或重启主站。
  - [x] 接续收尾时原4176进程及临时库已不存在；以独立`zoo-work/runtime/workshop-preview-20261027/`恢复测试账号和两条示例，PID71256，仅监听127.0.0.1。真实HTTP验证其他分类、四图读取及浏览HTML/JS均通过；证据`preview-restored.json`、更新后的`final-checks.json`。正式4173/4174仍PID61916；保留4176供用户预览。

- **2026-10-27 皮肤设置文案与简化（追加）**：接续`b2b8f9b`，证据根`../zoo-work/logs/optimization/skin-copy-20261027/`。
  - [x] 顶部仅12px小字保留我的皮肤数量，移除当前展示与累计切换大块统计。
  - [x] 创意投稿补充动态特效须设解锁条件、满足后解锁；保留静态PNG采纳后全园使用说明。
  - [x] 星空之神宣言“愿每一颗星，都为你的故事闪耀。”，默认皮肤“欢迎入园，故事从你开始。”；保留锁态、悬浮/键盘及赞助身份解锁引导。
  - [x] `node --test tests/ui/account-skins.test.mjs tests/ui/profile-ui.test.mjs`106/106、零跳过；标准`npm run test:smoke`并发2，32/32文件、423/423、零跳过、26.502秒。定向eslint、source guard（3源码/0问题）及diff通过，未运行全量。
  - [x] 4176完整预览与4174复用实际CSS/JS的隔离DOM通过；桌面暗色/390px亮色及4174窄屏截图已看，文档宽375≤390，无整页溢出；summaryFont=12，新文案/旧统计移除校验通过。4176继续保留PID57624，主站4173/4174仍PID61916，正式指针不变。
  - [x] 4个已审文件提交并push `a29ee7d`；4176登录页、本机/公网认证状态均200，工作区干净。正式启用仍沿用前述待确认事项，本轮仅更新预览。

- **2026-10-27 开发者资产发放（追加）**：证据根 `../zoo-work/logs/optimization/asset-distribution-20261027/`；接续`836d89c`，此前皮肤设置与工坊仍待正式启用。
  - [x] 开发者个人页新增资产发放，含刷新币/皮肤两个子页；迁入原刷新币功能并保留旧入口兼容、权限与惰性读取。
  - [x] 创建皮肤兑换码并复制分享；皮肤/理由/截止时间确认，实际开发者鉴权、同请求幂等、永久解锁且不改变当前选择。
  - [x] 发放记录以可筛选、搜索、排序及分页的表格展示，隔离发放人及换号/离页/迟到响应。
  - [x] 统一兑换奖励识别ZSK皮肤码，多码拒绝、重复兑换回执、已拥有/到期/错误账号边界验证；刷新币关闭时仍可发放和兑换皮肤。
  - [x] 扩展既有自动快照/dry-run皮肤迁移工具，生产只读计划、一致性隔离副本迁移及工坊累计迁移通过；50张原表行内容完全一致，quick_check=ok、外键0异常，新码/领取均0；既有皮肤来源CHECK升级保留rowid/索引/触发器/外键有专项测试。copy-migration.json留证。
  - [x] 4176实际浏览器创建ZSK码、普通账号领取后解锁且仍默认、记录领取1人和筛选/排序、旧入口直接发放3账户通过；关闭刷新币时皮肤可用。明暗/390px截图已看，文档宽375≤390、表格在293px容器内横向滚动900px，无整页溢出。4174独立DOM复用实际CSS/JS（模拟数据，不提交生产）截图已看；独立复核173/173、无剩P1/P2。隔离浏览器/4176已关闭，主站PID61916未动。
  - [x] 定向25文件362/362、零跳过；标准`npm run test:smoke`最终并发2，32/32文件、423/423、零跳过、27.117秒。构建`publish.mjs --id asset-distribution-ready-20261027 --dry-run --skip-smoke`1009文件通过（紧接已通过smoke，仅构建检查，未激活）；lint/source/diff通过。初次夹具/冒烟失败独立记录于test-triage，未运行全量。
  - [x] 24个已审文件提交并push `b003e63`；本机/公网首页303、认证状态200，4174认证页200，主站4173/4174仍PID61916。最终证据final-checks.json；正式current仍bacon-skin-20261027，未写生产库、未重启。
  - [x] 应用户要求保留完整功能预览：4176仅本机、系统Node26、隔离数据沿用浏览器夹具；PID57624，首页303、登录页/认证状态200。测试开发者资产浏览#1900可进入资产发放；正式4173/4174未停启。启动日志user-preview.stdout.log/stderr.log，预览供用户验收暂保留。
  - [x] 正式启用：用户本轮明确上线后，维护备份、后端重启及全量页面发布完成；current=workshop-skins-tutorial-20261027，公网资产发放记录与皮肤接口200，详见顶部上线记录。

- **2026-10-27 皮肤说明与创意工坊（追加）**：证据根 `../zoo-work/logs/optimization/creative-workshop-20261027/`；接续已提交`5998f1a`，正式启用仍待本轮人工重启确认。
  - [x] 去掉皮肤卡解锁人数、使用人数和比例整行及其统计脚注，保留本人资产与选择；后台账本保留。
  - [x] 创意投稿说明被采纳的静态PNG皮肤全园可用；星空之神用浪漫文案介绍首款动态特效与开普勒第三定律节律。
  - [x] 议事厅新增创意工坊，包含网站主题、皮肤特效；分类筛选、卡片/详情、编辑及个人页投稿入口保持一致。
  - [x] 皮肤特效必填描述，支持可选0–4张同系列静态PNG：入座背景、积分榜长条、积分榜短条、结算第一名大图；提供构图示例、本地预览/替换/移除、后端校验与持久存储。
  - [x] 生产库只读dry-run及VACUUM一致性隔离副本apply通过；自动快照、88议题及所有原表行内容保持一致，quick_check=ok、外键0异常。维护CLI不执行种子/采纳记录重建，运行中生产拒绝apply。首次摘要列顺序误报已逐字段排除并修正，证据copy-migration.json。
  - [x] 44相关文件548/548、零跳过（related-final.log），最终发布dry-run内smoke32/32文件、423/423、零跳过、15.831秒及997文件构建通过（release-ready-isolated.log）；lint/source/diff通过，独立复核无剩P1/P2。此前并行测试期间smoke文件超时未计通过，失败留证并记test-triage，未运行全量。
  - [x] 4176隔离真实HTTP浏览器验证4PNG上传/详情、编辑保留与移除、网站主题0图、描述必填、分类筛选；390px表单无横向溢出，明暗截图已看。4174独立DOM夹具复用实际皮肤与工坊CSS/JS（模拟资产/提交，未写生产），皮肤明暗/窄屏及四示例已检查；首次工坊夹具漏body class导致无样式已修正，不沿用失败截图。架构与运维说明同步。
  - [x] 22个已审文件提交并push `c84cd59`，不纳入其他工作区改动。独立4176已停止、浏览器夹具关闭；主站4173/4174仍为PID61916，本机/公网首页303、认证状态200、4174认证页200。最终证据final-checks.json；正式current仍bacon-skin-20261027，未改生产库、未重启。
  - [x] 正式启用：用户本轮明确上线后，经备份、后端迁移/恢复、424/424发布smoke及公网62项验收启用，详见顶部上线记录。

- **2026-10-27 皮肤资产与个人设置（本轮）**：证据根 `../zoo-work/logs/optimization/skin-settings-20261027/`。
  - [x] 独立皮肤解锁/当前选择/切换计数账本；真实解锁与装备人数统计；四位既有赠送保留解锁与当前展示，赞助伙伴解锁星空之神。解锁是永久资产，普通切换不影响归属，重复保存不增加次数。
  - [x] 本人个人主页新增皮肤设置，提供默认皮肤、星空之神、创意投稿；解锁者持久切换，未解锁灰态/悬浮与键盘提示并定位赞助伙伴身份。修复离DOM赞助卡提前消耗焦点请求，4176实际浏览器复验焦点=sponsor。
  - [x] 创意投稿打开议事厅发起议题草稿，预填网站/新增/皮肤创意，不自动发布；实际浏览器取消后刷新不重开。
  - [x] 房间座位、榜单、历史行、并列冠军依据所选皮肤展示与完整移除；四种教程/演示不请求真实资产。4176独立DOM复用真实CSS/JS与实际皮肤API，开启4区域/4姓名、关闭0装饰/0残留表面，普通人保持姓名。个人页明暗/390px截图已看、无横向溢出；4174独立DOM夹具复用当前源码（模拟资产），生产API未启用不能当整站验收。
  - [x] 生产库只读dry-run、VACUUM一致性隔离副本迁移（自动快照/完整性/FK检查）通过，既有业务表计数不变，83账户、6已解锁/4装备；四位原持有者全部保留。`copy-migration.json`保留计划与快照路径。新增维护工具与恢复步骤已入runbook。
  - [x] 最终18文件定向347/347、零跳过，lint/source/diff通过；最终发布dry-run内smoke32/32文件、423/423、零跳过、17.311秒，构建985文件通过；独立后端复核无剩P1/P2。先前build-only候选`skin-settings-20261027`未激活（在焦点修复前构建），最终候选须重新发布，current仍`bacon-skin-20261027`。初次预览bootstrap重复创建和快照物理字节等同比较的错误均已修正，不沿用失败结果宣称通过。
  - [x] 正式启用：用户本轮明确上线后，皮肤账本与设置迁移成功，4位既有赠送者保持星空展示；正式页面与接口经公网验证，详见顶部上线记录。

- **2026-10-27 设备批准后唤起伴侣并关闭授权页（本轮）**：证据根 `../zoo-work/logs/optimization/pairing-handoff-20261027/`。
  - [x] 批准成功后以公开pairingId复用`zoo-companion://authorization/`打开伴侣，登录轮询先结束也恢复窗口；URI不携带凭据、不改变账号授权。
  - [x] 仅批准人可查该设备有效session，连接即提前关页或批准后3秒尝试关页；失败不关闭、离页终止计时/轮询，浏览器拦截时保留完成提示与手动打开链接。无schema迁移。
  - [x] 最终`node --test tests/ui/pairing-handoff.test.mjs tests/ingest/pairing-status-http.test.mjs tests/ingest/website-pairing.test.mjs tests/ingest/store.test.mjs tests/ingest/gateway.test.mjs`37/37、零跳过；Desktop646/646、Launcher真实参数/回调通过；lint/source/diff通过。独立agent-browser夹具实际提前关页7ms、3秒计时观测3338ms、拦截提示截图已看；API与外部协议点击在夹具拦截，不能当作真人浏览器OS唤起验收。4177源码代理共享4175 API，浏览器认证跳转与源码检查通过。
  - [x] 本轮接续时原内测PID53676与4175/4182均已不存在；先一致性快照两库ok，按原外置runner、原认证与live-20261027数据恢复至72820，未停止运行服务，主站61916未动。首次缺备份目标目录失败发生于启动前，修正后完成；此前“允许重启并完成验证”不视为本轮停服动作。最终两库quick_check=ok，capture1、frames/events/room_events均0，未造真实配对或capture。
  - [x] 18个已审文件提交并push`9b2fc15`；先smoke423/423、零跳过、14382ms，再`node tools/release/publish.mjs --id pairing-handoff-20261027`，发布smoke423/423、零跳过、14204ms，current=pairing-handoff-20261027、previous=null。公网与本机健康200、认证200、匿名配对页303、匿名status401；用runner既有测试裁判验证公网HTML/JS/helper均200和新状态代理真实404，最终探测会话已登出。首次匿名静态探测被正确鉴权拦截，不记作页面通过，见verification-first-auth-redirect.json与最终verification.json。
  - [x] 新包`../zoo-work/builds/collector-pairing-handoff-final/Zoo.exe`沿用原profile，包构建和SHA256留证；本地签名、无Authenticode、未发布更新源。首次正常打开新版以注册当前包协议路径，再由用户实际测试浏览器允许打开Zoo；未操作用户窗口或真实账号批准。原`.claude/`未纳入，主站其他轮次成果不改动。

- **2026-10-27 闪亮培根同款皮肤（本轮）**：证据根 `../zoo-work/logs/optimization/bacon-skin-20261027/`。
  - [x] 只读唯一匹配`闪亮培根#5713`，加入四维同款紫色星轨特效名单并保留本人姓名；座位、积分榜、历史行和并列冠军共用既有装饰，四种演示/教程仍使用独立模拟姓名。
  - [x] 定向`node --test tests/ui/dimensional-arena.test.mjs tests/ui/dimensional-identity.test.mjs`9/9；`npm run test:smoke`32/32文件、423/423、零跳过、16.178秒；source guard/diff通过。4174浏览器独立DOM复用实际CSS/JS，闪亮培根四区域姓名与四人装饰通过，普通选手无特效，明暗/窄屏截图已看。浏览器Node包装两次挂起后中止，改用原生CLI完成，不把首次null origin当预览通过。
  - [x] 功能提交`37302c8`；正式`node tools/release/publish.mjs --id bacon-skin-20261027`发布，发布smoke423/423、零跳过、18.923秒；current=`bacon-skin-20261027`、previous=`disband-confirm-20261027`。正式包含完整账号，本机/公网首页303与认证状态200，证据`publish.log`、`final-checks.json`。本轮未改数据库或重启服务；仅提交本轮进度，其他轮次既有未提交进度保持原样。

- **2026-10-27 采集器启动识别与网页连接（续修）**：证据根 `../zoo-work/logs/optimization/collector-startup-connection-20261027/`。
  - [x] 核对实际运行包、原缓存与启动日志；初查 Zoo 已正常退出、内测 4175/4182 无监听且公网 502。三库只读一致性快照 quick_check 均 ok，按原外置 `tooling/live-room/run.mjs`、原认证与 live-20261027 数据恢复至 PID73960；初次恢复没有停止运行中的服务。
  - [x] 补齐网站唯一本人动物/技能私有 context → v2 status → Agent → Desktop，采用网页冻结历史映射 animalKey，目录版本不符宁空；离房、多房、换人、暂停、断网清旧身份。经鉴权设备心跳投影网页既有连接状态，20秒断线，仅边沿持久化revision/SSE；失败保留版本化边沿重试。私密字段不进入公共context/capture/room_events，v2展示不恢复旧技能命令API。
  - [x] 修复普通退出误写永久暂停；保留主动暂停选择，临时退出门禁防止stop与shutdown间的tick、迟到session/网页登录批准重新开采，显式恢复重建读取CTS。原profile经正常handshake/getTasks单次验证已取得当前本人动物，原3条待传记录字节、capture、ACK与sequence一致，未运行日志采集/上传循环。
  - [x] 最终Agent137/137、Desktop643/643、网站实际鉴权HTTP/SSE35/35；最终恢复后smoke32/32文件、423/423用例、零跳过、16990ms，lint/source/diff通过。复核补齐鹦鹉复制与首个持久化失败重试，两位交叉复审无剩P1/P2；首次archive ACK兼容和鹦鹉红测失败证据保留。
  - [x] 用户明确“允许重启并完成验证”后再次一致性快照两库ok，原runner由PID73960→53676，Windows定点停止/WAL恢复（不宣称优雅退出），主站61916未动；本机/公网健康200、首页303、认证200，重启后原缓存身份复验通过。证据`activation-final.json`、`snapshot-final.json`、`verification.json`与`smoke-after-activation.log`。
  - [x] 20个已审文件提交`496727a`并push内测主线，原`.claude/`未纳入。最终包`../zoo-work/builds/collector-startup-connection-final/Zoo.exe`沿用原profile，含最后退出竞态保护；无Authenticode、未发布更新源，构建及哈希证据保留。
  - [ ] 用户人工验收新版实际窗口与网页显示、真实游戏采集；本轮未操作用户界面。游戏已开局后中途恢复仍受旧CurrentGameBootstrap nativeRouting门禁限制，未宣称整局或中途采集通过。

- **2026-10-27 解散对局恢复与人工作废确认（本轮）**：证据根 `../zoo-work/logs/optimization/disband-recovery-20261027/`。
  - [x] 只读核对最新解散记录：`5AEZX8` / `01900022-7edf-443f-bb83-1bdf7ba4718c` 有 3 局完整已确认结算；同批空局不恢复。
  - [x] 新增带自动快照、端口保护和 `--dry-run` 的定向恢复工具；隔离副本事务、SQLite `quick_check` 与生产库 dry-run 通过，预期恢复为 `finished`、revision 258。
  - [x] 解散提示新增必选“我确认作废此次对局” checkbox；前端仅在勾选后提交，后端拒绝缺失确认；正式、测试、裁判、自动演示视角共用控件，选手视角不显示。
  - [x] 定向 84 项测试、`npm run test:smoke`（32/32 文件、423/423、0 skip）、lint、source guard 通过。冒烟证据：`../zoo-work/logs/optimization/smoke-2026-10-27T14-17-09-614Z.json`。
  - [x] 已获人工授权并停止主站 4173/4174；生产 `--apply` 自动快照目录为 `data/backups/targeted-disbanded-2026-10-27T14-27-15-724Z-d66d70e7/`。恢复后 `quick_check=ok`、房间 28→29、`5AEZX8`/`01900022-7edf-443f-bb83-1bdf7ba4718c` 在 rooms 与历史均为 `finished`、3 局/3 局确认、revision 258（重启启动修复后内存 revision 261）；4173/4174 已恢复监听。恢复后冒烟 32/32 文件、423/423、0 skip，公网首页 303、认证页 200；正式静态版本 `disband-confirm-20261027` 已发布，发布前冒烟 32/32、423/423、0 skip。证据：`../zoo-work/logs/optimization/smoke-2026-10-27T14-42-18-079Z.json` 与 `release/pointer.json`。

- **2026-10-27 采集器退出与积压后重新登录（续修）**：证据根`../zoo-work/logs/optimization/collector-exit-relogin-20261027/`。
  - [x] 修复点叉/托盘退出依赖网络清空队列而长期不退的问题；确认停止读取、落盘与进程/锁释放，退出IPC不被网页登录阻塞，前后台恢复不可重新拉起后台，兼容旧Agent退出响应。退出29/29、完整Desktop640/640，Avalonia生命周期通过。
  - [x] 修复已有v2设备含待传记录时网页登录被登录前保护拦截；原设备向服务端复验owner与新网页账号及既有归属一致后恢复，不重绑capture或重置队列/ACK/encoder/来源。错账号/撤销、取消/退出中的迟到批准不写入；旧native包装路由后续tick保留parser/源并落盘后转v2。最终Agent135/135与登录定向通过。
  - [x] 原本地缓存只读一致性快照，3条待传game_event现场形态回归；真实缓存副本运行最终包、真实Agent IPC向公网创建网页登录入口后取消成功，未批准/未上传。新版`../zoo-work/builds/collector-exit-relogin-final/Zoo.exe`沿用原目录；独立本机签名、无Authenticode、未发布更新源。smoke423/423、零跳过，lint/source通过。首次旧断言及夹具/文件替换失败保留，最终完整复跑已通过。
  - [x] 独立复核并修复旧Agent退出响应兼容、跨identity等待后的退出网络入口及测试tuple断言问题；更新架构/运行说明，21个已审文件提交`9613476`并推送内测主线。最终135/135、640/640、29/29及smoke423/423证据均保留。原有`.claude/`未纳入；真实账号浏览器批准另验，不沿用接口探测宣称真人登录通过。
  - [ ] 用户人工验收：computer-use已确认副本窗口正常显示；点叉操作被用户Escape中断，用户说“我来测试”后已停止全部界面操作。点叉/托盘实点、真实账号批准由用户测试，不声明已通过。本轮未停启线上服务。

- **2026-10-27 采集器网页登录修复（本轮）**：证据根 `../zoo-work/logs/optimization/collector-web-login-20261027/`。
  - [x] 定位截图401：Desktop默认网页登录仍调用已退役的 `/collector/v1/authorizations`，落入网站账号拦截；v2配对现有底层未接入登录界面。
  - [x] 接入 ingest-v2 网页配对、账户状态、隐私同意、记住登录与冷启动恢复；取消/过期不写入凭据，保留旧队列归属。旧授权创建/领取已移除，Oracle/退役401/404转同一v2入口；session短期过期重验owner，账户错配硬暂停；更新页使用网站下载避免旧票据阻塞。
  - [x] 最终Agent定向（含Oracle/旧队列保护）通过，较早完整Agent134/134；Desktop623/623、配对/代理/网关18/18；最终smoke423/423、零跳过，lint/source通过。默认Desktop/实际Agent隔离链路以真实日志完整行片段获ACK485、24房间事件、8帧21713字节；首次完整日志因空绑定409及420秒超时失败保留，不宣称完整原始日志复验通过。网关已修复无capture查询不保存空绑定。
  - [x] 修复版Windows本机包生成：`../zoo-work/builds/collector-web-login-ready/Zoo.exe`，固定内测域名并沿用当前`zoo-work/runtime/live-agent-20261027`数据目录；独立签名配置、无Authenticode、未发布更新源。打包中间产物也改走work-root外置目录。
  - [x] 服务端启用：用户明确回复“重启”后，按原外置`tooling/live-room/run.mjs`入口保留认证及`data/formal-beta-v2/live-20261027`配置，内测4175/4182由PID59440切换67880；Windows定点停止后从WAL恢复，未宣称优雅退出。重启前只读一致性快照两库quick_check均ok，恢复后原房间/第1局/8席不变，ACK0及事件游标0无回退，机器人重连使网站revision80→88。恢复smoke32/32文件、423/423用例、0跳过；本机与公网首页303、认证200、ingest健康200、新配对201及未批准设备拒绝通过。证据`activation/backup.json`、`restart.json`、`verification.json`、`smoke.log`及`operations.md`；主站4173/4174原PID61644保持运行。
  - [ ] 客户端切换与真实账号验收：真实公网账号网页批准由本人操作。此前自动审批以`blocked by policy`拒绝本机Agent停止/换包启动整条命令，未执行，旧PID19644仍运行；需先退出旧伴侣再打开修复包，不能将服务端重启或代码提交当作客户端已切换。
  - [x] 独立复审无剩余P1/P2，26个已审文件提交`4a92712`并推送内测主线；原有未跟踪`.claude/`未纳入。唯一进度文档单独提交主站。本次内测重启已获人工授权，后续线上停启仍须人工确认。

- **2026-10-27 计划E返工收尾：ingest吞吐修复已合入内测主线，多房间测试按用户决定暂停，下一步单房间实战测试。** 内测`codex/formal-room-companion-beta`快进到`050d3a2`并推送（含此前R1/R2/R3.1/R3.2与吞吐修复）。每帧成本不再随房间历史增长：真实派生单房间每秒3帧提升到约820帧（进程内），20房间约550帧/秒，堆约2.6MB/房间；房间seal与帧原子提交，重启由room_events/control_records/来源摘要重建且与不中断运行逐条相同；修复review乒乓（真实派生房间room_events约减半）。最终代码test:ingest106/106、smoke423/423、全量384/385文件（1环境跳过、0失败）、T-REAL43/43与C4的11项门槛和9个模拟场景重跑通过。按用户要求容量只做约2分钟评估：100房间开局突发正确但单进程接近饱和（ACK p99 10.7s），50房间中途硬杀3.8秒恢复且50/50一致；1000房间分片、公网10房间（R3.3）暂缓。证据`../zoo-work/logs/optimization/round-20261026e/`的`checklist-fix.md`、`report-fix.md`、`perf/`、`r4/`。内测4175/4182未运行，PG容器保持停止。

- **2026-10-27 皮肤与完赛漏计修复已完成上线。** 按用户新需求逐阶段处理；主站工作区起始为干净 master，内测存在其他轮次未提交工作，本轮不纳入。历史第二局未找到完整恢复依据，调查结论独立保留。
  - [x] 阶段1实现与验收：给唛唛、天道启用四维同款皮肤，保留各自姓名及多人并列冠军装饰；检查四种演示/教程的独立模拟姓名。定向9/9、smoke32/32文件与421/421用例、零跳过；4174浏览器内独立DOM夹具复用实际CSS/JS，三席位、三历史行、三并列冠军姓名通过，明暗/窄屏截图已看。未操作真实房间。页面正式发布另行记录。
  - [x] 阶段2调查完成：昨日 FCBXBK（10月26日晚间21点半场）现存主库与启动快照仅第一局；两个WAL残留周期90个提交边界、四份开赛前日备及外置SQLite/JSON/日志均未找到第二局完整记录，无法可靠补分。未写生产库。后续若有第二局结算截图/导出/完赛前副本，再据实制作带自动快照、dry-run与回退步骤的修复脚本并先验证隔离副本。
  - [x] 阶段3实现验收：结算阶段点击完赛会校验并归档当局，普通确认/完赛/加赛共用归档模块；未完成局保留既有结束行为。选手、上帝、动物统计、SQLite重启、重复拒绝与后续加赛通过；弹窗与四种演示/教程同步。定向26/26、相关共享流程135/135、smoke422/422、零跳过，lint/source/diff通过；独立复审无问题。4176真实浏览器点击后显示两局归档及两页签，4174窄屏共享弹窗预览通过，截图已看。
  - [x] 发布与收尾：用户已明确授权本次重启；服务端修复`293ed55`上线，页面通过正式工具发布`finish-settlement-20261027`（previous=`skin-shared-20261027`）。发布及最终恢复后smoke均422/422、零跳过，最终本机/公网303及200、4174认证页200；隔离4176和两个浏览器会话已关闭，主站保留运行。代码及本轮记录已推送master。

  证据根：`../zoo-work/logs/optimization/skin-finish-20261027/`。阶段1首次默认并发12的冒烟有skill-visibility文件超时（31/32文件，394个已完成用例通过），不记通过；限制并发4后完整smoke421/421、零跳过、13.228秒。首次浏览器CLI包装未传入stdin、随后base64超Windows命令长度，均未形成验证；改用原生CLI stdin后真实浏览器报告与截图通过。内测现有其他轮次未提交改动保持不动。

  阶段1已提交`93e9a4f`并由`node tools/release/publish.mjs --id skin-shared-20261027`正式发布（发布冒烟421/421、零跳过、15.044秒）；当时current=`skin-shared-20261027`，previous=`main-e-current-20261026`，无需重启。阶段2依据与限制见外置`recovery/report.md`，WAL旧epoch基于事后副本，仅作残留候选调查，不视为完整历史快照。截至阶段1服务4173/4174未启停。

  用户随后明确确认“这次重启，尽快恢复”，并要求进入收尾。在线只读快照`data/backups/pre-finish-fix-20261027-2026-10-27T12-18-12-481Z.sqlite`完整性ok，50表计数与最终库一致；29房中其余28房原始行SHA一致，在局5AEZX8由revision55推进至59。首次任务恢复后收到控制台终止（0xC000013A），不能把短暂200当持续恢复；隐藏Start-Process命令被自动审批拒绝未执行，后以标准run-site-task工具管道会话恢复。最终launcher35768/supervisor35280/site16460，4173/4174在线；未修改计划任务配置。恢复后smoke422/422、13.683秒、零跳过，最终公网/本机全部探测通过。详细操作及回退证据见`finish/operations.md`、`maintenance-backup.json`、`post-restart-checks.json`、`final-public.json`及`publish.log`。原轮次内测未提交工作不纳入本次提交。主站本轮没有动物规则变更，未改动内测采集或协议。

- **计划E返工R3.1/R3.2已验收提交，等待R3.3公网前置条件。** 内测`cc6bbad`新增标准8来源真实Collector fixture、Agent同协议`br-stream-v1`/`state-delta-v1`发送、网站`room_events`同事务投影与正式SSE测量。`r3/loadgen-real-8source-smoke.json`为9112/9112事件、8/8 capture完整ACK、8条room_events、0失败；ingest84/84、smoke423/423、lint/source/diff通过。R3.3仍未勾：4175/4182当前未监听，v2正式配置仍`authEnabled:false`，环境无内部token、认证裁判cookie及80个唯一真实玩家cookie；替换线上服务须人工确认。R4容量/恢复、R5.3停止PG、最终报告/推送仍待，不得沿用旧C8/C9报告宣称计划E完成。

- **C4已完整验收并提交，下一阶段C5动物规则。** 主题及wip已push `3fe5443`，当前干净；44/44 ingest、零跳过0.725秒，smoke423/423、零跳过13.015秒，lint/diff通过。最终冻结Core df8f6123（bundle bf66cf07）16原始文件/43段完整重放、43/43字段及历史当时证明匹配：1248回合末血量、186对手、180姓名、148完整标签、153最终名次、81出局；额外未证明终局0。类型43匹配，角色/精确观战区间41匹配及2未知保持。独立局中血量873raw→724原子观察→332初始+381真实变化，713/713按序及时间窗匹配、1060原始字节检查。好友选手/公开观战四切批一致；九场景84/84行为、3321/3321独立覆盖槽位、22/22战斗值与457重复seq幂等通过。acceptance.json的11项构建/输入/truth/生产JS守卫全部通过，首次汇总schema错误报告保留。报告c4/t-real-report.md、health-observation-audit.md、simulation-report.md；外置checklist C4.1–C4.4均已勾。C5尚未实施，C6–C10及计划E最终门槛仍待；当前线上服务未替换或启停。

- **C4.1/C4.2已按实际测试验收，C4.3/C4.4继续。** `717e260`已push主题+wip：verify原切批/单条/固定seed随机/整批与逆序一致；新增跨批乱序、缺口pending重复包和snapshot重启后收敛，连同迟到身份/SQLite尾帧恢复及房间排列/review测试实际通过。ingest44/44、零跳过、0.742秒，smoke423/423、零跳过、13.806秒；分类表全分支已验收。4a旧候选完整43段已比较，40段通过，仅三份g002各缺4final；df8新构建全库重放在运行（session28716），前18段全字段与当时历史证明匹配，已修缺失名次。独立局中稳定血量变化审计正在补齐，不能只用1248回合末血量代表全部变化；最终df8九场景也在运行。证据c4/full-source-comparison-4a-before-snapshot-fix.json、final-df8-full-replay.log及test-ingest-disorder-restart.log。C5未开始。

- **C4真实终局两类遗漏已修，等待新冻结构建全库验证。** 主题及wip已push `62ecb71`、`9371384`、`798745e`：局部COMPLETE更正已证死者的同轮结算；初始负血仅在fresh完整八人dead-tail终局确认名次，不猜出局回合，不将活人榜位升级为final。Core329/329、构建零警告/错误，ingest43/43、smoke423/423、零跳过、15.899秒；候选Core `df8f6123`私有原始重放已补齐9cd...g002四个名次。旧候选4a完整重放仍在运行，已35/43，v6比较仅三份g002各缺4final（同一模式）；其余32段无字段或历史claim差异，不能当43全绿。独立raw闭合rankbatch证明已全43统一重生冻结：596final、62出局、3030引用、647字节检查0失败。九场景4a行为/公开字段9/9通过，但truth变化使fullcoverage指纹守卫正确拒绝；需df8最终输入全套重跑。C4未关，C5未开。证据c4/core-initial-terminal-*、smoke-terminal-snapshot.log、rank-batch-at-time-adjudication.json、final-full-replay.log和simulation-final-full-coverage.log。

- **C4完整终局缺口守卫子步已提交，真实代表仍有两项名次差异。** 内测主题及wip已push `25bade9`：历史gap后允许fresh完整八人终局榜更正，缺新鲜生命/榜位或局部COMPLETE负例不制造冠军，既有死者证明保留。Core实际exe326/326、构建零警告/错误；ingest43/43、smoke423/423、零跳过、13.984秒。冻结Core `3cb095d3`：观战代表四切批一致且无事实差异；9cd...g003健康16/16、对手3/3、出局5/5，但终局名次4/6，继续排查，未启动全43新gate、未进入C5。独立truth新增首可见回合raw直接生命transition，43段重生及验证0失败：526名次、62出局、2680引用、596原始字节检查，旧46项报告保留。证据c4/core-terminal-gap-final-*、smoke-terminal-gap-final.log、direct-transition-oracle.md及final-representative-replay.log。

- **C4缺口后连续证明已修，真实gate继续。** 主题及wip已push `ae2b45b`：保留整体历史gap质量，仅认可gap之后fresh同hero正→负及后续招募确认，允许真实同回合排名更正；Core325/325，smoke423/423、零跳过、14.453秒。独立terminal truth verifier不读Core/提取器，526项final、46出局、2568引用/580唯一sourcebyte定位0失败；首次schema支持失败保留。当前冻结Core F8FB59AD构建先验证9cd...g003，之后全43双向对拍；C4仍未关，C5未开始。证据c4/terminal-truth-verification.json、core-terminal-tests.log、smoke-gap-proof.log。

- **C4终局证明修复已提交，等待冻结构建的真实复验。** `0f76c88`已push主题和wip：安排配对与DUO实际参战对象分别保留；Core独立产明确出局回合/proof；局中进入和缺口后初始负血名次保持provisional，后续完整榜单才确认，冠军须完整终局证明。Core实际exe324/324、构建0警告/错误；ingest43/43，smoke423/423、0skip、13.938秒；证据c4/core-terminal-*及*-terminal-final.log。旧额外131名次反查发现13争议，已据raw修复，不按先前单向26/26宣称通过。九场景此前独立3456coverage槽与22战斗值全匹配（386公开预期），仍须新Core输出复跑。43段双向T-REAL与所有历史终局值审计尚待验收，C4未完成、C5未开。主站/内测监听PID仍69496/62512。

- **C4上下文与历史视角修复已提交，真实全库验收继续。** 内测主题及wip已push `412ae54`：Core保留原始前缀并产类型/角色/观战上下文；事件claim绑定当时视角，迟到修正限定seq/interval，未知不倒填；补精确BattleTag及Core final placement schema。Core实际exe318/318、构建零警告/错误；最终ingest42/42、零跳过、1.779秒；smoke423/423、零跳过、22.762秒（c4/*-outcome-final.log），lint/diff/暂存私名扫描通过。首次范围测试失败证据保留。代表选手/观战局字段及四切批通过；43段全库和九类真实事件模拟尚在验收。新增16个普通健康/等级差异均已独立定位临时战斗英雄cleanup，不改正确Core迎合旧oracle；稳定观察与明确出局回合证据正在补齐，C4.1–4.4仍不勾选，未进入C5。

- **C4真实oracle订正已验证，上下文生产者仍在补齐。** 原始精确姓名标签为`BACON_CURRENT_COMBAT_PLAYER_ID`（前条过程记录的PLAYER_ID误称以此订正）：411条原始证据核验通过，非owner名字31/37可判定片段、110/259槽，完整BattleTag25/37、80/259，owner未知6段另列。有效战斗对手186条、稳定英雄战后健康1248条原始验证通过；代表局新Source健康88/88、对手11/11与四切批一致。元数据/9类模拟已重跑，现496条公开预期；旧oracle与报告已保留。当前Core尚缺v2类型/角色/观战事件，已把必要最小生产者列作C4对拍前置（C7仍完整复验），不从truth填输入，完整C4.4未通过。

- **C4实现子步已提交，真实对拍继续，阶段未完成。** 主题与wip已push`23ae36c`，按回合SourceReducer/提取器、RoomAggregator/分类、sourceFactory事务与恢复接入；35/35新链路测试、0skip、0.743秒，smoke423/423、0skip、13.438秒，lint/diff通过。真实对拍发现C0 truth需订正：NEXT_OPPONENT可能预告下一战、临时战斗英雄清理重置不可作战后健康；修正字段及旧基线已分开保留。还发现TAG_CHANGE玩家名→PLAYER_ID语法可提供他人姓名，正在补独立truth/可见性，先前“非本人姓名0”不再当完整协议结论。C4.1–C4.4仍待实际语料验收，未进入C5。

- **C3已完成，进入C4来源/房间归约与提取器。** 提交`4e6c612`已push内测主题及wip：独立HTTP/SQLite服务、配对/设备会话/capture握手、seq幂等/gap/409隔离、状态接口、25ms组提交、stream epoch/reset、checkpoint校验与尾帧恢复。17/17新测试、0skip、0.722秒；含真实COMMIT失败无ack/全回滚及并发reset恢复；smoke423/423、0skip、12.506秒、ESLint/diff/敏感模式扫描通过。实际启动health200及正常关闭通过。C4归约器、C6网站适配和C7Agent尚未接入，线上仍旧PG平台，不把骨架当端到端。证据`round-20261026e/c3/`；两站服务未启停。

- **C2选型完成，进入C3服务骨架。** 当前Core重放原始好友房，S1的13种编码解码均通过：选stream brotli6/64帧epoch，172454字节/来源/局，归档br11为989255字节/52.05秒，超60秒回退br9；当前增量状态收益0，未伪造。S6真实网站projectRoom加测量适配器，经真实loopback HTTP测156revision→72条，选2秒完整br q5/lgwin18，裁判/选手响应5530/5473字节，差量无20%收益；逐消息、重连、同连接权限切换通过。报告`spikes/ingest-v2/s1/result.md`和`s6/result.md`。决策写回239行设计，提交`6d37b34`已push主题与wip；上述是选型，不代替C3–C8功能/恢复/公网验收。

- **C1设计已验收，进入C2流量选型。** 236行`docs/architecture/ingest-v2.md`覆盖12项契约，第二次独审三项意见经两轮关闭，报告`round-20261026e/c1/review.md`；主题及wip已push`e936a5d`。文档明确保留招募dark gifts所需证据、终局后补传修正发布和不隐藏缺席位的覆盖分母。T1文档3路径选中0测试（不作产品通过），本轮内测smoke423/423、零跳过、12.863秒。C2上行/归档和浏览器下行两项实测已分派，尚无选型结论；C3–C10未实现。

- **C0 已完成，进入 C1 设计。** 43段原始语料字节/行号/边界复核通过；终版truth逐项核验2617条健康、736条对手、383个回合边界、26条终止依据名次及1603条等级，0失败；角色21player/18spectator/4unknown，37段owner已知，6段有开局及终局。可见性按259个非本人槽、12层区分缺失，5/5守卫通过；他人姓名/完整对战/明确出局等真实证据缺口保持未知，缺组合待用户测试。9类模拟现以真实Power.log为输入契约，466条公开观测仅作预期结果。C0.1–C0.8全部证据见外置checklist；旧规则参考与匿名片段沿用已验收产物。C1–C10与最终验收仍未完成，不代表计划E完成。

- **C0.6 逐回合旧规则参考已验收，其余 C0 收尾继续。** 当前43段、28种稳定animalKey，共197个回合前缀、5516次场景评估、0异常，保留994次前缀提案观察、终局129条、撤回116次及变化53次；2局旧身份绑定拒绝与仅4局通过共享门禁的局限明确记录。精简参考仅animalKey/round/conclusion/evidenceType，证据`round-20261026e/c0/legacy-effects-prefix.md`及`corpus/legacy-animal-effects/index.json`。模拟房间现引用原始Power.log及SHA并明确身份/私有可见性策略，truth派生事实只作预期结果；9类生成断言通过。43/43原始字节及边界复核通过。truth与公开可见性仍在修复原始TAG漏项，C0.3–C0.5及C0.7未勾选，未进入C1。主站4173/4174与内测4175/4182实际监听PID仍为69496/62512。

- **C0 正在进行，未进入 C1。** 当前有效语料为48个候选文件中22个SHA去重文件（16个Power、6个LoadingScreen）、43个GameState规范边界分段；旧104/86段混入sidecar、synthetic或PowerTaskList镜像，已撤回验收含义。43/43原始字节、行号、边界和排除SHA验证通过；43/43规范分段Replay成功，动物效果参考仍在完善。独立truth已实现实体/TAG关系，但角色、出局和时机仍需复核；九类房间只作单视角近似模拟。四个真实结构片段来源校验4/4、smoke423/423，提交`a2a69b3`已push到topic及wip/beta-2026-10-26。内测停服后已恢复为计划任务`Zoo-Beta-E-Recovery`的Node62512（4175/4182），PG恢复；公网303/200、恢复后smoke423/423通过，首次恢复短暂READY后502的失败记录保留。主站PID69496保持在线，详细接续点见外置`round-20261026e/checklist.md`和`c0/corpus-corrections.md`。C0–C10尚未完成。

- **M3 已收尾，现进入 C0。** 最终冒烟421/421、13.252秒，本机/公网303/200通过。M专用worktree已移除，其独立依赖保留于`zoo-work/archive/pending-delete-main-e-node-modules-20261026`可恢复；master与topic/main-e均已push到`200396e`。公网探测脚本已支持独立输出路径，M3最终证据为`round-20261026e/m3/final-public.json`，不再复用M2旧文件名。C0–C10尚未完成，不代表整个计划E完成。

- **计划 E M3 发布验收完成，收尾后进入 C0。** current为`main-e-current-20261026`、previous为`main-e-baseline-20261026`，同为`3d7399c`源码；双向指针回退、最新23项HTTP验证、六个隔离页面与公网auth浏览器验证通过。修复测试夹具`6d96190`已push；全量4010/4011通过、1环境跳过、0失败，142.963秒。首次5项失败及根因保留在test-triage与外置报告，不抹去失败。证据根`round-20261026e/m3/`；真实账号公网hash资源核看与内测发布未包含在本次验收中。

- **M2 已完成上线验收，进入 M3。** 用户直接授权本次 goal 期间自由启停。2026-10-26 备份 `20261026T103417821Z-9b9b3bf5-c3c5-410e-942c-0b0008fcba69` 完成，双 SQLite quick_check 为 ok、PG 归档成功；按既有保留策略清理了同日 M0 旧快照，新快照仍完整保留。主站监督器正常维护退出并由 Zoo-Main-Site 恢复，site PID69496、supervisor PID28856，4173/4174 均在线。重启后冒烟 421/421、13.958 秒，本机/公网根303及认证200全部通过。证据 `round-20261026e/m2/restart-backup.log`、`m2/post-restart/`、`m2/post-restart-public.json`。探测脚本曾复用原文件名覆盖 pre-restart-public.json，重启前证据仍见此前工具输出与提交记录，现该文件不得再当重启前原始报告。

- **M2 已合入并推送 master `15fb5a1`，仅维护重启及重启后验收待人工确认。** 主站目录重新安装依赖并冒烟 421/421 通过；4174 登录页真实浏览器无控制台错误；重启前本机与公网根路径 303、认证状态 200。主站 PID55120、内测 PID62840 均未停启。用户 2026-10-26 最新 AGENTS 明确线上停启前须人确认，附件中的“随时重启”不能覆盖该直接约束。确认后先备份，再维护重启 Zoo-Main-Site、复跑冒烟及公网探测，完成 M2 后再推进 M3。证据 `round-20261026e/m2/master-smoke/`、`m2/pre-restart-public.json`、`m2/preview4174.png`。

- **计划 E 的 M2 实现与隔离验收完成，待线上维护确认。** 三批删除提交 `b3be0f1`、`e9563a3`、`f7202a3`，BattleTag 修复 `25213bf`，均已推送主题分支。最终全量 320/321 文件、4010/4011 用例通过，1 环境跳过、0 失败，145.291 秒；各批冒烟均 421/421，lint/source 通过。4176 的 M0 数据副本中六页面真实浏览器无控制台错误和失败资源，截图逐张检查；备份源哈希不变，隔离端口已释放。完整证据为外置 `round-20261026e/checklist.md`、`m2/full/`、`m2/browser/run-7eptwD/`。生产维护重启尚未执行，M3 和 C0 后续实现未开始。

- **计划 E 的 M2 文档、CI 与依赖清理已验收。** 删除六个移交占位目录、旧紧凑协议副本、无消费者的 fastify/multipart/pg 依赖，主站 CI 不再调度内测 job；更新当前职责文档，旧 reducer 测量移为历史。数据忽略例外收紧且保留回归断言，赛事身份映射只改过时注释。changed 733/733、冒烟 421/421、lint/source 通过。M2 阶段全量与隔离页面验收下一步执行；合入 master、维护重启与公网探测仍未完成，线上未停启。

- **计划 E 的 M2 页面资源清理已验收。** 删除采集页面及专属脚本/样式、133 个战棋资产、11 个原生卡牌特效工具与 3 份专属 UI 测试；身份预览和正式赛事共享身份布局保留。正式局中控件未改，独审未发现需同步删除的演示或教程控件。时区及身份预览定向 9/9、changed 4/4、冒烟 421/421（13.063 秒）通过；dist 当前代码中采集入口引用检索为空。证据 `round-20261026e/m2/pages/`。后续继续文档/CI/依赖清理，阶段全量、隔离页面及上线尚待验收。

- **计划 E 的 M2 删除清单已完成第 1 次独立审查，服务端删除已验收。** 清单采纳 Oracle 纯签名单测迁移保留、孤立采集夹具删除、卡表文档移交三项意见。已移除平台桥、伴侣下载、旧采集测试房及专属测试，保留历史数据库表、签名迁移与普通 Oracle/账号/赛事。定向 36/36、changed 930/931（1 环境跳过、0 失败）、冒烟 421/421（13.289 秒）、lint 与 source 检查通过；页面资源清理、阶段全量及浏览器验收尚待完成。证据 `round-20261026e/m2-review.md` 与 `m2/server/`，线上服务未停启。

- **计划 E 的 M2.5 已验收提交 `25213bf`。** BattleTag 原始字符串超过 64 字符时在 trim 和缓存前拒绝，定向 9/9、changed 2073/2074（1 环境跳过、0 失败）、独立冒烟 421/421 通过。首次与 changed 并跑的冒烟有 1 个文件超时，原失败保留在外置 `round-20261026e/m2/battletag-validation.md`，不覆盖为通过。M2 删除清单正在第 1 次独立审查；尚未删除采集代码、尚未重启线上服务。

- **计划 E 接续：M1 已完成，M2 删除清单调查中。** 主站测试调度 `ad92197`、赛事期限 `49c028d`、共享 Git 目录的内测识别 `4f3de9e` 已合入 master `01e49e6` 并 push；内测对应 `407a646`、`2a01055`、`20b8421` 已 push。主站第 5–7 次连续全量零失败，耗时 158.368、147.054、152.706 秒，每次 343/344 文件通过及 1 个环境跳过；第 7 次 4309/4310 用例通过。主站 changed 430/430、内测 changed 432/432，内测独立 smoke 423/423。M2 尚未删除代码，C0 尚未停服或建立新语料；证据入口仍为外置 `round-20261026e/checklist.md`。线上服务未停启。

- **计划 E 已启动（2026-10-26，America/Los_Angeles）。** 本轮以 `../zoo-work/plans/quick-code-plan-20261026e.md` 为规格，执行清单在 `../zoo-work/logs/optimization/round-20261026e/checklist.md`，不改原始清单。M0 已完成在线双 SQLite 与 PG 备份，快照 `20261026T090937322Z-0abac894-d1ea-4d2c-b107-c926ab2385fb`（quickCheck 均为 ok，65193222 字节）；基于 master `925e018` 建立 `topic/main-e` 独立工作区并完成 npm install。当前推进 M1 测试提速；内测 C0 只进行只读日志调查，不提前实施下一阶段。线上服务尚未停启，实际操作仍遵守人工确认要求。此前 D 的停止记录保留为历史；E 不复用旧 journal/SQLite 切线方案。

- **计划D已授权启动（2026-10-25 19:27）。** 按新附件从内测主线3956a80建立`topic/beta-reducer-perf`，工作树`../zoo-work/workspaces/reducer/wt`已独立npm install。阶段0已验收push：bc18796为六场景基准，9c4daf0为冻结参考+615去重journal/447原call及安全工具；同备份追加64 CPU344/390/406ms，相对R0.1三分位均±20%；真实10viewer明确独立匿名8真人1源1267事实，非旧JSON代理。真实7源四切批9/9通过（468秒），Lead工具8/8、统一smoke32/32文件423/423用例0skip/0fail，fresh独审通过。阶段1.1/1.2/1.3已逐步审验提交1f6a79b/c0355e2/69ae0f6（纯BattleTag+4096缓存、一次校验、完整值/键序单槽transition memo）；1.3独审发现共享引用/自定义迭代/深ignored payload守卫反例后已保守修复，132pass+1optional skip、最终smoke32/423全pass。1.4同备份first1+warm100复测：append64 CPU p99 406→94ms（23.15%），达到降至1/3；duplicate/nonRelevant p99仍94/63ms，≤1ms目标未达，按D不阻塞；judge126→126ms、10viewer1780→1812ms无改善，非容量通过；生命周期RSS峰520.35MiB非memo独占。阶段1.5已验收上线：beta full5092pass/35skip/0fail，真实7source四模式9/9pass0skip（336.8秒），69ae0f6合内测主线并push；主站以相同提交移植9927f44/259b62d/3c540b7保v6，独立冻结ea1b635及212calls/181journals（a90e788），既有EOL/presence/Node26 VM clone-abort测试问题独立修0bfec46并fresh独审，full02 4300pass/1skip/0fail/0timeout，合master并push。journal保C4合D优化6412106已push，相关127pass/1optional skip、烟32/423全pass。维护内备份20261026T040446124Z-ecab661f-dd82-410a-8c80-cc767aaa4517（双SQLite quickCheckok、postgres=true）后重启：main任务管理PID55120，beta原PG/parser模式PID62840/worker25708，PG29376不变；postrestart两站smoke32/32（421/423tests）全pass0skip，双域根303/auth200四项全pass。最初powershell5脚本UTF8解析失败未停服务，改pwsh7原脚本成功，日志均保留。阶段2设计已新Reviewer独立审查（23次纯reference probe），STOP=no：注册前视/globalSpectating区间/alias拆合等可用保守依赖闭包界定，最坏全scope不等于无法界定；完整可变API仍有Ω(N)/Ω(R)校验/物化下界，不承诺整体O(batch)。文档c13a3fe及顺序澄清ea8aa5e已push，阶段2smoke32/423全pass0skip16.714s。阶段3.1已审验push隔离138fe8c：defaultreference保持阶段1行为，incremental有序tailpush/upperbound二分，unsafe旧键/clone后getter变NaN按原到达布局native sort回退；独审发现getter反例后已定位修，freshfinal两env各24轻探针通过，新unit在incrementalenv9/9pass、最终default烟32/423全pass0skip15.148s，固定getter后incremental烟同样全pass。既有隐私短999子串断言误报机制改为结构化数值/整串叶值保护9d0e7b2，另独审19controls，原失败无payload故不能断定当次UUID命中。没有merge主线或重启。3.2a纯抽取共享session派生377f836及values换行清理f8b9630已push隔离，main470/session247/values25行；fresh独审机械对照240行与15声明相同、6轻例通过，target85pass1optional skip/0fail、烟32/423全pass0skip15.534s。3.2b有界raw-session写集缓存cfe7f4a已独审验收push：仅未变prepared session命中、13派生写集整体私有clone，事实借用/特殊图/预算回退；alias及全局准备每批照旧扫描。复审定位继承reason、Set.add及真实空批memo绕守卫反例后，环境守卫已移至真实incremental memo前并覆盖Object/Array/Map/Set；fresh6c2e完整五文件独审及小探针全通过，最终incenv定向98pass1optional skip0fail3.475s，inc烟32/423全pass0skip15.328s。默认仍reference，未合主线/重启/新checkpoint。3.3选择性root分支clone已审验push4c7f92a：复用本call树形守卫证明、只跳过实际被重建的8类旧派生分支；保留的journal/未知extra等仍独立拥有，特殊共享图保持原整clone时序。最终incenv定向103pass1optional skip0fail3.676s、烟32/423全pass0skip15.460s；fresh a264六文件独审READY，280独立纯边界检查通过（另初审11例，冻结完成条件由Lead核实），无容量声明。3.4已审验push5edead4：单共享finish业务保序，完整校验上次输出账本/context/proposal值与键序后仅处理变化旧key；terminal/settlement/alias/reviewed/非有限数保守回退。Lead内部NaN首次新proposal→第二次应review反例已定位，拒非有限数修复并小探针绿（未证明生产raw可达）；fresh独审7SHA READY，最终定向117pass1optional skip0fail4.149s、烟32/423全pass0skip15.986s，job已实际collectexit0。后到fresh25081复现内部object-valued strict字段反例，曾撤回接受与3.5授权；最小修复8f463d7已push：共享原strict等价谓词同时用于原finish和skip硬条件，不以深等推===。fresh973c全文独审DONE READY与durable新审READY、7SHA一致；原两探针及另12object/array边例绿，定向118pass1optional skip0fail3.896s、烟423全pass0skip16.592s，job实际collectexit0。两反例均已定位非“两次未定位”。3.4重新验收8f463d7。**D在3.5按条件STOP**：独占run-01 job898e实际collectexit0，Node26.7/incremental、same7138备份/source1267、parent/child全helperSHA前后不变，raw101/warm100 CPU p99追加64=110ms（目标1.5，73.33倍）、追加1=156（.5，312倍）、重复64=93/无关64=94/独立空批=79（.2，465/470/395倍）；均显著超三倍线且非单量子歧义。append64相对base406降至110但较D1的94变慢；未称容量达标。独立stop-review支持STOP，results/hotspots-static区分实测与静态归因：全输入/transition memo深校验与clone、全journal准备、alias/身份/最终排名及私有账本快照仍全量；无profile百分比。3.6与D4–D7未执行；默认reference、隔离增量未部署，PG55435不变、不切SQLite。未合topic/worktree与WIP保留供审，不删除。收尾公网四探测303/200全过，4176/4183/4199无监听（07:12:22Z）；本轮最后增量烟423及D1上线双站烟421/423证据独立标记，不声称收尾重跑全量。后续须用户重定API/预算方案方可新轮继续，不能绕过此停止条件。D重新安排增量reducer→投影→journal→分级容量，不沿用旧R0.1预算停止阻挡新计划，但严格适用D各阶段停止条件。阶段1和4维护重启授权到2026-10-26结束，必须备份与smoke/公网复核；不碰生产PG55435、不切生产SQLite。唯一外置本轮报告 `../zoo-work/logs/optimization/round-20261026d/checklist.md`，以下为此前历史。

- **R0.1预算未达，按用户审核条件停止，R1未开始。** 修订设计与调查结论已提交push隔离journal **1e029f8**，未合生产。最大1267事实source追加64合成事实（58 relevant）实测reducer暖CPU p50/p99=360/453ms；真实judge整房snapshot wall p50/p99=131.790/215.089ms，已测分项wall小计500.797/605.499ms（不是完整端到端CPU，未测完整10viewer推送不计零）。单行UPSERT checkpoint、取消layouts/legacy整行、保键序占位回退、批次边界/延迟刷写设计已修；8/8TEXT往返、15/15nested/seen、真实metadata header均3165B/max10084B，checkpoint去seen后均79KB。S2仅省约0.3ms；profile名字校验占混合self75.5%，即使理想删除仍无法可信预估整体≤6ms。独审无文档提交阻断但明确gate不通过。本轮仅文档及外置实验，运行代码未改，smoke32/32·423/423通过，无生产DB写/服务重启；证据 `../zoo-work/logs/optimization/round-20261025c/stage5/r01/`。下一步应先单独解决增量reducer/投影CPU再复测，不能跳gate做R1。

- **2026-10-25 17:55 用户R0审核有条件通过，并授权R0.1达标后直接顺序推进R1–R8，无需再等审核。** 当前执行R0.1：修checkpoint为每scope单行UPSERT/仅attempt归档冻结，取消layouts/legacy整行，核实stringify往返与占位保键序回退；备份最大scope每批CPU≤6ms预算、真header字节与S1推导验证。超预算先设计S2/S3降本并验证/评估达标，不预先勾选R1；仍遵守原R2/R3/R5/R7停止条件，不部署、不切生产SQLite。证据 `../zoo-work/logs/optimization/round-20261025c/stage5/r01/`。以下保留上一轮完成记录。

- **C轮完成至R0，等待 R0 设计审核。** 隔离journal分支产品14092e7、阶段4验收文档4ad3ad8、R0设计+完整inventory **06201fc** 均已push，未合内测生产；设计在内测隔离 `docs/architecture/formal-companion-journal.md`。Reviewer及独立数字核验无设计提交阻断，但用户需选择byte-exact layout/legacy TEXT策略、确认checkpoint与schema版本粒度后才可授权R1。本轮未创建journal新表、未实现R1、未切SQLite/账号委托或扩压测。适用收尾：清理collector-fix/main-tests/test-repairs/journal-baseline四个无junction且干净的临时worktree，删除已合topic（含远端三个）；保留未合journal供审核、wip全部、ea60和archive安全分支及运行/备份数据。最终两站smoke32/32（421/423）与公网四项303/200通过；PID15420/17824、PG29376正常，4176/4183/4199空闲。详细报告 `../zoo-work/logs/optimization/round-20261025c/checklist.md`；真实账号与规则分叉等用户事项未代办。

- C轮阶段4隔离分支 `topic/beta-companion-journal` 已从bda0beb合最新beta为11d5d09；4.1 f8518f7修最后提交重排、4.2 b435a1b真实UOW/savepoint回滚测试含去钩子红测、4.3 7338971拆读/config且主模块990→909行，分别审验提交。4.3相关102/102、冒烟423/423。full与b435a1b基线均出现presence setup100ms离席导致GET/POST间409，非新产品失败；单跑39/39、两侧定向10轮通过，独立b4e133d只修case setup即连stream、保留全部断线/结算/重连断言，39/39且独审通过。4.4只读Set/Map、共享摘要、删除失效、注入计数器已审验提交14092e7（主模块910行）；全量435文件427pass/8环境skip/0fail，5218测试5178pass/40skip，冒烟32/32·423/423。4.5最终05双方固定number=seat同输入、同GET传输设置后正式parity10/10逐字段零差异及hash同，私密字段0、稳定HTTP/SSE166、端口释放，fresh独审通过；前三HTTP复用连接响应前失败及04不同随机number导致排序差异均保留，不放宽ignore/不排序输出。仅覆盖确定fixture与现有样本，非性能容量验收。收口文档4ad3ad8已push，阶段4不合主线。R0只读调查已开始：16:44备份副本8states约39.27MB，source journals52.65%、nested journals另42.51%，剥双journal仍max908KB，设计需保留incremental projection checkpoint，不能直接声称KB header已可达。线上仍阶段3服务，未切SQLite。证据 `../zoo-work/logs/optimization/round-20261025c/stage4/`。

- C轮阶段3已验收：两站启动器可选PreviewPort、显式0关闭预览，不传保持4174/4177；主站d14e5c6与beta24bc11f已push。test-repairs按计划3.2修正后rebase到beta并合入 **980651b**（原引用另保留archive安全副本），严格raw-byte完整性恢复、Oracle UI换行抽取兼容，fresh独审无阻断。主站全量340文件339pass/1skip/0fail、4281/4282通过；内测417文件410pass/7skip/0fail、5065/5099通过，零超时未运行。Windows更新E2E复跑通过。备份20261025T164441627Z（双站SQLite quick_check ok及PG归档）后重启：主站由任务Zoo-Main-Site恢复管理、site PID15420；内测既有restart.ps1恢复PG模式、PID17824。重启后两站冒烟32/32（421/421、423/423）与公网四项303/200通过；4176/4183/4199无监听，生产PG55435未停止或改写（只读备份）。证据 `../zoo-work/logs/optimization/round-20261025c/stage3/`。接续阶段4隔离journal分支，不合入主线。

- C轮阶段2已完成：主题分支逐项恢复主站误删测试（ee4fb97/a1d1a63/a1115a3/3746491/ed9876d）及第三方忽略。真实定向与fresh独审通过，主站全量340文件338pass/1skip/1fail（仅4174占用，阶段3处理）、4278/4281通过；Oracle最后3项后补定向40/40，未计入此全量。冒烟32/32·421/421。签名平台部分及CLI完整链已在beta72917c8合入push，8项及423冒烟通过。未重启服务。下一步阶段3两站预览端口和test-repairs分支收口。

- 2026-10-25 C轮用户追加“处理并重新验收，然后继续推进”：阶段1已修正并合入beta主线 **169623a**、push；Desktop重复控件/当前局恢复、Regex、RuntimePrerequisite职责及全部编译消费者已补，fresh只读复审无阻断。真实可执行入口Collector314、Windows126、IdentityBridge72、Agent151、Desktop619、Update477、Launcher及真实smoke-ui通过；此前dotnet test空输出不作通过证据（历史报告已订正）。beta本次全量408/416文件通过、7环境跳过、1失败（仅Windows启动器4177占用，阶段3处理），5056/5092用例通过、2失败、34跳过；冒烟32/32·423/423。证据 `../zoo-work/logs/optimization/round-20261025c/stage1/{resume-dotnet,resume-full,resume-smoke,review-resume.md}`。阶段2在外置main-tests/wt推进，2.1第三方目录忽略已合入master8165db6；未重启服务，PG55435未变更；R0设计仍须提交push后停等审核。

- 2026-10-25 第三轮接续（采集器/伴侣/协议/平台目录回迁与 master 侧移交）：`tools/battle-collector/`、`tools/zoo-platform/`、`services/platform/`、`tools/live-test/`、`tests/platform/` 与 `infra/platform/` 的职责归内测分支。**beta `36ed0e3`**（已推 `04424c2..36ed0e3`）：三方合并 base `9d99c8e`、ours `04424c2`、theirs master `b394212`，回迁免插件身份改动（新增 `PresenceIdentityReader` 反射读取已在场账号、`audit-power-identities.py`、`PowerIdentityChecks`）、伴侣运行环境预检（`RuntimePrerequisite`、`checking-runtime` 阶段、Launcher「运行环境」对话框、安装器拒绝 `plugins/` 补丁）；按人裁定更新回滚**保留内测 delete-previous 事务模型**，不引入主站保留上一版目录的路径；`CurrentGameBootstrap` 保留 beta 版、不按主站删除。**master `4b3e7b4`**（已推 `8d1ceb2..4b3e7b4`，rebase 到当时 master）：删除六目录各留 README、`CardMetadata.253932/254477.json` 本地化到 `lib/data/`、`lib/live-test-http.mjs` 内联 `equalSecret`、删 `start:platform`/`test:platform`、删除 8 个测量已移交职责的用例。验收：beta 冒烟 32/32·423/423、全量 416 文件 387 通过/7 全跳过/22 失败（与 `test-triage.md` 基线**双向差集为空**、零新增）；master 冒烟 32/32·421/421、全量 335 文件 332 通过/1 全跳过，剩余 `integration/windows-launcher` 因常驻站点占用预览端口属**已记录的环境耦合**，另有每轮一个计时敏感用例间歇失败（单独跑均通过：`tournament` 27/27、`animal-history` 10/10、`tutorial-refresh-reward` 5/5），未宣称全量零失败。全程未停止或重启 4173/4175/4182（主站仍 PID17948）。
- 第三轮待办：①`topic/beta-sqlite-cutover`（`b01810a`）与 `topic/beta-account-delegation`（`0feb305`）都触及 beta `services/platform`，合入前须在新 beta 上 rebase；②覆盖面缺口：`tests/signing-key-location.test.mjs`、`tests/live-test-simulation.test.mjs` 随移交删除，而 beta 无同名文件，需在 beta 补建或记入 triage；③主站 `dist/` 仍有 6 处注释/文案指向已移交目录（`battlegrounds/NOTICE.md:63,164`、`battlegrounds-card-visuals.js:1`、`battlegrounds-dark-gifts.js:1`、`tournament/animal-identity.js:5`、`live-test.html:69`），本轮按「非必要不改 dist/」未动；④beta 遗留：presence 失效守卫与 `PublicCombatCacheReader` 非互斥、`CoreRegex.PlayerName` 成死代码、两个完整 BattleTag 谓词并存、`0.1.24` 与兜底串 `"0.1.3"` 不一致。
- 2026-10-25 新接续：紧急监督器修复已上线并推送（主站`de24458`、内测工具同步`969fc5c`）；主题7 CPU profile、优化、180秒10/50房复测完成，但容量门槛仍失败。D隔离演练已通过，J逐项分诊与H清理均完成，最终双站冒烟及公网探测通过，不再沿用“C失败停止全部”。证据根 `../zoo-work/logs/optimization/resume-20261025/`；完整基准报告 `../zoo-work/logs/optimization/sqlite-bench-20261025/report.md`。
- 2026-10-25 第二轮接续（quick-code-plan-20261025b）：阶段0 已完成（`b394212`，订正主站 PID 为实测 17948 并记录 03:0x 为手动关窗所致）；阶段1 实现完成并推送（`topic/beta-projection-refactor`，`9863ced`+`bda0beb`），全量 400/430 无新增失败、冒烟 32/32·423/423、投影回放 10/10 viewer 逐字段一致，但**容量门槛未验收**（10 房事件循环 p99 约 1.7s，门槛 <50ms），用户决定暂停压测，按停止条件跳过阶段2–4；阶段5 已修 21/22 个既有失败文件（`topic/beta-test-repairs`，`8328a2f` 已推送），修复后全量 407/415 文件（7 全跳过）、5055/5091 用例、冒烟 32/32·423/423，剩 `integration/windows-launcher` 因常驻服务占 4177 属环境耦合（4177 空闲时实测 3/3）。证据根 `../zoo-work/logs/optimization/round-20261025b/{stage1,stage5}`；决策记录 `round-20261025b/stage1/decisions.md`。
- 待用户决定（本轮不擅自处理）：①主站 `dist/js/roles.js` 落后内测，缺兔子/教程新文案；②主站 `skill-forms.js` 仍把 lion 列入目标下拉、狐狸分支无 `review` 限定，与内测及 `docs/formal-animal-coverage.md:32/41` 不一致。两者都要按“规则以主站为准”决定回迁或回退。
- 待用户确认清空：`../zoo-work/archive/pending-delete-*`（历史遗留）。本轮新增待删：无（`zoo-bench-pg` 容器已停止保留数据，`workspaces/projection-refactor/data` 与 `tooling/bench-sqlite` 保留以便续跑压测）。
- 主站历史PID56912→24148；本轮备份后更新任务入口并重启，现site PID17948（2026-10-25 复查：4173/4174 由控制台 `启动赛事.ps1` 拉起的实例持有，`Zoo-Main-Site` 计划任务上次运行 03:09:47）、系统Node26.7.0。03:0x 那次停机是用户手动关闭控制台窗口所致，非故障，启动方式不变。重启后冒烟32/32、421/421、零跳过，公网首页303、认证接口200。内测4175/4182仍为主题1–6与PG55435。主题7仅隔离优化，`topic/beta-sqlite-cutover`与`wip/beta-2026-10-25`均为`737df0b`，未合入内测。

- 最新指令（2026-10-25）：监督器优先；profile后优化并复测10/50；D/J不依赖C，H保留数据再清理。只有C与D通过才做E；F/G再等主题7切线完成。所有过程产物外置，仅系统Node26。
- 主站：`master`；账号委托仍保存在 `wip/main-2026-10-24`（`1a2710c`），未提取/合入；CI、Node26与冒烟调度已在master，后续提取账号委托时不能重复带入。内测：`codex/formal-room-companion-beta` 已含主题1–6（`abb8e7f`）；全部WIP和未合入主题7/8保留；六个已合入主题的本地及远端引用已清理。
- 内测 WIP 拆分：8主题均已留存；主题7 SQLite、主题8账号委托仍未合入正式内测。旧拆分过程见文末，不能沿用其中“1–6均未合入”的历史状态。
- 运行状态：主站4173/4174 由 site PID17948 提供服务（2026-10-25 复查，控制台实例；任务入口 `tools/maintenance/run-site-task.mjs` 已就绪，历史监督器 PID 仅作历史记录）；内测4175/4182现有服务PID37040，PG55435保持运行。C失败时不切SQLite、不合入账号委托；正式release pointer发布/回退演练仍另验。
- 证据根：`../zoo-work/logs/optimization/`（2026-10-24 前为 `C:/zoo-work/logs/optimization/`，子路径不变）；整理前的阶段5本轮：`stage5-docs-20261024/`。下文简写证据名均相对该证据根。
- 历史记录：[整理前完整进度快照](../archive/2026-10/optimization-progress-before-reconciliation-2026-10-24.md)；[原始计划](../archive/plans/optimization-plan-2026-10-23.md)。历史快照不再接续打勾。

## 阶段总览

- [ ] 阶段0：安全网实现完成，三日连续备份及私钥离线副本待验；异机备份按用户选择暂缓。
- [ ] 阶段1：主站正式release、指针回退及公网响应验证通过；内测正式启用与回退未验，其他细项见下文。
- [ ] 阶段2：语义路径、签名卡表、解析优化、net10及Contracts切片已验；完整schema、退役与真实游戏验收未完成。
- [ ] 阶段3：SQLite迁移与同库事务已隔离验证；生产切线、账号权威与分支收敛未完成。
- [ ] 阶段4：赛事JS功能拆分已验；完整黄金动作链、其他前后端拆分和animalKey迁移未完成。
- [ ] 阶段5：文件与文档收纳整理已验收；系统 Node 26 已统一，主站任务已实际启动；CI托管全绿与内测自启仍待验证。

## 阶段0 · 安全网

### 0.1 内测存档

- [x] 核对未提交源码、必要资产、忽略规则与敏感文件；534文件初始存档 `1b8c477` 已推送。
- [x] 安全网实现 `21e6076` 已推送；主站 `3eabd55` 及记录 `26cc7b1` 已保存。
- [ ] 当前内测新增已验切片与中断改动完成最终审核、分批提交并推送。旧存档不覆盖当前未提交内容。（2026-10-24：已分 8 个主题分支提交并推送，各自全量无新增失败；fresh 独审与合入主线未做。）

### 0.2 日备与恢复

- [x] 双站SQLite、附件及PG在线一致备份到 `D:/zoo-backups`，14日/8周保留与完整性标记。
- [x] 隔离恢复验证账号登录、房间、成绩、PG27表；失败备份不占保留名额。
- [x] 注册每日04:00 `Zoo-Daily-Backup`，2026-10-24首次真实自动执行exit0；现固定系统 Node 26。
- [ ] 三个不同自然日连续自动成功；当前仅一个自然日，手动多次不计。
- [ ] 异机/网盘同步：用户选择先用D盘，暂缓实施。

证据：`backup-acceptance.json/.md`、`root-backup-after-review.json`、`root-restore-after-review.json`、`backup-task-evidence.json`。最近发布前备份为 `20261024T120841803Z-b261aa73-a5f1-44f0-b9d0-58cd1f301c42`；更早批次可能已按保留策略清理。

### 0.3 启动前快照与回退

- [x] 2026-10-25接续D用最新备份在55498新库迁移27表，原target不变；迁移库八账户HTTP与423项冒烟通过。切线与abb8e7f/PG55435回退手册已补，C未通过时不执行生产切线。

- [x] 建表/迁移前 `VACUUM INTO` 自动快照，保留10份；失败停止启动。
- [x] 修复/迁移脚本支持自动快照与显式dry-run，在隔离副本验证。
- [x] dist/lib回退检查工作区、入口兼容及数据边界，隔离回归与独审通过。
- [x] 主站已以新代码恢复并加载启动保护；2026-10-25 备份、恢复后冒烟与公网验证通过。内测主题 1–6 的实际状态见当前接续点；SQLite 切线另验。

证据：`review-runtime-final.md`、`review-backup-boundary-final.md`、`root-startup-migration-rollback.log`。

### 0.4 签名密钥

- [x] 三处私钥迁到 `%APPDATA%/ZooSigning`，核验ACL、D盘副本与原更新信任根；未重新生成密钥。
- [ ] U盘或密码管理器离线副本实际验收。

证据：`signing-migration-{dry-run,executed,post,acl-post}.json`、`signing-tests-final.log`。

### 0.5 测试安全网

- [x] 两站建立32个完整文件的核心冒烟；本机主站421/421、内测423/423，均低于60秒、无skip。
- [x] 未跑、超时、环境skip分别记录；两站 `project/records/testing/test-triage.md` 保留失败原因与旧记录。
- [x] 主站最后冻结全量：4374通过、9环境跳过、0失败/取消/超时/未执行，129.913秒。
- [ ] 内测当前全量绿；2026-10-25实跑415文件22失败，5091测试78失败/35跳过。历史22文件逐项分诊完成，21份仍红，Oracle部署已通过；新增附件rename EPERM单独复跑6/6通过，首次全量失败保留。

证据：`all-2026-10-24T13-26-24-650Z.json/.tap`、`beta/all-2026-10-24T12-47-40-798Z.json/.tap`、`beta-full-triage-resumed.md`。

## 阶段1 · 网站传输性能

### 1.1 正式路径与预览

- [x] 实现 `dist` 本机预览与正式版本指针；主4174/内4177共享各站真实后端、no-store。
- [x] `release/pointer.json` 的current/previous逻辑槽原子切换；旧hash跨版本保留。
- [x] 主站正式进程启用 release 静态根与4174预览。计划 E M3 已发布 `main-e-current-20261026`，15个HTML全部进入版本目录，公开认证页本机/公网字节与正式br侧车一致；4174仍读取dist。
- [ ] 内测正式进程启用新静态根与4177预览。

### 1.2 发布与回退工具

- [x] 正式publish强制先冒烟，捕获源码快照、构建版本、校验引用、写hash与br/gz、追加history。
- [x] 赛事静态ESM在hash前合并并压缩空白，保留源码模块与懒加载；esbuild固定版本。
- [x] 原子pointer发布/回退、并发与错误保护专项；最终两站发布各24/24，fresh独审通过。
- [x] 主站正式发布与previous双向回退已执行，两个版本均为 `3d7399c` 的源码快照；每次切换后21项HTTP验证通过。第一次发布无previous，故发布同一源码两次建立回退槽；只证明指针切换，不声称跨业务版本兼容。
- [ ] 内测实际正式发布、previous回退及旧页面资源兼容演练。

证据：`review-main-batch03-final.md`、`review-bundle-boundary-fixtures-final.md`。主站发布实现已在 `b0aa505`、`82507dd` 推送；内测代码未提交。

### 1.3 HTTP缓存与按需加载

- [x] Accept-Encoding协商br/gzip、Vary、immutable hash、HTML/roles ETag与304、页面足迹保持。
- [x] JSON超过1KB压缩；认证/Oracle专用资源no-store，禁止侧车路径绕过权限。
- [x] 动物完整历史JSON按需加载；28动物170修订与旧源逐字段一致。
- [x] 内测卡牌视觉JSON与两站教程资料按需加载；首页不下载这些完整数据。
- [ ] 低收益CSS按使用场景延迟加载。
- [x] 主站正式启用后，公开 `/auth` 本机/公网的Content-Encoding、Content-Length、ETag及原始压缩字节一致，条件请求304；需登录的hash资源在隔离实例验证immutable和br，公网登录后资源留给用户浏览器核看。证据 `round-20261026e/m3/headers-main-e-current-20261026.json`。
- [ ] 内测正式启用后复核公网反代是否改写/重复压缩与缓存行为。

### 1.4 SSE

- [x] 按room/viewer的HttpOnly cookie恢复身份，兼容旧URL token；跨身份与吊销专项。
- [x] 270份历史投影测量最大242011B；gzip即时flush专项与真实视角回归通过。
- [ ] 正式运行链的SSE cookie、及时刷新与压缩验收。

### 1.5 浏览器度量

- [x] 完成旧版认证基线、冷暖三页面度量工具与最终打包实测。
- [x] 文本资源冷/暖：主首页110300/600B、赛事217514/600B、主页140842/9450B；内首页110360/600B、赛事259932/600B、主页126144/9119B。
- [x] 口径明确为HTML/JS/CSS/JSON、不含图片与API；完整冷赛事主2969334B/内3011815B，首页完整约5.65MB。
- [x] 主站正式release上线后以相同工具、隔离临时账号复测：首页冷/暖总传输5646603/1908字节，赛事2969333/3468字节，个人主页855191/12879字节；文本资源分别110300/600、217514/600、140842/9450字节。正式启用由独立公网HTTP证据证明，此测量不是生产账号数据。证据 `../zoo-work/evidence/page-measurements/main-release-live.json`。
- [ ] 内测正式上线后重复相同口径验收；生产账号浏览器度量尚未执行。

证据：`C:/zoo-work/page-measurements/{main,beta}-{before-authenticated,modules-bundled}.json`。

## 阶段2 · 采集器架构（仅内测）

### 2.1 实时唯一主路径

- [x] Agent/Core本地解析的紧凑语义fact直接物化；稳定factId/runId与旧Worker兼容，32/32 PG专项。
- [x] 启动器默认无Parser，保留 `--with-parser`；回滚恢复原模式、授权重置header修复经fresh审查。
- [ ] 争议时主动上传本局原日志、服务器只存档、Replay离线重放的完整产品入口。
- [ ] 正式部署新版默认路径并连续一周不启动Parser。
- [ ] 两场真实八人局对比formalGameCoverage，确认事实不减少。

证据：`review-m2-final.md`、`m2-parser-handoff.md`；真实场次尚未执行。

### 2.2 卡牌数据与发版解耦

- [x] 按build签名下发、Agent有界下载/验签/cache与Core成对原子安装；未知版本明确未匹配。
- [x] 现有签名根真实Node→Agent卡表包、revision、防回退及授权重置专项通过。
- [ ] 完成Core全部元数据调用的客户端/服务端归属清单并接入服务端规则推导。
- [ ] 新build自动发现→生成→签名→发布闭环；现有工具尚非自动闭环。
- [ ] 完整新BuildNumber无伴侣发版的端到端fixture验收。
- [ ] 下次真实游戏更新后24小时内仅更新服务器恢复判定。

证据：`review-m2-final.md`、内测 [卡表协议](../../../../动物园里有什么-正式内测/project/docs/protocol/card-data-v1.md)。

### 2.3 Core热路径

- [x] 三份真实日志小/中/完整基准，记录吞吐、CPU与累计分配；样本SHA可复核。
- [x] 63个热路径GeneratedRegex与廉价行类型分流。
- [x] 三真实样本及八fixture完整事件流逐字节一致，fresh独立11/11。
- [x] 原实施基准完整局吞吐+23.7%、CPU-19.2%、累计分配-21.3%；不外推实时上传或峰值内存。

证据：`review-m2-final.md`、`C:/zoo-work/benchmarks/core-parser-20261024/`。

### 2.4 单一事件schema

- [x] game_build_observed试点：schema、C#/TS生成、漂移检测及真实跨语言契约通过。
- [ ] 剩余47+事件统一字段/追加编号，接入实时校验并覆盖全部fixture。
- [ ] schema的远端CI在内测最终提交后真实验收。

### 2.5 包体与内存

- [x] Core及直接依赖项目统一net10，Desktop→Contracts、Agent→Contracts+Core。
- [x] 发布显式重建两个根项目；双向新旧IPC、19项字节等价和包边界通过fresh审查。
- [x] Core306、Agent162、Desktop674、Parser19、Windows126、元数据42/定义11项已执行。
- [x] 同口径体积与空闲内存已测：Desktop目录减少7161315B；整套去重应用增加12916B；内存仅未配对空闲单样本。
- [ ] CardNames资源拆到诊断专用程序集，保持现有ID/type/名称语义。
- [ ] 真实游戏占用验收及完整安装包体积降低。

证据：`m2-package-trim-handoff.md`、`review-m3-fixes-contracts-final.md`。

### 2.6 旧采集器退役

- [ ] 盘点WinForms仍用诊断功能，迁Replay CLI与HTML报告。
- [ ] 诊断等价后移除Windows旧项目/测试，保留解析fixture。
- [x] 6项HearthMirror构建依赖外置、逐项SHA与两站真实构建通过。
- [ ] 完整确认仓库第三方旧二进制退出，必要分发源资产单独保留。

### 2.7 身份桥

- [ ] 将日志+账号与HearthMirror两路身份冲突交裁判的完整链路验收。
- [ ] 发布清单声明桥版本/适配build；版本不符提示并退到日志身份，失败不影响采集。
- [ ] 游戏更新后真实房间核对八人完整BattleTag（含选英雄阶段）并记录。

### 2.8 移除产品内置日志模拟

- [ ] 移除Desktop模拟入口、设置和展示。
- [ ] 移除Agent模拟会话/回放分支与服务端模拟接口/config。
- [ ] 建立loopback独立数据目录、fixture-input/Replay的一条开发重放命令。
- [ ] 退役产品模拟测试，保留真实fixture解析上传回归并补开发说明。

## 阶段3 · 内测服务与分支分工

### 3.1—3.2 单进程单SQLite

D最新验收：09:10快照在55498恢复至全新数据库，27表count/digest、integrity/FK、原target哈希全部一致；迁移库在4176/4183完成八账户HTTP全链（235事实、8登录/握手/上传/复核、八结果归档）、幂等与隐私。标准冒烟32/32、423/423、0skip，生产PID不变，隔离监听正常关闭。证据 `resume-20261025/migration/2026-10-25T09-45-48-652Z-c2d77841/`；手册位于内测 `docs/sqlite-cutover-runbook.md`。D通过不覆盖C失败，正式切线仍未执行。

最新接续复测仍不通过：`737df0b`（profile定位后优化，未部署）统一180秒回放10/50房，均在240秒预算failed；50房4095成功/400失败/6855未尝试，成功子集p99 57839.98ms，窗口内周期loop p99 22380.806ms，最终metrics超时。10房成功子集p99 24245.57ms。没有新PG对比，不能与旧60秒数据算加速比或容量排名。SSE仅server-write→receive，未测完整事实端到端。D接续迁移演练已通过，E/F/G保持未执行；按新指令继续J/H。完整证据见外置report的接续章节。

2026-10-25 C门槛：**未通过，禁止据此切生产**。同最新备份、原SQLite `b01810a` / PG `abb8e7f`，50房×8认证上传客户端、每房8条SSE均建立。SQLite周期日志累计事件循环p99观测到11567.89ms（完整尾部指标超时），超过<50ms；成功上传子集p99为54481.43ms，PG成功子集3809.43ms。两组均有失败/未执行，PG有336个429，不能当完整等量容量排名。SQLite50全部400订阅的server-write→receive p99为538ms；PG仅活跃72订阅有样本。相位为近同步突发，不是均匀错峰；10房SSE旧观察器无有效时间戳，100房按门槛停止未跑。详见 `../zoo-work/logs/optimization/sqlite-bench-20261025/report.md`；D/E未执行。

- [x] 盘点并实现27表SQLite store、WAL和命令同内容幂等/异内容409。
- [x] 同Node网站/平台监听、共享DatabaseSync；fact/room/receipt/outbox同步UOW、commit后广播。
- [x] 权威await在事务外、队列内重验；旧outbox启动顺序恢复、缺runtime拒绝及切库+清房保护通过独审。
- [x] 迁移只读PG快照、自动网站快照、新隔离库、全表count/digest/integrity校验与恢复步骤。
- [x] 真实备份隔离保留17890facts/3616outbox/2commands/70accounts/1room；八账户HTTP整链fixture通过。
- [x] HTTP/direct错误边界恢复原status/JSON并保留脱敏，独立探针与Oracle/同库17/17。
- [ ] 用最新停写快照实际切到新SQLite路径，同步备份配置并验证恢复。
- [ ] 完成兼容退役、移除跨库命令桥，再停PG；当前27表完整保留、容器未停。
- [ ] 真实八人上传延迟、重传、断网及重启整链验收。

证据：`m3-real-backup-migration.json`、`review-m3-fixes-contracts-final.md`、`review-bundle-boundary-fixtures-final.md`。

### 3.3 账号主站权威

- [ ] 网页/native登录委托、主站吊销/权限回查、离线503、Oracle安全交接最终验收。
- [ ] 当前账号代码仅部分实现与局部测试，中断前未完成fresh独审/完整集成；不正式启用。
- [x] 只读确认70个共同账号name/ID一致；原82/70两站账号保持，不重建或清库。

### 3.4 分支收敛

- [x] 两站AGENTS明确主站规则权威，采集器/伴侣/平台需求只在内测实施。
- [ ] 移植master 10-14后无插件身份读取、Launcher运行环境预检等改动，逐项验证。
- [ ] 解决CurrentGameBootstrap可选快照与恢复依赖，未证实等价前不删除。
- [ ] 移植完成后主站退役旧采集器/平台/live-test目录并留跳转说明。
- [x] 修复1013狮子规则分叉：主站为“生效回合最后一个真实出局者”；内测消费者/图鉴/教程/表单及旧断言已在主题1移植并隔离验证，随主题1–6合入 `abb8e7f`。实际八人局外部验收仍另列。

## 阶段4 · 代码可维护性

### 4.1 黄金快照

- [x] 从校验备份提取27真实房间脱敏初始投影、加赛/完赛动作及四演示初始视角，2/2通过。
- [ ] 扩展完整输入动作→结算/技能/可见性黄金链，不能把初始投影当全部动作覆盖。
- [x] 已拆赛事JS保持112表单golden、五视角原生渲染与发布打包输出一致。

### 4.2 前端分块

- [x] 赛事JS拆为主38/内40真实ES模块，最大42577/43066B、407/432行。
- [x] 工具/SSE/选禁/赛前/登记/局后/结算/教程按功能分组；runtime/composition共享状态与依赖。
- [x] module入口、旧经典script动态桥及正式/自动/测试/选手/裁判五视角真实浏览器验收。
- [x] TDZ与历史版本继承键缺陷修复；原生12/12、主站综合1690/1690，fresh审查通过。
- [ ] 内测66个旧UI失败及本轮中断UI变更最终复验；历史66失败已与拆分前同名证实。
- [ ] tournament.css按功能拆分与无引用选择器清理。
- [ ] account.js、discussions.js、demo-guide.js拆分。

### 4.3 animalKey

- [x] 提取永久键和显式规则版本→历史ID映射，禁止用继承属性当规则版本。
- [x] AGENTS及增量护栏禁止新增数字动物比较。
- [ ] ANIMAL常量及前后端业务全部迁到稳定animalKey，保留历史适配层。

### 4.4 后端分块

- [ ] server路由按房间/账号/讨论/附件/静态领域拆分。
- [ ] tournament按抽签/赛前/对局/局后/结算分块。
- [ ] skills按animalKey拆动物注册表与公共交互。
- [ ] 用明确脏标记替代整房间双重JSON比较，保持持久化行为。

### 4.5 护栏

- [x] 新源码800行/60KiB及新增动物数字表达式增量检查，现有大文件不全格式化。
- [x] 最小ESLint no-undef/no-unused-vars，覆盖新模块/HTTP/发布/维护工具；两站本机通过。
- [ ] 随后端拆分逐步扩大lint覆盖。

证据：`review-final-modules-ci.md`、`review-final-freeze.json`、`review-bundle-boundary-fixtures-final.md`。

## 阶段5 · 文件文档与工程治理

### 5.1 过程文件与样本

- [x] 原两站work/outputs共32696207011B及主站16根日志已搬到外部，逐项manifest保留。
- [x] 三份代表真实Power.log索引建立，本轮逐一重验大小与SHA通过；真实数据不入Git。
- [x] 超30日外部产品目录ZIP64、逐文件SHA/CRC验证与恢复步骤已实现并独审。
- [x] `Zoo-Work-Archive`每日05:10已注册，05:56实际任务exit0；候选0，没有压缩量，不扫描data/当前日志/运行时。
- [x] 本轮补整理残留artifacts/bin/obj：34目录、2326文件、4,965,194,076B同卷外迁，逐文件SHA再次核对通过，保留恢复manifest。
- [x] 两站整理后识别出的work/outputs/artifacts/bin/obj/TestResults过程产物均0文件、0B，满足<1GB；依赖、生产数据和必要源资产保留。
- [x] 仓库保留外部产物位置/样本/恢复入口，外部目标与本地链接存在性校验完成。

本轮证据：`stage5-docs-20261024/{build-products-move-manifest,workspace-inventory,organization-verification}.json`。遗留空目录删除被自动审批策略拦截（仅返回blocked by policy），未执行；不影响已外迁文件与恢复清单。外迁减少源码目录占用，不表示同卷磁盘空闲增加4.97GB。

### 5.2 文档体系

- [x] 主站28份、内测55份已完成历史checklist归档；四份主站既有未跟踪文档保持。
- [x] 两站已建立architecture/runbook/test-triage/CHANGELOG；内测新增卡表与基准协议文档。
- [x] 本总进度按阶段0—5细拆，实现/正式启用/外部验收分项，旧批次完整快照保留。
- [x] 两站docs与archive索引、主站工作区文件地图与protocol入口齐备；当前文档与历史说明分别导航。
- [x] 本轮新增归档11份旧摘要/验收/版本说明，旧设计标历史；活跃API/规则/更新合同与未完成专题清单保留原路径。
- [x] 清除architecture/governance/runbook之间的过时状态冲突，说明中断源码不可作为已发布现状；旧操作入口转到当前运维手册。
- [x] 本地链接与索引、归档正文、原计划及旧进度字节、四份既有文档SHA/未跟踪状态校验通过；规则源输入未移动。
- [x] 本轮文档独立审核提交并推送：主站 `f1b890c`、内测 `accfc64`；不混入中断的功能源码、CI与测试改动。

验证命令：固定Node24运行本轮外部 `inventory.mjs` 和 `verify-organization.mjs`，结果保存在 `workspace-inventory.json` 与 `organization-verification.json`。只做文档/文件完整性检查，本轮未重跑smoke或功能测试，不刷新历史功能结论；原计划和整理前进度的两份字节快照明确豁免旧链接重写。

### 5.3 协作约束

- [x] 两站职责、统一总进度、验收后勾选、smoke、外部产物、生产库保护、animalKey/文件上限及同步架构均写入AGENTS。
- [x] 多Agent由root统一Git；房间五视角和成就卡片共享布局约束保留。
- [ ] 当前内测已验实现和中断源码审核提交；本轮仅整理文档，不混入功能差异。

### 5.4 CI与运行环境

- [x] push/PR核心冒烟、nightly两分支全量及内测Windows Core/Agent配置已写；actionlint通过。当前CI使用系统要求的Node26，旧Node24配置已替换。
- [x] 主站托管run40098102890 Linux job成功；Windows因文件/总预算超时失败，不能写全绿。
- [x] 新成本调度本机全套：主421/42114.232秒、内423/42314.612秒；限制双逻辑CPU主21.656秒，总预算仍55秒。
- [ ] 新调度托管Windows实测完整验收；CI/Node26/冒烟调度已进入master，不代表托管全绿。
- [ ] 首次nightly全量及内测.NET托管执行。
- [x] 历史阶段完成便携Node24的SHA验证、预检与绝对路径；现已退役，运行时仅系统Node26（下项）。
- [x] 2026-10-24 改为统一系统 Node 26（用户指令），便携 Node24 退役；任务、启动器、CI 同步。
- [x] own-child监督器IPC停服、冲突拒绝、崩溃重试/退避/轮转已隔离验证；主站登录任务已注册。
- [x] 主站任务真实启用及维护切换：2026-10-25 `Zoo-Main-Site` 拉起系统 Node 26 服务 PID 24148，冒烟与公网探测通过。
- [x] 监督器事件日志、IO失败非零退出、任务内60秒/最多5次恢复已上线；真实隔离任务exit23后60.094秒重跑0。两次原生策略重跑验收未发生，不把原生配置当行为通过。现site54688/supervisor13044，重启后冒烟421/421与公网303/200通过。
- [ ] 内测自启任务注册启用及真实崩溃恢复；当前无Zoo-Beta-Site任务。

证据：`ci-windows-smoke/executor-report.md`、`review-ps-final.md`、`stages1-5/archive-task-registered.log`；历史267011仅表示当时尚未运行。`Zoo-Main-Site`已于2026-10-25实际启动，恢复后冒烟/公网/49表计数核验见 `../zoo-work/logs/optimization/main-restart-20261025.md`。

## 本轮验收与后续边界

- [x] 停止功能Agent并冻结账号、规则、CI未完成范围；不回滚已有用户工作。
- [x] 读取双站实际状态、原始计划、历次证据，重建阶段详细清单。
- [x] 文件文档整理实际完成，保存验证命令、SHA、manifest及恢复入口。
- [x] 回填阶段5文件文档整理项；CI、自启、上线、跨日/真实场次继续未勾选。
- [x] 文档独立提交及远端保存完成，记录提交号；结束本轮，不恢复功能工作。

独立文档终审：`stage5-docs-20261024/final-doc-review.md`，无剩余实质问题。提交边界与中断源码SHA前后核对见 `commit-boundary-{before,after}.json`；本段验收回填另作纯文档提交。空目录删除仍是本轮唯一清理例外，不重试绕过策略。

外部条件：异机同步按用户决定暂缓；私钥离线副本、连续三日日备、一周无Parser、两场真实八人局、下次游戏build24小时适配均保留，不能用本机重复测试代替。

## 2026-10-24 状态核查与整理（按桌面《状态核查与文件整理方案》）

用户指令：按方案修复、整理、删除；统一使用系统 Node 26；过程目录整理到工作区上级而非盘符根目录。整理日志：`../zoo-work/logs/cleanup-20261024/`；目录说明：`../zoo-work/README.md`。

### 1. 恢复内测上线

- [x] 内测全部未提交改动（327 文件）提交并推送到 `wip/beta-2026-10-24`（`09ddf16`），不进主线。
- [x] 内测 worktree 切回 `0d7f23f`。
- [x] 启动前核对数据：`rooms.json.sqlite` 计数与 12:08 UTC 备份一致、无迁移回执表、quick_check ok；PG 自 10-23 19:17 UTC 后无写入。无需恢复。
- [x] `tools/formal-beta/restart.ps1` 拉起 4175/4182（4173 不变）；冒烟 32/32、423/423；公网 TLS、`/` 303、`/api/auth/me` 200。
- [ ] 使用真实账号登录与进房（需本人操作）。
- [x] `wip/beta-2026-10-24` 按主题拆分为 8 个分支，逐个冒烟 32/32 且全量无新增失败（明细见文末「2026-10-24 内测 WIP 拆分」）。
- [ ] 拆分后合回主线：前 6 个主题等经人确认的重启窗口快进合入；SQLite 切线与账号委托另需切库方案/主站一侧上线。

### 2. 主站重启前准备

- [x] 运行时统一系统 Node 26：`check-runtime` 下限 26（不要求 LTS 标志）、启动器、监督器、engines、CI；用户变量 `ZOO_NODE_PATH` 指向 `C:\Program Files\nodejs\node.exe`。
- [x] 三个计划任务（备份、主站监督、30 日归档）改为系统 Node 与新 zoo-work 路径；原任务 XML 备份于 `../zoo-work/logs/task-config-backups/`。
- [x] 手动备份 `20261024T191403110Z-c871989a`（两库 quick_check ok，含 PG）。
- [x] 新代码在 127.0.0.1:4176 用该备份副本隔离启动：生成启动快照，49 张表计数与备份一致，无意外新表。未用真实账号登录。
- [ ] 无比赛时段重启 4173（需人确认）。注意 `Zoo-Main-Site` 为登录触发，下次登录会以新代码拉起监督器。
- [ ] 上线流水线在主站稳定后启用，不与重启同步。

### 3. master 未提交改动

- [x] 账号委托、CI、冒烟调度存于 `wip/main-2026-10-24`（`1a2710c`），master 工作区还原。
- [x] 4 份采集器调查文档移到内测 `docs/`。

### 4. 生产房间夹具

- [x] 匿名化改为单遍替换（`tools/testing/fixture-anonymizer.mjs`），BattleTag 统一为 `选手NN#10NN`；27 个房间全部被黄金测试使用，全部重生成（23.7MB→3.2MB）；旧夹具 role/membership 被改坏，黄金哈希随之更新。
- [x] 泄漏扫描无真实名字、令牌及「历史选手」残留。仓库为私有，不改写历史。

### 5. 协作规则

- [x] 两站 AGENTS.md 写入：一次一个阶段；轮末未完成改动进 `wip/` 并恢复可运行状态；停启线上服务须人确认且本轮恢复。

### 整理

- [x] `C:\zoo-work` 迁至 `C:\Users\pinky\Documents\ChatGPT\zoo-work`；代码经 `tools/maintenance/work-root.mjs`（`ZOO_WORK_ROOT` 可覆盖）解析，两站无剩余写死路径；固定为 logs/samples/builds/evidence/tooling/archive 等子目录。
- [x] 清单 166 行全部执行、0 失败；含生产数据的副本移到 `D:/zoo-backups/legacy-manual/`，旧构建/重复副本/失败半成品移入待删目录（C 5.3GB、D 0.7GB），未硬删除。
- [x] 更正方案：`legacy-docker-backup` 是已删除容器 zoo-live-test-pg/zoo-platform-v01-pg 的唯一冷备份，不在日备覆盖内，已原样归档（SHA 校验一致），不删除。
- [x] 更正方案：worktree `ea60` 并非失效，含 72 个未提交改动；快照推送到 `wip/codex-ea60-20261011`（`d4fd392`），目录保留待人决定。`git gc` 已清理临时对象。
- [x] 备份失败时自动删除本次 `.partial-*`；删除一次性清理脚本与 `archive-workspaces.ps1`；回退统一为 `tools/release/rollback.mjs --target pages|source`。
- [x] 文档：主站 11 份历史文档入 `docs/archive/history/`，采集器文档移交内测；内测 live-test/platform/主计划及 4 份历史文档归档；两站链接 518 项 0 断链。
- [x] 内测删除 `tools/game-bridge/`、伴侣日志模拟（含握手 `simulation` 字段与模拟房）、旧 live-test 启动器；新增仅本机的 `tools/dev/start-local.mjs`；真实样本移到 `../zoo-work/samples/battle-collector/`（27 文件，含索引）。
- [ ] 待删目录由人核对后清空：`../zoo-work/archive/pending-delete-20261024/`、`D:/zoo-backups/pending-delete-20261024/`。
- [ ] 主站 `data/companion-updates/`（112MB）是否仍有旧版伴侣从主站更新，待确认后再归档。
- [ ] `workspaces/` 两个大目录提前压缩、`samples/benchmarks/` 精简：未做，按 30 日任务处理。
- [ ] master 上采集器/平台代码移植内测后从 master 删除、共用工具以 master 为准同步内测：与 `wip/beta-2026-10-24` 交织，留待 WIP 拆分评审时一起做。
- [ ] 内测 dist 旧 live-test 页仍有模拟按钮（服务端已不可达）；GameBridge 移除后旧插件用户失去插件式中途恢复，依赖连接凭据路径。

### 验证

- 主站：冒烟 32/32、421/421；全量 357/359 文件（2 全跳过）、4372/4381，0 失败、9 环境跳过（`all-2026-10-25T02-10-18-600Z`）。
- 内测：冒烟 32/32、423/423（`beta/smoke-2026-10-25T02-11-18-317Z`）；全量失败的 40 个文件与 `0d7f23f` 基线相同，均为既有；Agent 150/150、Desktop 601 通过，dotnet 构建 0 错误。

## 2026-10-24 内测 WIP 拆分（`wip/beta-2026-10-24` → 主题分支）

在外置 worktree（`../zoo-work/workspaces/beta-wip-split/wt`）完成，不动线上内测目录与 `data/`；4175/4182 未重启（PID 22252 全程在线）。每个主题都叠在 8fa3104 之上、按依赖顺序排列，门槛为冒烟 32/32 + 全量无新增失败文件（对照 `0d7f23f` 基线的 41 个失败文件）。证据：`../zoo-work/logs/beta-wip-split-20261024/<主题>/`。

| 顺序 | 分支 | 提交 | 内容 | 结果 |
|---|---|---|---|---|
| 1 | `topic/beta-lion-rule` | `a7dd823` | 狮子：生效回合最后一个真实出局者（主站口径）；图鉴卡、表单、教程、三份旧断言测试改为新规则 | 绿；另修复 4 个基线失败 |
| 2 | `topic/beta-test-fixtures` | `92891f6` | 仅测试：首局池、achievementReports、启动快照等旧夹具 | 绿；累计修复 18 个 |
| 3 | `topic/beta-frontend-delivery` | `e60198d`、`970969c` | 赛事 ES 模块、历史/卡牌/教程按需加载、SSE cookie+gzip、静态服务/ETag、release 工具、预览4177；engines 改为 >=26 | 绿；累计修复 19 个 |
| 4 | `topic/beta-collector-carddata` | `369288b` | Core GeneratedRegex、按 build 卡表、Agent.Contracts、服务端语义物化（默认关） | 绿；.NET Collector 306、Agent 150、Desktop 617 等全过 |
| 5 | `topic/beta-event-schema` | `f4feb70` | game_build_observed schema 试点、C#/TS 生成、漂移检测、CI Node 26 | 绿；跨语言契约 passed |
| 6 | `topic/beta-governance` | `8d57773`、`abb8e7f` | CI/ESLint/源码上限/冒烟成本调度/站点监督器（共用工具以主站为准）、内测文档状态 | 绿；lint 0、source 0 项 |
| 7 | `topic/beta-sqlite-cutover`（基于 5） | `b01810a` | 同库 SQLite 27 表、同步 UOW、默认 --no-parser | 绿；**不合入**：合入后下次重启即把生产存储从 PG 切到 SQLite，须停写快照迁移+人工确认 |
| 8 | `topic/beta-account-delegation`（基于 7） | `0feb305` | 账号委托主站、/account-delegation 交接 | 绿；**不合入**：主站一侧在 `wip/main-2026-10-24` 未上线，合入后重启会令内测登录全部失败 |

- [x] 8 个主题均已推送到 origin；合并后的整树与「WIP+主线」整合树逐文件核对，差异只有本轮有意修改（狮子文案、路径、模拟移除、Node 26）及未带入的 `archive-workspaces.ps1`、WIP 版 `windows-launcher` 测试（该测试 WIP 版更差，保持基线）。
- [x] 修正 WIP 中写死 `C:/zoo-work` 的测试/工具（改用 `work-root.mjs`）；本轮早期运行曾在盘符根重建 `C:\zoo-work`（仅本轮测试临时文件 725KB），已移到 `../zoo-work/scratch/c-drive-root-from-wip-split-20261024/`。
- [x] SQLite 原生握手同步移除日志模拟（与 8fa3104 一致）；`formal-sqlite-startup` 测试不再在部署 `data/formal-beta` 下建临时目录。
- [x] 主题 1–6 已合入：`codex/formal-room-companion-beta` 为 `abb8e7f`；本轮起始核对4175/4182服务PID37040、公网303/200。收尾再次验证的原始证据另存，不沿用历史“均未合入”。
- [ ] 主题 7（SQLite）：按 3.1–3.2 用最新停写快照迁移并在隔离副本验证后再合入。
- [ ] 主题 8（账号委托）：主站一侧（`1a2710c`）先合入并上线 4173，完成 fresh 独审后再合入。
- [ ] 剩余 22 个既有失败文件（主要为旧 UI 组）继续分诊。

## 2026-10-25 A–J 首轮执行与停止验收（历史记录，后续以新接续清单为准）

- [x] A 主站备份后由任务恢复：历史PID56912已退出，现PID24148；系统Node26；恢复后冒烟32/32、421/421、0skip；公网首页303、认证状态200；49表计数不变。证据`../zoo-work/logs/optimization/main-restart-20261025.md`，首次文档提交`b38d962`已推送。
- [x] B 旧bench wt与容器残留核查/清理；本轮两个bench worktree和55499容器也已清理。实体依赖、临时PG最终导出及所有SQLite数据保留在外置目录，junction非递归拆除，未删除线上依赖。
- [ ] C 容量门槛通过：**失败，停止**。10/50房均实际执行；50房400认证客户端与400SSE建立。SQLite事件循环周期p99观测11567.89ms，超过50ms；成功上传子集p99 54481.43ms，PG成功子集3809.43ms，但PG亦有336个429及投影积压，不能写完整公平容量通过。100房未跑，10房SSE旧观察器无结论，SQLite完整尾部指标超时。近同步突发相位及所有限制见外置report.md。
- [ ] D 最新备份的55498隔离迁移、完整八账户及运维切线/回退演练：未推进；只读检查了既有中断证据。C的55499迁移准备不代替D验收。
- [ ] E 主题7正式合并/SQLite切线：未执行，前提失败；PG55435保持运行。
- [ ] F 主站账号委托提取、独审、合入与上线：未执行，仍在原wip；master既有CI/Node26/冒烟调度不重复引入。
- [ ] G 主题8合入与上线：未执行。真实账号登录、进房需要本人验证。
- [ ] H beta-wip-split worktree与主题分支清理：未推进，原目录和所有分支保留；全部wip保留。ea60内容已存在`wip/codex-ea60-20261011`，目录等本人决定，不删除。
- [x] I 按实际结果回填总进度、两站CHANGELOG和主站runbook，修正活跃Node24/主站任务未运行说法；没有存储或账号架构上线变化，不把D/E/F/G勾成完成。两仓库仅显式暂存审核文档，提交前核对`git diff --cached --name-only`；提交与推送号见Git及外置checklist。
- [ ] J 22个既有失败文件分诊：低优先级，按C停止条件未推进。

原始基准与独立验收：`../zoo-work/logs/optimization/sqlite-bench-20261025/report.md`及各case JSON/log；旧调试错误单列，不作为通过。原生产服务保持运行；本轮无生产库迁移、无账号/存储业务源码改动。

## 2026-10-25 新接续指令（替代C失败后停止全部的旧边界）

- [x] 紧急阶段1：监督器事件日志、异常非零退出、任务内60秒/最多5次重试与原生设置读回；26项定向测试及独审通过，工具双站同步。主站备份后启用supervisor13044/site54688，重启后冒烟32/32、421/421、0skip；内测冒烟32/32、423/423、0skip；两站公网303/200。beta PG runner的IPC兼容未验，未启用beta任务。
- [x] 阶段2执行：主题7隔离CPU profile、依据热点优化、10/50房重跑及证据保存均完成；容量验收仍失败，不能推进正式切线。
- [x] 2.1 CPU profile实际执行并正常落盘：主题7 `3790be8`、10房80客户端/80SSE、180秒真实节奏；240秒预算截止，1003成功/80失败/1187未尝试，成功子集p99 58894.91ms，尾部metrics超时，不是容量通过。测量期自耗时clone24.760%、formal-companion.load21.263%、formal-automation.canonical13.032%；SSE投影含子调用60.799%，persistRoomTransition仅2.756%。确认主要是重复读投影与完整journal冲突哈希，未把整房JSON比较当成首要原因。证据 `resume-20261025/profiling/2026-10-25T09-13-52-927Z/`；原始cpuprofile正常保存、runner退出0、隔离端口均已释放。180秒结果不与上一轮60秒混同比较。
- [x] 2.2 按profile完成lazy冲突journal哈希、同轮SSE合并及单publication共享只读证据，逐viewer鉴权/隐私独立；105/105定向、82/82集成、36项冻结输入独审验证、冒烟423/423、lint通过。代码`1ba662d`；合并原主题历史后`737df0b`树完全相同，已push主题与wip。180秒10/50复测均failed：10房1669成功/80失败/521未尝试，成功子集p99 24245.57ms；50房4095成功/400失败/6855未尝试，成功子集p99 57839.98ms。窗口内周期日志loop p99分别1088.422ms/22380.806ms；最终metrics超时不可用，不作完整容量通过。50房82次连接拒绝原因未定位，未发现提前退出/致命错误。均正常停止、隔离端口释放；不追加新PG比较、不推进E/F/G。报告`resume-20261025/optimized-bench/report.md`。
- [x] D：最新09:10快照恢复到55498新库，27表count/digest/integrity/FK及target哈希不变通过；迁移产物在4176/4183完成八账户HTTP整链、235新增事实、8登录/握手/流/复核、幂等、隐私及八结果归档。冒烟32/32、423/423、零跳过；正常关闭、生产PID不变。切线/回退手册已写，证据resume-20261025/migration/summary.md与成功run 2026-10-25T09-45-48-652Z-c2d77841。前两次adapter错误假设失败保留，合法bootstrap fallback后通过，未改coverage/phase。
- [x] J：历史22文件逐项分诊完成，详见内测project/records/testing/test-triage.md。本轮全量415文件386通过/7全跳过/22失败，5091测试4978通过/78失败/35跳过，0超时；21份历史仍红，Oracle部署5/5通过，新增附件rename EPERM首轮失败、单独6/6复跑通过，根因未定。全量未绿；证据resume-20261025/triage/summary.json。
- [x] H：两处node_modules junction核对线上目标后非递归拆除，忽略产物移pending-delete，再移除两个拆分worktree并prune。bench数据整体保留并记录路径映射；55498全库导出359866520字节校验后停止并保留容器，55499导出119956679字节后移除。六个已合入topic本地/远端删除，所有wip前后完全一致，主题7/8、scratch及ea60保留。生产PG55435与PID不变；最终主站32/32、421/421，内测32/32、423/423，均零跳过，两站公网303/200。详见resume-20261025/cleanup/report.md。
- [ ] 主题7正式切线：仅优化后容量门槛及D通过后，沿原E流程备份/停写最终快照/迁移/校验/真合并/安装/测试/备份恢复/重启探测/提交push；PG55435保留。
- [ ] F/G：仅第2项通过且主题7切线完成后实施，沿原独审、全量基线、备份、上线、冒烟、公网及真实账号本人验收要求。

本轮过程证据根：`../zoo-work/logs/optimization/resume-20261025/`。一次一个阶段；不改生产库；所有过程产物外置；仅系统Node26。

紧急阶段1证据：`resume-20261025/supervisor/` 下 `fresh-review-directed.log`（26/26）、`main-post-smoke.log`、`beta-smoke.log`、`public-probe.log`、`pre-restart-backup.log`、`main-task-registered.log`。两次原生任务恢复验收均失败（只首次exit23），据此增加任务内重试；真实隔离任务 `scheduler-retry/f0336f6d0a00483a943828f6e1ae1dd2/report.json` 记录09:08:52.194Z退出23、09:09:52.288Z重跑退出0，间隔60.094秒、最终task result0。原生策略配置存在不算其行为通过。维护正常退出0不重试；等待期间维护标志恢复步骤见runbook。PG55435未改动。
## 2026-10-25 第二轮（quick-code-plan-20261025b）

### 阶段0 · 文档订正 —— 完成
- [x] 接续点两处订正：主站 PID 按实测写为 17948（后台计划任务上次运行 03:09:47），并记录 03:0x 停机为手动关闭控制台窗口、非故障、启动方式不变。提交 `b394212` 已推送。
- 偏差说明：计划书写“PID 改为 26808”，实测 4173/4174 属 17948 且由 `启动赛事.ps1` 控制台实例持有；文档按实测值与来源记录，不采用过期 PID。

### 阶段1 · 推送链路重构与容量门槛 —— 实现完成，门槛未验收
- [x] 伴侣状态常驻内存（按 SQLite 行文本逐字节校验的解析缓存，默认 16 条 / 24MiB，可配置；写方改为解析已校验提交文本，实测 `JSON.parse` 8.11ms 对 `structuredClone` 22.17ms）。
- [x] 共享投影每 revision 只算一次并 `deepFreeze`，viewer 只做自身隐私切片。
- [x] 冲突摘要按 source 增量，3 份真实样本与旧算法逐字节一致（独立复算验证）。
- [x] 房间级 150ms 推送窗口 + 权威 revision 守卫（回滚数据不外推、末次必发、不重复）；`tests/unit/room-publication.test.mjs` 原有用例迁移到新契约，语义断言未减少。
- [x] 证据流：`formalPlayerEvidenceStreams` 由 48 次/revision 降至 18 次（纯 revision 部分 32→2），`formal-target-evidence` 去掉整份重算。
- [x] 全量 400/430 无新增失败（失败集合与既有 22 个一致）、冒烟 32/32·423/423、投影回放 10/10 viewer 逐字段一致（含规范化文本 SHA-256 相同、两侧私有字段均 0）。
- [ ] 容量门槛：10 房事件循环 p99 约 1.7s、上传 p99 39.9s（带 profiler）/事件循环 1.7s（无 profiler，~100s 时），门槛要求 <50ms 与 p99 <1000ms，**均未通过**。用户决定暂停压测，先改代码。
- 停止条件处置：第二轮实现完成后按用户决定不再跑压测，阶段1 记为“实现完成、容量未验收”，跳过阶段2–4。
- 提交：`9863ced`（18 文件 +1882/−90）、`bda0beb`（架构文档）；分支 `topic/beta-projection-refactor` 已推送，**未合入内测主线**。

### 阶段2–4 · SQLite 切线、主站账号委托、内测账号委托 —— 未执行
- 依据阶段1停止条件与用户指示跳过；`topic/beta-sqlite-cutover`（`737df0b`）、`topic/beta-account-delegation`（`0feb305`）、`wip/main-2026-10-24`（`1a2710c`）均保持原状未合入。

### 阶段5 · 修复内测既有失败 —— 21/22 完成，1 项环境耦合
- [x] 按根因分簇修复（不是逐文件打补丁）：VM 夹具漏注入拆分后的 dist 模块 7 个、VM 缺浏览器定时器 2 个、DOM 桩缺 `Element.matches` 1 个、过时规则/教程文案 7 个、CRLF 行尾 2 个、控制台编码 1 个、照主站形状写的过期期望 2 个、悬空名次边界 1 个。
- [x] 纪律核对：被改文件 `assert.` 计数无一减少（3 个增加）；无 skip/todo、无删用例、无恒真断言；`dist/`、`lib/`、`server.mjs` 零改动。
- [x] 修复后：`all 407/415 文件通过（7 全环境跳过）、5055/5091 用例、34 跳过、174.6 秒`；冒烟 32/32·423/423。
- [ ] `tests/integration/windows-launcher.test.mjs` 仍 1 个文件红：夹具依赖闭包已修复，但它需要 `127.0.0.1:4177` 空闲，而内测服务常驻占用；经用户授权短暂停服期间实测 **3/3 通过**，服务重启后仍会因环境红。该文件不在 smoke 清单内。
- [x] 订正 4 处早期分诊结论（`lobby-presets` 归因、`oracle-deployment` 实为 4/5、`reflection-reference` 实为 3 条、`animal-reference-preview` 77→80）；详见内测 `project/records/testing/test-triage.md` 阶段 K。
- 提交：`8328a2f`（23 文件 +250/−43，仅 tests/ 与 docs/）已推送 `topic/beta-test-repairs`，**未合入内测主线**。

### 阶段6 · 收尾
- [x] 移除本轮 worktree：`projection-refactor`、`baseline-737df0b`、`beta-test-repairs`（均确认无 junction）。
- [x] `topic/beta-projection-refactor`、`topic/beta-test-repairs` 已推送保留（未合入，故不删分支）；`wip/*` 未动。
- [x] 压测环境：`zoo-bench-pg` 容器已停止（数据保留在 `workspaces/projection-refactor/data/pg`），4176/4183/4199/55499 无监听残留。
- [x] 内测服务重启（用户授权）：备份 → 释放 4177 验证 → `restart.ps1` 重启为 PID 9448 → 冒烟 32/32 → 公网 303/200；主站 4173 进程未变（17948）。
- 证据根：`../zoo-work/logs/optimization/round-20261025b/stage1`（基线/一致性/profile/决策）与 `stage5`（四组修复、服务操作、全量）。


## 计划 E（2026-10-27返工状态）
内测 ingest-v2 基线已合入`270af81`，R1/R2/R3.1/R3.2返工另有提交。旧C8公网与C9容量报告经审查不符合规格，仅保留为历史失败证据；新的R3.3公网10房完整一局、R4三档容量/指标/离线逐条对拍与同capture恢复尚未完成。旧companion-journal、sqlite-cutover、projection-refactor、reducer-perf分支保留为历史/被E取代，不合并。

## 2026-10-27 文档、构建与分支整理

- [x] 调查其余十条分支；保留分支，将实际缺失、等效内容、退役内容和门槛写入[尽快合并队列](../../docs/branches/merge-queue.md)。只调查，不在目录整理中执行功能合并。
- [x] 构建直接放builds/<目标>，协议入口指向collector/Zoo.exe；未启动应用或停启服务。
- [x] project/docs只保简短现行事实和约定；历史、计划和验收记录归project/records。
- [x] 文档链接、贵重数据与历史快照完整性校验；两站统一冒烟均423/423、0跳过。
- [x] 构建入口指纹复用、完整性、默认测试/签名路径、运行态和失败恢复mock专项通过；真实包门控验证未运行，不计通过。
- [x] 审核并推送主站6aaaa87、内测3b8257c；两条临时任务分支已清理。
- [ ] 两个临时worktree的依赖junction删除被自动安全检查拒绝（blocked by policy）；已转detached保留，未递归删除共享依赖。

旧计划E“不合并旧分支”仍禁止整条恢复旧架构；用户追加要求以新队列尽快提取有效差异，并逐项核销已等效内容。

## 2026-10-28 对局实时信息后续（live-roster-followups）

执行计划：内测 `project/records/plans/live-roster-followups-20261028.md`；范围为A/B/C及新增实测反馈E的实现、测试、内测生效与验收，D仅记录不实现。以下是唯一任务状态，计划文件仅回填分节验收说明。

- [x] A：选择心跳接入 presence/resolve-capture/逐观看者投影，覆盖清除、隐私、SSE；新类别、卡目录、教程和演示同步；定向测试、ingest、smoke、lint 后提交 push 并生效。
- [x] B：伴侣匹配状态心跳、revision 回显、在线席位的真实投影与事实出现后清除；Agent、presence、网关及 UI 定向测试；提交 push 并生效。
- [x] C 实现与发布：重建先 IPC shutdownForUpdate 并限时等待，保留强制回退；四组 C# runner 退出0（既有符号链接子夹具跳过另记），ingest/smoke/lint、正式安装包构建与更新源完整性通过。
- [ ] C 真实对局验收：新版从本局开始采集，再在局中更新；确认无新增 authorization_resumed_from_now、ingest ACK增长、网页继续更新。新增现场已确认GAMEPLAY→BACON，不能以Agent陈旧gameActive视作真实局中；等待下一场进行中的对局。
- [x] D：保留积压跨局 capture 混入和生命旧值的已知风险，记录但不实现。
- [x] E1 实测头像：过滤空/选英雄阶段的占位英雄，按回合投影正式英雄并防迟到回退；保留同回合冲突复核。
- [x] E2 实测结束：显式终局边界进入gameOver，能证实的本人最终名次更新行显示，保留完整终局结算门控；HTTP/SSE链路通过。
- [x] E3 实时阶段：waiting_start/matching/connecting/hero_selection/in_game/game_over，稳定since与本局回合，真实投影及四视角演示回归通过。
- [x] E4 字段契约、实测证据、smoke/ingest/lint、提交push与内测部署；另一会话的UI/资产未纳入本轮提交。
- [x] E5 实现：完整HTTP响应共享20秒期限，保留队列/ACK并可重握手；旧路径正文挂起红→绿，已构建发布。
- [ ] E5 真实续传：旧现场ACK4840/第10回合积压，当前无游戏、新包waiting_game/同capture/队列268；按现行gate不做局外补传，等待下一局确认ACK与网页继续更新。
- [x] 完成逐项证据审计与事实/验收文档，源码和记录提交 push；隔离目录清理被自动审批拒绝，原地保留为清理例外。真实场景未勾选。

A网站与源码5911336、B网站与源码23f44c9、入房重报5c61fe3、C674fd87及文件末尾规范1b9e4cc已push。最终ingest143/143、smoke423/423（0skip）、lint绿；四组C# runner为153/645/336/117，Agent/Desktop各一个既有symlink子夹具因权限未验，不计通过。正式伴侣0.1.24/build1793187569202构建一次并发布，安装包57文件、签名应用53文件和全部更新blob校验通过；便携候选门控因保留安装配置失败，未计通过。最终公网首页303/ingest200，签名更新清单200且与本地一致，匿名blob401。详见内测 `project/records/testing/live-roster-followups-20261028.md`；C真局跨更新仍未完成。

E新增反馈提交cef8a6f/ed4a449已push并部署；最新正式伴侣0.1.24/build1793199090161构建一次，完整安装包与公网更新源校验通过。ingest164/164、smoke423/423（0skip）、lint绿，四组C# runner155/645/336/117退出0，既有symlink子夹具未验另记。真实源已消失、LoadingScreen已回BACON；新包未新增authorization_resumed_from_now，仅新增source_missing_after_restart，不能计C通过。用户“正在调整，之后开”，保留C和E5真实验收，证据见内测同名验收记录。

## 2026-10-28 内测伴侣启动登录恢复

- [x] 修复初始化将已记住登录的验证中状态当作未登录；验证成功后直接进入主页，先完成认证后的更新检查。
- [x] 回归覆盖未登录、恢复成功、失效、网络故障与暂停重启；smoke423/423（0skip）、Desktop657、Agent155项runner通过，既有两个symlink子夹具未验另记；真实空数据启动和5个界面场景通过。伴侣0.1.24/build1793251285104已发布，安装包与公网签名清单一致；提交push见Git。详见内测 `project/records/testing/companion-startup-login-20261028.md`。
