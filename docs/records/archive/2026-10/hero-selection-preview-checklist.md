> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 游戏选择实时预览验收与接入

本模块只投影和显示伴侣已观察的英雄、饰品、黑暗之赐选择，不在网页代选。

- [x] 当前正式身份、参与者、会话、网站局号、游戏 UUID 校验。
- [x] 2/4 候选；服务端固定卡表提供名称、原画身份及英雄技能文字。
- [x] hero→power 关系取自已锁定 254477 原始卡表并核对 SHA256；旧编号和皮肤不猜后缀。
- [x] 主人候选仅本人、裁判；旁观者和其他选手拿不到候选。
- [x] 无 UUID 的 ownObservations 仅 authenticated 本人/裁判；仅接收 authority 已校验的 owner 绑定，不能把远端事件映射为他人候选。
- [x] 最终选择显示；乱序、旧会话、换局、冲突与进入招募的屏障测试。
- [x] 英雄重掷 snapshot 更新真实候选，picked 继承最近已观察候选；2 个候选不补成 4 个。
- [x] 通用类别仅 `hero_selection`、`trinket`、`dark_gift_discover`，不显示任意 discover。
- [x] 英雄候选最少 10 秒、饰品/黑暗之赐最少 5 秒，随后结果实际展示 5 秒；不延迟采集/事实上传。
- [x] 共享展示时钟跨轮询、host 重建、页面刷新恢复；sessionStorage 只保存 opaque key 与时间，不保存卡牌数据。
- [x] 跨 recruit/combat 完成已知选择展示；服务端已选 30 秒新鲜度限制，避免第 10 回合重播旧英雄。
- [x] 断连、换局、账号视角变更清理；前端同局内存只保留已确认模型以完成已开始的最短展示。
- [x] 英雄主区域与右侧饰品/黑暗之赐按 categories 分离，共享时钟；onActiveChange 提供右侧占用/恢复信号。
- [x] 前端只写 textContent；原生 details/summary 可用键盘展开。
- [x] 调用正式 ZooCardRenderer.cardPortrait，原画来源、失败退避和正式卡牌一致。
- [x] 四个演示视角的独立模拟模型复用同一个正式控件；不读取真实账户、币或时钟。
- [x] 正式页面主区域与选手右侧已挂接共享 mount；正式演示适配器输出 selectionPreviews。
- [x] 真实 DemoRooms 的 player/judge/auto/test 四视角均有非空候选：pregame 为英雄，playing 同时提供饰品和黑暗之赐示例。
- [x] 真实 DemoRooms 数据经过正式投影、正式选择控件和正式原画 renderer 验证；本人/裁判可见范围、观察身份切换、固定名称/技能、独立资产均通过。
- [x] 选手 playing-start 解释 10/5 秒、详情展开、回炉石选择；裁判在既有 pregame-progress 页获得相同说明及全员核对范围，不增加流程步骤。
- [x] 主 Agent 在独立无头浏览器验收四视角共享控件，1440px、390px 均无横向溢出；真实原画、10/5秒候选与5秒结果、右侧隐藏/恢复和断连清理通过。

## 接入合同与当前落点

1. `lib/formal-companion.mjs` 导入 `projectFormalSelectionPreviews`。在已经验证 account/member 的 `snapshot()` 中，与 rosterStatus 并列返回 `selectionPreviews`（字段名可由主 Agent 决定）：

```js
selectionPreviews: projectFormalSelectionPreviews(room,
  trusted.map(p => ({ ...p, roomId: room.id, roundNumber: room.roundNumber })), {
    viewer: { ...viewer, authenticated: true }, ownObservations, now
  }),
```

`viewer` 必须来自正式会话，不能接收请求体的角色。上式的 ownObservations 必须是现有 authority 的 `ownRosterObservations()` 结果；该结果已经检查当前所选 capture、活跃连接与观测新鲜度。不要直接传 source 或客户端 JSON。

`now` 可传现有 authority 的时间函数（返回 ISO 或毫秒），便于统一新鲜度和确定性测试。完成选择的服务端保留窗口为 30 秒；英雄只跨至第 1 游戏回合，饰品/黑暗之赐只跨当前回合 combat。前端已经接收到的确认模型会在内存完成展示，之后不重播。`projectFormalHeroSelection` 仍保留为仅英雄兼容 API。

2. 正式房间 HTML 加载 `css/hero-selection-preview.css`；在已有 `battlegrounds-card-visuals.js` 之后，加载 `js/collector-card-renderer.js` 与 `js/hero-selection-preview.js`。若已经有共享卡片脚本，不重复加载。确保 CSP 允许现有正式原画资源。

