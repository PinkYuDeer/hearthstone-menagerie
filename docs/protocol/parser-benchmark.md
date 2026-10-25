# Core 解析基准与首个事件生成契约

## 可复现的解析基准

`Zoo.Collector.Replay` 保留原有离线重放，新增独立 `--benchmark` 模式：

```powershell
dotnet build tools/battle-collector/src/Zoo.Collector.Replay/Zoo.Collector.Replay.csproj -c Release --artifacts-path ../zoo-work/builds/parser
dotnet ../zoo-work/builds/parser/bin/Zoo.Collector.Replay/release/Zoo.Collector.Replay.dll ../zoo-work/samples/Power.log --benchmark --iterations 5 --date 2026-10-01 --out ../zoo-work/samples/benchmarks/before
# 修改后用独立构建目录执行，并增加：
# --compare ../zoo-work/samples/benchmarks/before/events.jsonl
```

先读取原始字节，按真实 UTF-8/CRLF/末尾无换行计算偏移，再预解码全部输入。输入身份固定为原文件 SHA256，观察时间固定为 `2000-01-01T00:00:00Z`；不会改写事件字段或事后删除时间字段。基准不读取身份文件。普通重放仍保留原来的实际观察时间、来源路径与身份参数。

完整事件输出单独序列化到 LF、无 BOM 的 `events.jsonl`，覆盖正式事件、回放和诊断事件。比较器流式逐字节比较，报告首个不同字节；不一致返回退出码 2。`benchmark.json` 同时保存源与输出 SHA256、字节数、行数、事件数、框架和每次测量。基准输出目录应独立，避免覆盖旧黄金文件。

测量先完成一次完整事件序列化和一次预热，然后每轮用新引擎、预解码输入和计数 sink；每轮前强制 GC。记录每秒行数、进程 CPU 时间和托管总分配量，排除磁盘读写与 JSON 序列化开销。它代表 Core 解析成本；分配量包含引擎、事件和状态快照，不代表进程峰值内存，也不代表 Agent 上传速度。比较时固定样本、日期、runtime、配置并使用多轮中位数；CPU 时间仍含当前进程运行时活动。

Core 的 63 个固定模式集中为 `CoreRegex.cs` 的 `[GeneratedRegex]` 单例。必要字面量分流只排除原正则不可能匹配的输入，保留原选项、捕获分组、解析顺序和未识别日志。Zone roster 的两个固定 key 分别生成模式。框架仍为 `net8.0`；`CardNameCatalog` 和 DBID/名称映射保留，分类与实体来源仍依赖它们。完整框架、包体与 Contracts 拆分属于后续任务。

2026-10-24 的 3 份真实日志来源、SHA 去重索引和旧/新黄金流在 `../zoo-work/samples/benchmarks/core-parser-20261024/`；原日志和可识别事件流只保留在仓库外。验收记录见 `../zoo-work/logs/optimization/m2-parser-handoff.md`。

## 增量事件 schema

`protocol/events.schema.json` 当前只迁移 `game_build_observed`，保持紧凑协议原编号 36，生成现有 C# `GameBuildObservation` record、`EventKinds` 常量及 TS 类型/校验器。校验器允许扩展字段；未知事件返回 `undefined`。尚未将它接入实时 `validateObservation`，也没有宣称其余事件已经迁移。40 种事件仍以 `compact-events-v1.json` 保持既有编号，逐项迁移前不能删除旧允许集。

```powershell
node tools/protocol/generate-events.mjs
node tools/protocol/generate-events.mjs --check
node --test tests/platform/event-schema.test.mjs
node tools/protocol/check-event-schema-contract.mjs
```

生成器拒绝复用或改派现有编号；`--check` 只读检查，允许 Git checkout 的 CRLF 差异，其他内容漂移失败。C#→TS 契约脚本在外部临时目录构建真实 Replay，解析带 BOM/CRLF/末尾无换行的 build header，再将生成的事件传入 TS 校验。`.github/workflows/event-schema.yml` 执行相同检查；实际 GitHub 运行需提交推送后另验。

回退时将这些源码文件作为同一切片恢复并重新构建 Core/Replay/Agent。schema pilot 没有数据库迁移、线上切换或协议编号变更。
