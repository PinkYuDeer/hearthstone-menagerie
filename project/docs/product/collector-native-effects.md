# 采集器原生关键词显示

2026-10-19：用户已确认潜行、风怒、复生与圣盾的最终效果。渲染用于独立采集器服务，入口为 `dist/live-dev.html` 与 `dist/collector-render-preview.html`，共用 `collector-card-renderer.js`、`battlegrounds-native-effects.js`、`native-keyword-renderer.js` 和 `live-dev.css`。

## 最终行为

- 肖像／嘲讽 → 潜行 → 随从边框／传说装饰 → 复生 → 金色前景花饰。金框主体仍在复生下方。
- 攻血底板与数字保留独立 DOM；普通及强化圣盾使用上层透明画布，覆盖底板与数字。两层画布共用一个 WebGL 引擎。
- 复生采用原版 17 片网格与 7 秒曲线；保留中段裂纹、肖像、边缘亮暗变化，取消按图片轮廓二次拉伸。
- 新挂载的动画从初始姿态开始；暂停、离开视野、隐藏页面的时间不计入动画。普通风怒仍用原版 Clamp、2.6／3 秒双曲线与第二卷曲的 0.2 秒延迟；超级风怒保留此前用户确认的较快呈现。
- 完整手牌通过重叠 PNG 的透明边距进一步收紧，随从、法术及两者相邻时均使用桌面 24px、窄屏 8px；桌面十张、窄屏每行五张。下方当前攻血按牌宽的 18% 上移到透明下边距中，保留完整牌面与原图攻血。

## 原版依据与原因

本地客户端为 `C:\Program Files (x86)\Hearthstone\Data\Win`。研究导出位于未纳入版本控制的 `outputs/keyword-assets-research/`，不是公开的游戏源码仓库；依据包括原版 mesh、prefab 状态、shader 反汇编与 AnimationClip。

复生旧导出通过 UnityPy OBJ 恢复 X 坐标，却没有恢复 OBJ 已翻转的三角索引，导致内外表面错误参与混色。`tools/native-effects/update-source-state.py` 改为直接读取 MeshHandler 的原始索引、顶点、法线和 UV；保持原版旋转，恢复背面剔除与 +Y 摄像机方向。保留 Interior 原版逆 Fresnel，移除历史人工 20% 透明度调整。网格和边框使用相同 actor 坐标，不再应用 `web_projection` 拟合。

潜行位置和缩放采用原版 FSM 的常规随从状态，普通与金色使用同一状态；边框在其后单独合成，避免被烟雾覆盖。

金色花饰来自 `Card_InPlay_Ally_Portrait_Premium_mesh`（`-5207193925168771455`）submesh 1。`bake-gold-ornaments.py` 选取原生世界 Y 深度超过 0.14 的完整连通岛，再用完整框与肖像的深度裁决可见区域，保留 15 岛、1652 个三角形。输出为 800×900，与完整金框逐像素配准；未变形或手绘。两个位于后方的小卷叶仍归底图。

shader 对照包括 `Hero_Additive_AdditiveFresnelScroll`、其 Inverse 版本、`Hero_AddMultiply_AddMultiplyFXRotation` 与 `Hero_Unlit_Unlit_Transparent2uvScrollMaskScroll`，位于 `shader-audit-2026-10-19`、`card-frame-audit-2026-10-19`。原版来源摘要写入 `native-keywords.json` 的 `source_state_restoration`。

## 后备与运行

2026-10-20 修复：新增手牌锁链时遗漏了独立测试服务的公开资源清单。锁链 PNG／WebP 及三张源纹理返回 `ACCOUNT_REQUIRED`，共享引擎因纹理加载失败而整体退回后备图，强化圣盾因此失去原有实时光环和裂纹变化。现已明确放行这五个只读资源，保留其余账户和房间校验。强化圣盾仍采用原有独立 CommonFX 光环与两级裂纹动画。

