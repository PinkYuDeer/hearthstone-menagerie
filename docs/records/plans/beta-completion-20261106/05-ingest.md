# 阶段 05 采集证据统一入口

目标：
- 伴侣上传的证据只走一个入口进入事实池，规则判断全部由新引擎完成；
- 证据依赖表由动物与事实定义推导；
- 铸币上限、终局护甲进入事实池。

## 前置

- [ ] 阶段 04 已完成。

## 步骤

- [ ] **1. 先补采集测试**（改代码之前）
  - ingest-v2 上传契约：鉴权失败、重复上传（幂等）、乱序到达、非法载荷被拒绝，各一条测试。
  - `src/main/server/ingest/service/evidence-rules.mjs` 的 `ANIMAL_RULE_DEPENDENCIES` 中的每只动物，各一条“证据 → 事实 → 规则结果”的测试。
  - 只用合成夹具，真实日志不进 Git。
  - 条目加进 `docs/testing/key-behaviours.md` 的“采集”一节，同类合并，最多 30 条。

- [ ] **2. 证据适配**
  - 下面这些函数中，“证据接纳 / 账本 / 人工所有权”的部分留在原 `ingest-*` 模块；“谁违规、谁是目标、是否触发”这类规则判断，改由新引擎从事实池推导：`applyIngestPangolinEvidence`、`applyIngestTavernUpgradeEvidence`、`applyIngestOpeningEvidence`、`applyIngestSettlementEvidence`、`applyIngestHawkEvidence`、`applyIngestLionEvidence`、`applyIngestCombatEvidence`。
  - 自动（`ingest_auto`）与人工（`human`）所有权的语义不变；人工记录不能被自动证据覆盖。
  - 每个函数单独提交。

- [ ] **3. 单一入口**
  - 新增 `engine.reconcileRules(roomId, snapshot)`，取代 `src/main/server/server.mjs` 中三处重复的调用序列（约在第 1195、1293、1861 行，每处依次调用 `applyIngestFactEvidence` 和 7–8 个 `applyIngest*`）。
  - 仍在同一个 SQLite 事务内提交房间、事件应用记录、消费游标和私密证据，提交后再发布。

- [ ] **4. 自动化 planner**
  - `src/main/server/engine/formal/formal-animal-automation.mjs`、`formal-automation.mjs`：先用 `git grep` 列出全部调用方（演示、补录等），写进阶段记录。
  - 能改用新引擎的就改用；没有调用方的删除。删除前在记录中写明恢复路径（Git 提交号）。

- [ ] **5. 依赖表由定义推导**
  - `ANIMAL_RULE_DEPENDENCIES` 改为从各动物的 `uses` 和事实文件的 `sources.ingest`（`claimKinds`、`sections`、`boundary`、`visibility`）推导。
  - 先写一条测试，断言推导结果与现有手写表一致。有差异就逐条核对：定义错就改定义，手写表错就在记录中说明。
  - 测试通过后删除手写表。

- [ ] **6. 铸币上限进事实池**
  - 现在的链路是 `src/main/server/ingest/integration/ingest-coin-cap.mjs` → 房间报告 → 成就。
  - 新增事实文件 `rules/facts/coin-cap.mjs`（按 README 第 4 节第 1 条：定义、时间点、读取、自动来源、人工入口写在一个文件里）。
  - 成就改为从事实池读取；删除旧链路。
  - 补测试：自动采集、人工登记、人工优先。

- [ ] **7. 终局护甲自动采集**
  - 先问用户：是否同意开发，并在之后发布新版伴侣。
  - 用户不同意或暂不决定：跳过本步，在记录中写“终局护甲自动采集未做，人工入口可用”。
  - 用户同意：
    1. 伴侣在战斗结果之后采集持久英雄的绝对护甲值，与战果关联。不能用开场护甲减损失，也不能借用下一回合招募时的值。
    2. 服务端新增对应的自动来源，接入 `rules/facts/armor-terminal.mjs`。
    3. 隔离验证：在测试目录安装新伴侣，完成一次上传。
    4. **发布到线上更新源之前再问用户一次。**

- [ ] **8. 回放检查**
  - 新增只读脚本 `scripts/dev/rules/replay-check.mjs`：回放 `data/raw/` 中的真实采集数据，把每局的事实与规则结果汇总输出到 `logs/rules/replay/`。它是检查脚本，不是测试。
  - 按图鉴与 README 第 4 节核对汇总：规则结果错就修新引擎；判断不了的，按 README 第 6 节第 2 条报告用户。

- [ ] **9. 门槛**：全量、冒烟、五项静态检查；独立审核。

- [ ] **10. 收尾**
  - 新建阶段记录 `docs/records/testing/ingest-unified-<日期>.md`，不超过 150 行。
  - push；README 第 3 节中阶段 05 标为完成。

## 验收

- [ ] `server.mjs` 中只剩一个 `reconcileRules` 调用序列。
- [ ] 手写依赖表已删除，推导测试通过。
- [ ] 铸币上限从事实池读取；回放检查已运行，结论写入记录。
- [ ] 终局护甲自动采集已完成，或已写明未做的原因。

## 结果

（阶段结束时填写，不超过 10 行。）
