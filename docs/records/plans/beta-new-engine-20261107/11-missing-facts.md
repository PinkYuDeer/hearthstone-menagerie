# 阶段 11 采集规划与缺失事实

目标：
- 自动化规划器改用新引擎；
- 证据依赖表由动物与事实定义推导；
- 铸币上限、终局护甲进入事实池；
- 用真实采集数据回放检查规则结果。

## 前置

- [ ] 阶段 10 已完成。

## 任务

- [ ] **任务 1. 自动化规划器**
  - 改动范围：`src/main/server/engine/formal/formal-animal-automation.mjs`、`formal-automation.mjs`（阶段 08 若已删除，本任务只做核对）及其调用方。
  - 先用 `git grep` 列出全部调用方（演示、补录等）。能改用新引擎的就改；没有调用方的删除，提交说明写明恢复用的提交号。
  - 阶段 08 遗留（2026-11-09）：`formal/` 已在阶段 08 删除，本任务改为核对。另外恢复“河豚引爆后伴侣停止上传”的提示：`a8db2f7f` 去掉了 `ingest-authority.mjs` 里读旧缓存的 `uploadRequired:false`/`pufferfish_finished`，改由推导给出“本局已终局、不再需要上传”的投影，补测试（河豚引爆后伴侣收到停止上传；未引爆时照常上传）。补充范围：`src/main/server/ingest/integration/ingest-authority.mjs`、`ingest/service/gateway.mjs`。
  - 提交：`refactor(rules): 自动化规划器改用新引擎`。

- [ ] **任务 2. 依赖表由定义推导**
  - 改动范围：`src/main/server/ingest/service/evidence-rules.mjs`；对应测试。
  - `ANIMAL_RULE_DEPENDENCIES` 改为从各动物的 `uses` 和事实文件的 `sources.ingest`（`claimKinds`、`sections`、`boundary`、`visibility`）推导。
  - 先写一条测试，断言推导结果与现有手写表一致。有差异逐条核对：定义错就改定义，手写表错就在提交说明里写明。测试通过后删除手写表。
  - 提交：`refactor(ingest): 证据依赖表由定义推导`。

- [ ] **任务 3. 铸币上限进事实池**
  - 改动范围：新增 `rules/facts/coin-cap.mjs`；`src/main/server/ingest/integration/ingest-coin-cap.mjs`；成就模块；对应测试。
  - 现在的链路是 `ingest-coin-cap.mjs` → 房间报告 → 成就。新事实文件按 README 第 4 节第 1 条写：定义、时间点、读取、自动来源、人工入口。
  - 成就改为从事实池读取；删除旧链路。测试：自动采集、人工登记、人工优先。
  - 提交：`feat(rules): 铸币上限进入事实池`。

- [ ] **任务 4. 终局护甲自动采集**
  - 用户已决定要做（README 第 4 节第 14 条）。
  - 改动范围：`src/main/companion/` 中采集战斗结果的部分；`src/main/server/ingest/` 中对应的证据接纳；`rules/facts/armor-terminal.mjs`；对应测试（伴侣用合成日志）。
    1. 伴侣在战斗结果之后采集持久英雄的绝对护甲值，与战果关联。不能用开场护甲减损失，也不能借用下一回合招募时的值；
    2. 服务端新增对应的自动来源，接入 `rules/facts/armor-terminal.mjs`；
    3. 隔离验证：在测试目录安装新伴侣，完成一次上传；
    4. 本阶段不发布。新版伴侣在阶段 17 第三轮发布到 beta 线上更新源。
  - 提交：`feat(companion): 终局护甲自动采集`（伴侣与服务端可以分两个提交）。

- [ ] **任务 5. 回放检查**
  - 改动范围：新增只读脚本 `scripts/dev/rules/replay-check.mjs`。
  - 回放 `data/raw/` 中的真实采集数据，把每局的事实与规则结果汇总输出到 `logs/rules/replay/`。它是检查脚本，不是测试。
  - 按图鉴与 README 第 4 节核对汇总：规则结果错就修新引擎（先写复现测试）；判断不了的按 README 第 8 节第 2 条报告。
  - 提交：`chore(dev): 真实采集回放检查`。

- [ ] **任务 6. 局后核对指纹只看依赖**（编排者 2026-11-11 追加，来自阶段 09 走查）
  - 现状：`rules/adapters/coverage-records.mjs` 的 `coverageFingerprint` 把全部通用事实、全部采集事实池、全部声明都算进指纹，所以登记任何一条无关事实，已提交的公鸡、蜘蛛局后核对都会失效，要重新提交。演示裁判为此只能先结清核对再补事实；真人裁判在无伴侣整局里会反复遇到。
  - 改为只看这条核对依赖的事实种类，依赖由任务 2 的推导结果给出。先写两条测试：登记无关事实后核对仍然有效；改动相关事实（击杀、出局回合、终局、名次）后核对失效。
  - `ingest/combat/combat-coverage-state.mjs` 里有一份同名的 `coverageFingerprint`，确认没有调用方后删除，只留一份。
  - 提交：`fix(engine): 局后核对指纹只看依赖`。

## 验收

- [ ] 规划器调用方都已改用新引擎或删除；手写依赖表已删除。
- [ ] 铸币上限从事实池读取；终局护甲自动采集已完成并通过隔离验证；回放检查已运行。
- [ ] 全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
