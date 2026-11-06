# 阶段 08 结算顺序集中声明

目标：技能结算的先后顺序用一张表声明清楚。代码按这张表执行，图鉴构建从这张表生成“结算顺序”页面，用来回答“臭鼬先反弹还是鸳鸯先平分”这类问题。

## 前置

- [ ] 阶段 07 第 4 步（图鉴构建）已完成。

## 现状

顺序分两处写在代码里：

- `src/main/server/engine/rules/kernel/pipeline.mjs` 的 `PIPELINE_STAGES`：名次改写 → 动物效果 → 拦截 → 派生收益 → 裁判修正 → 最终平分 → 执行罚分 → 合计。
- `src/main/server/engine/rules/interactions/registry.mjs` 中拦截的槽位顺序：免疫 → 反弹 → 护甲。最终效果只经过免疫与护甲。

文字说明在 `docs/product/scoring.md`。

## 步骤

- [ ] **1. 新增 `rules/order.mjs`**
  - 用一张表声明全部步骤。每一步写明三件事：
    - 做什么；
    - 参与的能力槽位，例如 `intercept.reflection`、`finalize.share`；
    - 对应图鉴里的哪句话。
  - 表里不写动物名。参与每一步的动物，由动物文件中声明的槽位自动归入。
  - 顺序与现状完全一致。本阶段不改变任何结算结果（README 第 6 节第 5 条）。

- [ ] **2. 代码按表执行**
  - `pipeline.mjs` 的 `PIPELINE_STAGES` 和 `registry.mjs` 的槽位顺序都从 `order.mjs` 读取，不再各自写顺序。
  - 补一条测试：从表中读出的顺序，与改动前的两处常量完全相等。
  - 全量测试保持通过，任何结算结果都不能变。

- [ ] **3. 生成“结算顺序”页面**
  - 在 `scripts/dev/rules/build-web-catalog.mjs` 中同时生成一页“结算顺序”，列出每一步以及当前参与这一步的动物。
  - 房间页面和图鉴页面中需要解释顺序的地方，链接到这一页。
  - `docs/product/scoring.md` 中关于顺序的文字改为引用这一页，删除重复的描述。

- [ ] **4. 相邻步骤的 guard**
  - 每一对相邻、并且会互相影响的步骤，至少有一条 guard，通过公开房间动作驱动。至少包括：
    - 臭鼬反弹与鸳鸯平分（README 第 4 节第 6 条：平分 → 反弹 → 再平分一次）；
    - 乌龟与鸳鸯；
    - 熊与臭鼬；
    - 河豚与臭鼬。
  - 已有 guard 能覆盖的，写明 guard 编号，不重复新增。
  - 条目加进 `docs/testing/key-behaviours.md`。

- [ ] **5. 门槛**
  - 全量、冒烟、五项静态检查；独立审核，审核重点是结算结果没有任何变化。
  - 本机启动一次，打开“结算顺序”页面，确认显示正确。

- [ ] **6. 收尾**
  - 新建阶段记录 `docs/records/testing/settlement-order-<日期>.md`，不超过 80 行。
  - push；README 第 3 节中阶段 08 标为完成。

## 验收

- [ ] 顺序只在 `order.mjs` 中声明一次；`pipeline.mjs` 和 `registry.mjs` 中没有另写的顺序。
- [ ] “结算顺序”页面由构建生成；`scoring.md` 引用它。
- [ ] 相邻步骤的 guard 齐全；结算结果没有变化；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
