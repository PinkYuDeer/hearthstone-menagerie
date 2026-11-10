# 阶段 09 页面表单由声明生成

目标：房间页面的技能表单由动物声明生成，页面脚本里不再按动物写分支。

表单字段的说明和提示写在动物文件的 `declare` 里（README 第 4 节第 7 条）。

## 前置

- [ ] 阶段 08b 已完成。

## 任务

- [ ] **任务 1. 页面测试**（先有守护，再改页面）
  - 改动范围：新增 `src/test/web/support/`（DOM 替身）和页面测试；`docs/testing/key-behaviours.md` 新增“页面”一节。
  - 不新增依赖包。DOM 替身只实现被测代码用到的方法。
  - 读 `src/main/web/js/tournament/` 下的 `skill-forms.js`、`combat-registration.js`、`settlement-facts.js`、`rule-facts.js`、`lion-target.js`、`manual-evidence.js`，列出每个会提交载荷的表单：动作名、字段、属于哪只动物或是通用表单。写进“页面”一节，编号以 `W` 开头；同一类表单合并为一条，最多 15 条。
  - 每类表单一条测试：渲染、填入合法值、提交，断言发出的动作名和载荷与预期完全相等。
  - 选手、裁判、观战、上帝四个视角各用一个固定的合成房间渲染一次，断言该看到的字段出现、私密字段不出现。
  - 合成房间不手写：用阶段 08b 的测试存档或演示局的真实状态，经公开投影生成（阶段 08b 分层原则）；代码改动后重新生成。每只动物的表单与提交载荷在这里测（阶段 08b 任务 5 移交）。
  - 预期值取当前代码的实际行为；与图鉴矛盾时，按 README 第 8 节第 2 条停止。
  - 提交：`test(web): 房间表单与视角页面测试`。

- [ ] **任务 2. 表单由声明生成**
  - 改动范围：`src/main/web/js/tournament/skill-forms.js`、`skill-records.js`、`skill-workflow.js`、`skill-dialogs.js`；`room/projection.mjs`（需要时在公开房间里提供声明 schema 的公开投影）。
  - 复杂表单通过 `present.formKey` 指向专用组件，只有 5 个：狮子、猴子、蝮蛇、苍鹰护甲、孔雀。
  - `skill-records.js`、`skill-workflow.js`、`skill-dialogs.js` 改为读取义务投影。
  - 苍鹰、锦鲤等无字段声明的表单和 `beta-test-bots.mjs` 不再发送 `activate`；同时删除阶段 05 在新层为它保留的兼容，以及发送它的测试夹具。
  - 任务 1 的测试保持通过。载荷有变化时必须有依据，按 README 第 4 节第 10 条更新测试。
  - 提交：`refactor(web): 技能表单由声明生成`。

- [ ] **任务 3. 教程与演示页面**
  - 改动范围：`src/main/web/js/tournament/demo-adapter.js`、`src/main/web/js/demo-guide.js`。
  - 同步更新选手教程、裁判教程、自动演示和测试视角；本机用测试机器人房间各走一遍。
  - 提交：`refactor(web): 教程与演示页面跟随声明表单`。

- [ ] **任务 4. 待补证提示与人工入口**（用户 2026-11-09 决定；阶段 08 删除了旧的执行证据、目标冲突复核卡片，由本任务补上提示）
  - 改动范围：`room/public-room.mjs` 或 `room/projection.mjs`（只读投影，不新增记录）；`src/main/web/js/formal-companion.js`、`src/main/web/js/tournament/rule-facts.js`；对应测试。
  - 裁判视图显示“待补证”列表：来自推导结果里需要补证的项，只有裁判可见。每项指向对应的事实登记表单或动物面板，包括执行证据（随从数、升本、黑暗之赐等）、战斗人工范围、首局共生对象（阶段 08 新增的推导项）。
  - 狐狸实际对手：`bind_formal_fox_opponent` 是狐狸的人工入口（只有裁判能用，带生效回合、不能选自己、幽灵等校验），在狐狸表单中加网页发送方。通用事实表单是否还开放 `opponent.actual`，在本任务定，只留一条人工路径。
  - 完成标准：无伴侣的纯手工整局，每一项待补证都能在页面上看到提示并完成登记（端到端测试）；非裁判视角看不到列表。
  - 提交：`feat(web): 待补证提示与人工入口`。

## 验收

- [ ] 页面脚本中没有按动物键写的表单分支；专用组件只有 5 个。
- [ ] 页面测试通过；教程与演示能走完；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
