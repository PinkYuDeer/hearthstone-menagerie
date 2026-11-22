# 新增一种采集事实的步骤

按 2026-11-21 的终局护甲与铸币上限整理。只改三处，每处配一条测试。

## 1. 观察器（伴侣）

- 在 `src/main/companion/Collector/Core/Engine/` 下产生这种事件的追踪器里读原始值，只报观察不下结论；
  每种事件只有一个追踪器（找 `Emit(EventKinds.<事件>)`），数据记录在 `Collector/Core/Models/Models.cs`。
- 测试：`src/test/companion/Observers/` 里用合成日志（`Logs/*.power.txt`）断言新值；
  `dotnet build src/test/companion/CompanionTests.csproj -c Release` 后直接运行生成的 `Zoo.Companion.Tests.exe`。

## 2. 协议表

- `src/main/server/protocol/events.mjs` 给事件加字段（或加事件），然后 `node scripts/dev/protocol/generate-events.mjs`。
- 更新样本 `src/test/contracts/protocol/valid/<事件>.json`，伴侣测试拿它比对字段与类型。
- 存储层按协议表保留字段；新增事件种类时，在 `ingest/storage/observations.mjs` 的 `SNAPSHOT_SECTIONS` 里放进一个列表。

## 3. 事实文件

- `src/main/server/engine/rules/facts/<事实>.mjs`：文件头写取证约束；`automatic.extract` 用
  `provenObservations(room, snapshot, '<快照列表>', 选取函数)`；`sources.ingest.sections` 列出所读列表，登记时对照存储层。
- 自动值的字段与 `manual` 的登记字段一致，裁判登记优先；新事实在 `facts/definitions.mjs` 末尾加一行。
- 测试：用 `#test/server/support/ingest-cases/` 的构造器，测已知、缺证、不可靠三种情况。

## 收尾

- 读这个事实的地方（成就、页面）改从事实池读，不留第二条链路。
- 改了协议表就跑 `npm test`，否则 `npm run test:affected`。
- `dotnet build src/main/companion/Agent/Agent.csproj -c Release` 后独占机器跑
  `node scripts/dev/rules/replay-check.mjs --jobs 8 --repeat 1`，差异逐条判定是不是修正。