3. 主区域英雄与选手右侧分别提供 host。创建一个跨主 render 持续存在的共享时钟：

```js
const selectionClock = ZooHeroSelectionPreview.createPresentationClock();
let selectionHandles = [];
// 主 render 开始前：只销毁旧 host 的定时器，不清共享时钟。
selectionHandles.forEach(handle => handle.destroy());
// 主 render 完成后：两个区域必须传同一完整模型，按 categories 过滤。
const model = room.formalCompanion?.selectionPreviews;
selectionHandles = [
  ZooHeroSelectionPreview.mount(heroHost, model, {
    viewer, clock: selectionClock, categories: ['hero_selection']
  }),
  ZooHeroSelectionPreview.mount(rightHost, model, {
    viewer, clock: selectionClock, categories: ['trinket', 'dark_gift_discover'],
    placement: 'right',
    onActiveChange(active) { originalRightArea.hidden = active; }
  })
].filter(Boolean);
// 退出/断连/账号切换时：先销毁 host，再清时钟。
selectionHandles.forEach(handle => handle.destroy());
selectionClock.clear();
```

`mount()` 返回 `{ root, active, destroy() }`；root/active 会随候选→结果→收起自动更新。`render()` 是静态 DOM 低层接口，不带最短时间，不应用它直接替代生产 mount。每次轮询传完整模型，包括空数组。断连也可传 `{ ...model, connected: false }`；这会立即清缓存。保留 host 时 mount 保存展开与键盘焦点；外层重建 host 时共享 clock 仍保留展示时间。

模型例：`{ roomId, roundNumber, players: [{ playerId, displayName, category: 'hero_selection', gameRound: 0, choiceId: 1, selectionKey: '64位SHA256', status: 'selected', candidates: [服务端真实卡牌对象], selected: [服务端真实已选对象] }] }`。selectionKey 已包含正式会话和 choice，不能由网页伪造候选。每个卡牌对象提供 `{cardId,name,imageId,text,powers,effects}`。

4. `lib/demo-selection-previews.mjs` 的 `demoSelectionPreviews(room, viewer)` 已经由 `lib/formal-demo-adapter.mjs` 并列输出。真实 DemoRooms 私有 room 没有 `room.demo.selectionExample`，因此不依赖该不可达开关：pregame 提供 4 个英雄，playing 同时提供 2 个饰品及 2 个黑暗之赐。本人模型只包含本人，裁判模型列全部。固定合成会话、观测时间和确认事件只传入生产投影，不进入 engine/domain/capture；再由生产卡表提供正式名称、原画和说明。

5. 自动选手、自动裁判、测试选手、测试裁判都调用上述正式 mount。教学轮换真实 2/4 英雄候选、确认、招募，及饰品/黑暗之赐候选、确认、combat，验证 10/5 秒间隔、5 秒结果、右侧原元素恢复、同一 disclosure/原画和清理行为。专属测试使用独立可注入时间，不等待真实十秒，不操作真实资产。

6. 选手/裁判教程的真实锚点：`[data-hero-selection-preview]`、`.hero-selection-summary`、`.hero-selection-card.is-selected`。`dist/js/demo-guide.js` 的共享文案解释先展开技能，再回游戏完成实际选择。选手复用 playing-start 页；现有裁判生命周期不经过 playing-start，所以在原有 pregame-progress 页同步说明。没有添加教程步骤、自动跳转、计时或替代选择按钮。刷新、动画等待、准备/取消准备继续依赖既有正式控件。

专属模块及前端脚本语法检查通过。主 Agent 最终相关联合回归 277/277，日志 `outputs/no-bep-selection-integration.log`。

演示接入验证：`node --test tests/demo-selection-previews.test.mjs tests/formal-demo-adapter.test.mjs tests/formal-hero-selection.test.mjs tests/ui/hero-selection-preview.test.mjs`，41/41 通过。新增的 5 项测试直接建立真实 DemoRooms，检查四视角三类候选、真实卡牌 DOM/原画来源、隐私/观察身份切换、引擎序列化与刷新币不变、独立房间/换局和两类教程说明。

现有教程相关定向 UI/集成回归通过（playing-start 等待确认、原选手保留、裁判赛前说明和自动进度）。主 Agent 已修复退出片段 fixture，完整 `tests/ui/demo-guide-ui.test.mjs` 106/106。

重抽边界：同 choice 的实际新候选集合重新开始最短展示；普通轮询、候选排序及卡文更新不重计。确认结果不被延迟的旧 offer 反转，浏览器存储仍仅有不透明标记与时间戳。
