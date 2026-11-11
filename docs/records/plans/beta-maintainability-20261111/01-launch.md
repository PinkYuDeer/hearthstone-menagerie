# 阶段 01 收口与上线

目标：把旧计划停在半路的阶段 10 做完，修掉已知会卡住真人对局的问题，让 beta 重新上线；再做两件给后面铺路的事：留下真实采集数据的回放基线（阶段 05 用），把服务入口拆开（阶段 03–05 都要改它）。

## 任务

- [x] **任务 1. 转换 beta 库**（旧阶段 10 任务 5）
  - 结果：`04693411`。写入 19 行（房间 5、对局历史 14），分数汇总 241.125 与 46 前后相同，其余 43 张表逐行不变，再次 dry-run 为 0。
  - 范围：`data/live/` 的网站库；记录 `docs/records/testing/data-conversion-20261111.md`。
  - 工具 `scripts/maintenance/convert-rooms-latest.mjs` 已写好并在副本上验证过（提交 `f8e6a8ba`、`0111d4a1`）。beta 服务现在是停的。
  - 先确认 `data/live/website.sqlite` 的房间、账号、社区各表行数与验证用的副本一致；不一致就从 `data/live/` 重做副本，再验证一次。
  - dry-run，核对报告与副本结果一致、分数汇总相等，然后 `--apply`。工具会自动快照。再跑一次 dry-run，应为 0 处改动。
  - dry-run 与副本结果不一致：按 README 第 8 节第 1 条停下。
  - 提交：`chore(maintenance): beta 库转换记录`。

- [x] **任务 2. 删掉两处无用的东西**
  - 结果：`411607a2`。`server.mjs` 减 40 行，三个依赖已删；起服务的 8 个测试文件 41 条通过。
  - 范围：`src/main/server/server.mjs`、`package.json`、`package-lock.json`、用到它们的测试。
  - `server.mjs` 的 `persistenceMode: 'legacy'`（JSON 文件持久化）：删除这一支和 `--persistence` 参数，只留 SQLite。
  - `package.json` 里的 `fastify`、`@fastify/multipart`、`pg`：源码里没有任何导入，删除。
  - 提交：`refactor(server): 删除旧持久化方式与无用依赖`。

- [x] **任务 3. 修三个会卡住对局的问题**（各自一个提交，各自先写一条失败的测试）
  - 结果：`c39da00c`、`2bdda90d`、`754ea582` 分别修复指纹、蜘蛛空范围、终局停传；先失败回归 3 条，模块测试 24、42、7 条通过。
  - 范围：下面各条点名的文件和它们的测试。
  - 调整：采集重封印的全量摘要不属于单条事实依赖，指纹忽略 `snapshotDigest/snapshotId`，保留事件身份与事实值。
  - **局后核对动不动就失效**：`rules/adapters/coverage-records.mjs` 的 `coverageFingerprint` 把全部事实都算进指纹，登记任何一条无关事实，已提交的公鸡、蜘蛛核对都要重交。改为只看这条核对依赖的事实种类。测试：登记无关事实后核对仍有效；改动相关事实（击杀、出局回合、终局、名次）后失效。
  - **蜘蛛目标提前出局时对局停在局后**：毒液目标在能力生效前已出局时，核对范围为空，提交不了。图鉴没写清就按 README 第 7 节裁定，然后让核对能完成。
  - **河豚引爆后伴侣仍在上传**：由推导给出“本局已终局，不再需要上传”，伴侣收到后停止。范围：`ingest/integration/ingest-authority.mjs`、`ingest/service/gateway.mjs`。

