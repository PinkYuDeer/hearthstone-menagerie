# 阶段 03 页面表单

目标：房间页面的技能表单由动物声明生成，页面脚本里不再按动物写分支。

声明的统一校验、命令只写记录、锦鲤锁定、`animalKey`、删除旧规则分支，都已在阶段 02 的新房间命令层中完成。本阶段只改页面。

**单文件原则**（README 第 4 节第 7 条）：表单字段的说明和提示写在动物文件的 `declare` 里，不在页面脚本中按动物写分支。

## 前置

- [ ] 阶段 02 已完成。

## 步骤

- [ ] **1. 核对阶段 02 的结果**
  - 用 `git grep` 确认下面这些在代码中已不存在，结果写进阶段记录：`normalizePayload`、`validateRequest`、`checkHistory`、`skillUseLimit`、`assertSkillPhase`、`skillStagesFor`、`SCORE_ONLY_ROLES`、`SELF_REGISTERED_ROLES`、`NOTIFY_ALL_ROLE_IDS`、`autoConfirmScoreRequest`、`autoAcceptNotificationRequests`、`applySkill`、`LEGACY_DEFERRED`、`LEGACY_DIRECTED`、`isLegacyArmorReport`。
  - 还有残留：停止并报告，不在本阶段补。

- [ ] **2. 先补页面测试**（本阶段会大改页面，先有守护）
  - 不新增依赖包。用现有页面脚本加一个最小的 DOM 替身（只实现被测代码用到的方法），放在 `src/test/web/support/`。
  - 读 `src/main/web/js/tournament/` 下的 `skill-forms.js`、`combat-registration.js`、`settlement-facts.js`、`rule-facts.js`、`lion-target.js`、`manual-evidence.js`，列出每个会提交载荷的表单：动作名、字段，属于哪只动物或是通用表单。
  - 清单写进 `docs/testing/key-behaviours.md` 的新一节“页面”，编号以 `W` 开头。同一类表单（例如只选一个目标的声明表单）合并为一条，这一节最多 15 条。
  - 每类表单一条测试：渲染表单，填入合法值，提交，断言发出的动作名和载荷与预期完全相等。
  - 选手、裁判、观战、上帝四个视角，各用一个固定的合成房间渲染一次，断言该看到的字段出现、不该看到的私密字段不出现（例如观战看不到私有事实池）。
  - 预期值取当前代码的实际行为；发现与图鉴矛盾时，按 README 第 6 节第 2 条停止并报告。

- [ ] **3. 前端表单由声明生成**
  - `src/main/web/js/tournament/skill-forms.js` 根据声明 schema 的公开投影生成表单。服务端需要在公开房间里提供这份投影时，加在阶段 02 的 `room/projection.mjs` 中。
  - 复杂表单通过 `present.formKey` 指向专用组件，只有这 5 个：狮子、猴子、蝮蛇、苍鹰护甲、孔雀。
  - `skill-records.js`、`skill-workflow.js`、`skill-dialogs.js` 改为读取义务投影。
  - 第 2 步的页面测试必须保持通过。表单载荷有变化时必须有依据，并按 README 第 4 节第 10 条更新测试。

- [ ] **4. 教程与演示页面**
  - 同步更新选手教程、裁判教程、自动演示和测试视角：`src/main/web/js/tournament/demo-adapter.js`、`src/main/web/js/demo-guide.js`，以及服务端仍在使用的 `formal-demo-*.mjs`。
  - 本机用测试机器人房间把选手教程、裁判教程、自动演示各走一遍。

- [ ] **5. 门槛**：全量、冒烟、五项静态检查；独立审核。

- [ ] **6. 收尾**
  - 新建阶段记录 `docs/records/testing/page-forms-<日期>.md`，不超过 100 行。
  - push；README 第 3 节中阶段 03 标为完成。

## 验收

- [ ] 页面脚本中没有按动物键写的表单分支；专用组件只有上面 5 个。
- [ ] 页面测试通过；教程与演示能走完；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
