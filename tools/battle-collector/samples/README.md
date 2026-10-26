# 采集样本库位置

真实对局日志和归档样本属于私人过程数据，不放在仓库里。样本库位于工作区上级目录：

```text
<工作区>/zoo-work/samples/battle-collector/
  index.json            # 每个文件的相对路径、字节数、sha256、修改时间
  collected-games/...   # archive-collected-games 的归档结果（保持原相对路径）
```

`zoo-work` 根目录由 `tools/maintenance/work-root.mjs` 解析，设置 `ZOO_WORK_ROOT` 可以改位置。旧的 samples 归档工具已删除；新的 ingest-v2 归档由 `tools/formal-beta/archive-ingest-v2.mjs` 写入 `$W/corpus/ingest-v2/`，不再写入本目录。
工具都按显式路径读样本，例如：

```powershell
$samples = Join-Path (Resolve-Path ..\zoo-work) 'samples\battle-collector'
dotnet run --project tools\zoo-platform\src\Zoo.Agent -- --fixture-input "$samples\<局>\Power.log" ...
node tools\dev\start-local.mjs --fixture "$samples\<局>\Power.log"
```

`tools/formal-beta/archive-collected-games.mjs` 默认仍写到本目录下受忽略的 `collected-games/`；
归档后请移到样本库并更新 `index.json`。本目录只跟踪本说明和 `collected-games/.gitignore`。
