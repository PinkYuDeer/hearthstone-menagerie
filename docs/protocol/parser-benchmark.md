# 解析基准与事件 schema

## 解析基准

- 使用 Zoo.Collector.Replay 的 `--benchmark`，复用 `build/` 中输入匹配的完整构建，不为前后比较复制构建目录。
- 输入身份固定为原文件 SHA-256；按真实 UTF-8、CRLF 与末尾无换行计算偏移，再预解码。
- 基准观察时间固定为 `2000-01-01T00:00:00Z`，不读取身份文件，不事后改写事件或删除时间字段。
- 普通回放保留实际观察时间、来源路径与身份参数。
- 完整事件流使用 LF、无 BOM 的 events.jsonl；比较器逐字节检查并报告首处差异，不一致退出 2。
- benchmark.json 记录输入/输出哈希、字节、行数、事件数、框架及各轮测量；黄金文件与候选输出分开，原始真实日志与可识别事件流只存仓库外。
- 先完整序列化与预热，再以新引擎、预解码输入、计数 sink 测量，每轮前强制 GC。
- 吞吐、CPU 与托管总分配仅代表 Core 解析成本，不含磁盘及序列化，不代表峰值内存或 Agent 上传速度。
- 比较须固定样本、日期、runtime、配置并使用多轮中位数。
- 固定正则使用 GeneratedRegex 单例；字面量分流只能排除原模式不可能匹配的输入，不改变选项、捕获、解析顺序和未知日志处理。

## 事件 schema

- `src/main/server/protocol/events.schema.json` 生成 C# 与 TypeScript 类型及校验器；紧凑编号不得复用或改派。
- 逐项迁移前保留 compact-events-v1 的既有编号及允许集，生成类型存在不代表实时校验已接入。
- 生成校验器允许扩展字段，未知事件返回 undefined。
- `node scripts/dev/protocol/generate-events.mjs --check` 只读检查生成结果，仅允许 checkout 的 CRLF 差异。
- `scripts/dev/protocol/check-event-schema-contract.mjs` 用隔离 Replay 验证 BOM、CRLF、末尾无换行及 C#→TS 契约。
- schema、生成源码、Core/Replay/Agent 必须作为兼容切片修改或回退，不能单独删除旧允许集。