- [x] **任务 4. 上线**
  - 结果：`527d8c70`，探测 22 项通过；机器人 2 局各 8 条结果、次局 6 禁 8 选，指定动物齐全并触发河豚，用户测试说明已发。
  - `node scripts/release/deploy-server.mjs --restart`，确认 `BETA_RESTART_OK` 和探测全部通过。
  - 启用 beta 的计划任务 `Zoo-Beta-E-Recovery`：只启用，不改触发器、时限和执行身份。主站的计划任务不碰。
  - 删除 `docs/operations/runbook.md` 开头“beta 服务暂停”那一行。
  - 用测试机器人房间在线上完整走两局（第二局有选禁）。动物至少包括：狮子、狐狸、熊、乌龟、臭鼬、鹦鹉复制、上帝共生、鸳鸯、河豚。走不通的先修。
  - 给用户发一份不超过 15 行的测试说明：第一、二轮测什么、怎么反馈。
  - 补充范围：`scripts/server/restart-live.mjs`、`src/test/server/dev/restart-live.test.mjs`，修复复用运行参数时 Windows PowerShell 中文输出解码损坏导致重启失败。
  - 提交：`docs(ops): beta 恢复服务`。

- [x] **任务 5. 真实数据回放基线**
  - 结果：`cbcc9b0d`，65 局两遍逐字相同，43 回放、22 缺输入或不支持、0 失败；719 已知、47448 缺证、3 冲突，模块 12 条通过。
  - 补充范围：`src/test/server/dev/replay-check.test.mjs`，只验证发现、切局、摘要与安全边界；真实日志回放不进全量测试。
  - 范围：新增 `scripts/dev/rules/replay-check.mjs`；输出到 `logs/rules/replay/`。
  - 从 `data/raw/raw-logs/` 的**原始炉石日志**开始（不是从已经上传过的中间格式开始），用现成的无界面 Agent 回放（`scripts/dev/log-feeder/` 已经这样做）把每一局送进采集和事实层，输出每局的事实池摘要：每种事实、每名选手、每个回合读到的值和状态（已知、缺证、冲突）。同样的输入跑两次，输出要逐字相同。
  - 从原始日志开始，是因为阶段 05 会重定协议：中间格式会变，原始日志和最后读出的事实不会变，基线才能一直用。
  - 它是只读的检查脚本，不是测试，不进 `npm test`。
  - 把这次的输出存为基线 `logs/rules/replay/baseline-20261111/`。阶段 05 的每个任务都拿它对照。
  - 浏览一遍基线：明显读错的事实（与原始日志对不上）列出来，能当场修的修（先写复现测试），其余记进阶段 05 的任务 1。
  - 提交：`chore(dev): 真实采集回放检查`。

- [ ] **任务 6. 服务入口拆分**（只搬不改）
  - 结果：演示 `624ef4e3`、社区 `3fe7a54c`、存储 `45e6f835`、成就 `8270f6b9`、身份 `ff7abad7`、伴侣 `dab86301` 均部署且各走通 1 局，模块 4、5、11、8、8、4 条通过。
  - 调整：入口已由任务 2 减至 2054 行；存储拆到 `http/room-store.mjs`，已有账号与更新处理器不造空转发层。
  - 范围：`src/main/server/server.mjs`、`src/main/server/http/`；对应测试。
  - 现状：`server.mjs` 2094 行，`createServer` 一个函数里包着路由、事务、持久化和各模块的装配，63 个导入。后面的阶段 03（持久化）、04（页面打包与公开房间）、05（采集并入）都要改它，先拆开，后面每个阶段只动自己那一个小文件。
  - 拆成三部分：
    - `http/routes/<领域>.mjs`：房间、账号、社区、成就、伴侣与更新、采集转发、演示、静态页面，各自一个文件，只做“解析请求 → 调用 → 回应”；
    - `room-store.mjs`：房间的事务与持久化（`transaction`、`persistRoomTransition`、`persistFullState`）；
    - `server.mjs`：只做装配和启动。
  - 只搬动，不改行为。每搬一个领域一个提交，跑这个领域的测试，部署到 beta 用机器人房间走一局。
  - 提交：`refactor(server): <领域> 路由移出入口`。

## 验收

- [ ] beta 库已转换，分数汇总相等，账号与社区数据不变，再次 dry-run 为 0 改动。
- [ ] 任务 3 的三个问题各有一条测试。
- [ ] beta 在线，机器人房间两局走通，测试说明已发给用户。
- [ ] 回放基线已生成，两次输出相同。
- [ ] `server.mjs` 只做装配和启动。
- [ ] 全量和冒烟跑一次（README 第 4 节第 2 条）；已 push。

## 结果

（阶段结束时填写，不超过 8 行。）