本次在预览与观测台验证恢复，普通／金色、普通圣盾／强化完整／一层裂纹／两层裂纹均分别采样，包含透明上层画布实际播放检查；扩充 `verify-browser.js` 以检出状态相同或动画不前进。94 项回归通过，预览 109 个图片元素无坏图，所有 63 个唯一同源图片／纹理请求成功；逐帧检查 1264 帧无 WebGL 错误。记录位于 `outputs/collector-shield-20261020/`。

不支持 WebGL2、上下文丢失、加载失败时恢复完整 DOM 与 PNG／WebP。潜行置于边框下，复生在框上，金色前景花饰及圣盾层级与 GPU 一致。后备图采用 250×275 分辨率、100ms 采样；复生覆盖 7 秒，风怒保留各卷曲周期。multiply 阴影转为带覆盖率的黑色 source-over，便于透明 PNG 使用；这是与实时目标混色的近似。

复现脚本：

1. `py -3.12 tools/native-effects/update-source-state.py --check` 检查原版源状态。
2. `py -3.12 tools/native-effects/bake-gold-ornaments.py` 生成前景花饰，需 Pillow、NumPy 和本地研究导出。
3. 在独立预览页打开 agent-browser 的 `collector-fx` 会话，执行 `tools/native-effects/bake-fallbacks.ps1` 导出 332 帧。
4. `py -3.12 tools/native-effects/publish-fallbacks.py` 编码 PNG／WebP，需 Pillow。研究依赖可通过临时 `PYTHONPATH=outputs/keyword-assets-research/client-effects/python-deps` 使用。
5. 将 `verify-browser.js` 用 `agent-browser eval -b` 执行，生成逐时刻检查与普通／金色联系表。PowerShell 使用 Base64 参数，避免 stdin 丢失脚本结果。

## 验证与适用范围

- 272 项相关 Web 与演示教程回归通过，覆盖共享 DOM、层级、原版索引方向、出生时刻、暂停／隐藏、强化圣盾、加载失败和释放，以及匿名资源访问。
- 浏览器普通／金色 × 潜行／风怒／复生／组合，在 0–7.8 秒检查 632 帧，无 WebGL 错误；核对圣盾 z22 高于底板 z20、数字 z21。
- 预览 54 个样例、观测台 41 个样例复用正式采集器控件，独立模拟数据不写账户或房间。
- 正式网站选手教程、裁判教程、自动演示与四个对局视角未引用该采集器控件或样式；本轮布局不适用于这些视角。另运行现有演示／教程回归，检查共享页面未受影响。
- 检查清单：`project/docs/archive/2026-10/collector-render-checklist.md`。浏览器截图、源核验、后备 SHA256 和测试日志位于 `outputs/collector-fx-20261019/`。

保真边界：网页使用源几何、纹理、shader 计算与动画重建；投影采用现有正交注册，未宣称逐像素重现游戏的透视摄像机、场景光照与色彩处理。后备图采样与透明混色存在上述近似。


## 时空扭曲随从（2026-10-19）

时空扭曲仅依据当前 `BACON_TIMEWARPED`/数字GameTag `4503` 或 `keywordFlags` bit15（`8000`）；卡名、普通mechanics和 `HAS_TIMEWARPED_TAVERN_ALT_TEXT` 不触发。客户端 TagVisualConfiguration 将4503添加/移除路由到 SpellType.TIMEWARPED=306，对应 `BaconFX_TimewarpTavern_Minion_Idle`；真实日志中的 `BG34_Giant_590` 与固定版本254477卡表的 `battlegroundsTimewarpCard` 可交叉核验。

共享运行时重建原版五个循环发射器、640三角形沙粒网格、九张纹理和四个匹配的CommonFX编译变体。普通与金色使用同一源效果；场上卡牌仍共用单引擎、暂停、可见性和降级逻辑。减少动态效果选取1.1秒可见姿态。PNG与六秒WebP由同一渲染器离线GLES生成；对应导出/编码脚本为 `tools/native-effects/update-timewarp.py` 与 `publish-timewarp-fallbacks.py`，需保留本地研究导出与原客户端读取条件。

