# 测试冗余核查（阶段 06 任务 4，2026-11-21）

一行一组：`行为 | 各在哪个文件 | 处理`。删之前确认留下的那条断言了同一件事；删后改坏检查的内核阶段仍全部能被发现。

| 行为 | 各在哪个文件 | 处理 |
|---|---|---|
| 每只动物三种来源的最终技能分 | 交互分区 `animal-sources*.test.mjs` 4 个文件 84 条（经房间命令）；各动物测试的 `animal source score <动物>/<来源>`（规则层） | 规则层全留；房间层留 5 只代表（被动、赛前带目标、赛前竞猜、局中带回合、复制）× 3 种来源共 15 条，删 69 条 |
| 测试用的固定种子随机数 | `replay/harness.mjs`、`support/demo-tutorials.mjs`、`support/demo-views.mjs` 各写一份 | 合成 `support/seeded.mjs`，调用处直接导入 |
| 采集用例的一行辅助（`apply`、`capture`、`fact`、`key` 等） | `support/ingest-cases/` 下 17 个文件各写一份 | 不合并：每个文件的默认事实与回合不同，合并后每处都要多传参数，省不到 30 行 |
| 进场通知确认 | `support/room.mjs` 的 `confirmEntryNotices` 与规则分区 `helpers/unit-flow-entry-notices.mjs` | 不合并：前者经房间场景，后者给只有引擎的单元流程，入口不同 |
| 同名 `settle` | `support/room.mjs`（房间结算）与 `web/support/catalog-fixture.mjs`（图鉴样本） | 只是同名，做的事不同，不处理 |

## 其他检查

- 同一测试标题出现在两个文件里：0 组。
- 只断言“不报错”的用例：0 条（全部用例里没有只用 `doesNotThrow` / `doesNotReject` 的）。
- 手写房间形状、直接读房间内部：`check-test-rooms.mjs` 仍通过，例外清单 11 个文件各有原因。
- 性质测试与逐例用例、类型检查已能挡住的逐字段用例、页面里走真实引擎的用例：本轮没有逐文件核对，留给新增或改动对应模块时顺手处理；已知的大组（上表第一行）已处理。