边界：Web随机序列不同于Unity，未重放NoiseModule扰动、完整Intro/Outro与移除爆散，后备包含100ms采样/WebP压缩/循环接点。当前aura仅覆盖场上随从，手牌继续采用完整牌面。来源、素材哈希、离线11个program/61帧验证与检查清单见 `outputs/timewarp-2026-10-19/`；原生效果回归15/15通过，浏览器与整个观测台验收由主任务完成。

## 锁定手牌（2026-10-20）

实装客户端 `TagVisualConfiguration` 将 `UNPLAYABLE_VISUALS`/2798 作为手牌状态路由到 SpellType229：添加触发 Birth1，移除触发 Death5。预制体为 `Card_Hand_LiterallyUnplayable.prefab:22035f1a229bd63479d0e060cbca2120`。实际日志已发现 HAND 随从同时具有 `LITERALLY_UNPLAYABLE` 和 `UNPLAYABLE_VISUALS`；只有后者或紧凑 bit16 (`10000`) 触发网页锁链。费用不足、卡牌文字、卡名和前者单独存在均不作为锁定证据。

`update-locked-hand.py` 导出三段原始 Chain_Mesh、原始变换、UV、纹理、Birth/Death曲线及FX/CommonFX对应DXBC变体391/1496。`bake-locked-hand.mjs` 在隔离无登录浏览器中使用共享原生渲染器采样；`publish-locked-hand.py` 编码为50KB静态PNG和约3.86MB的240帧WebP（24fps、10秒滚动周期）。2026-10-20 将原8fps改为24fps，与其他原生动画一致；41／42ms帧时长合计严格为10000ms，保持原有滚动速度。静态／动态资源统一更新缓存版本到 `20261020-2`。共享CSS将锁链整体下移牌面高度的5%，普通随从与法术、桌面与窄屏采用同一比例。网页按缓存资源加载，不随事件传图片；手牌不增加WebGL上下文或JavaScript逐帧定时器。隐藏、离屏、暂停、减少动态效果时切回静态图。

两个开发预览与实际手牌均复用 `ZooCardRenderer.entityCards`。锁定与解除参与阵容内容签名，即使实体ID、攻血和位置未变也更新锁链，不把无关到达时间作为重启动画的理由。来源与文件SHA见 `dist/assets/battlegrounds/hand-lock-registration.json`；标签路由、目标导出及截图在 `outputs/locked-hand-2026-10-20/`。预览截图通过 `bake-locked-hand.mjs <playwright模块路径> --verify` 生成，不操作用户桌面。

保真边界：沿用正交手牌投影注册，展示源Birth稳定状态及原材质UV滚动，不重放完整出生/解除过渡、粒子和游戏透视摄像机。日志确认解除后即时移除锁链，不靠动画结束决定游戏状态。

本次锁链调整验证94项相关回归通过，包含实际WebP帧数和时长、文件SHA、锁定／解除、暂停／继续、离屏／隐藏／减少动态效果。浏览器解码确认240帧、10000000微秒；预览和观测台在1440px／390px宽度验证同比例下移，窄屏无页面横向溢出。证据为 `outputs/locked-hand-2026-10-20/chain-adjustment-*`。正式选手／裁判教程和四个演示视角未引用此采集器组件，本轮不适用。

用户提供的控制台堆栈来自Pagetual注入脚本；其加载提示包含内联style，可能与本站 `style-src 'self'` 冲突，缺少错误首行不能确证具体拦截项。按[Pagetual官方菜单说明](https://pagetual.hoothin.com/usage.html#the-command-menu)，可对 `127.0.0.1:4175` 选择“Disable on this site”。页面规则停用检查晚于加载提示创建，不能保证用站点脚本避免初始化报错，因此未加入无效覆盖或放宽CSP。无扩展浏览器中的预览控制台和页面错误均为空；`LanguageDetector` 行是Edge功能提示，仓库没有此API调用。
