# 按游戏版本下发卡牌数据（v1）

更新时间：2026-10-24。此协议补充本地 Core 解析，不改变赛事规则或费用证据边界。

## 包与信任

公开接口为 `GET /collector/v1/card-data/{build}`。`build` 仅接受 1–12 位、不带前导零的正整数文本；服务端只从外置目录读取固定 `{build}.json`，不接受客户端 URL 或文件路径。未配置、未发布返回 404，已发布包验证失败返回 503。账号令牌不参与该接口。

采用伴侣更新已有的信任根：安装目录 `deployment.json` 的 `updatePublicKey.modulus/exponent`。算法与更新通道相同，为 RSA-SHA256、PKCS#1 v1.5；密钥至少 2048 位。运行中的平台与 Agent 不读取签名私钥，不从网络接受新信任根。Agent 还校验 deployment 的 `serverUrl` 与当前服务器 origin 一致。

外层 JSON 字段为 `schemaVersion: 1`、`payload`、`signature`；后两者为标准、规范 Base64。签名覆盖解码后 payload 的原始 UTF-8 字节，不重新序列化后验签。

payload 包含：

- `schemaVersion: 1`、`product: "Zoo Card Data"`、数字文本 `build`。
- 1–2147483647 的整数 `revision`、ISO 8601 `issuedAt`。
- `metadata` 与 `definitions`，各含原始 JSON 字节的 `data`（Base64）、`bytes` 和小写十六进制 `sha256`。

元数据使用现有 schema 2 的分组目录；效果定义沿用现有定义格式。两者必须具有相同的 build、zhCN、固定源 URL、源 SHA-256 和 `sourceCardCount`。每个定义 ID 都必须出现在元数据目录。上限：envelope 4 MiB、payload 3 MiB、单目录 2 MiB、100000 个卡牌 ID、10000 个效果定义。字符串、数组、重复 ID 和目录完整性也必须通过校验。

## 发布

发布工具从一份已核对 SHA-256 的完整 `cards.json` 同时生成两个目录，不修改仓库内嵌目录。源卡数不足 30000 会被拒绝。使用既有签名密钥加载器；缺少既有私钥时失败，不生成密钥。`--trust-file` 必须指向与已安装伴侣相同的公开 deployment 配置，工具会拒绝另一信任根。

```powershell
node tools/battle-collector/publish-card-data.mjs `
  --build <游戏build> --revision <递增整数> `
  --input ..\zoo-work\card-data\cards.json `
  --source-sha256 <已核对的64位SHA256> `
  --output-directory ..\zoo-work\card-data\published `
  --trust-file <已发布伴侣的公开deployment.json>
```

私钥从现有 `ZOO_UPDATE_SIGNING_KEY` 配置加载，也可通过 `--signing-key-file` 指定现有文件；不要将私钥或其内容加入仓库。工具在生成、验签与旧 revision 检查全部通过后，以临时文件原子替换最终包。

平台读取 `ZOO_CARD_DATA_DIRECTORY` 和 `ZOO_CARD_DATA_TRUST_FILE`；也可由应用 options 注入同名 camelCase 设置或公开 `cardDataPublicKey`。修改配置需由维护流程重启进程；同一目录内发布新包后，路由会重新读取并验签，无需重新发布伴侣。平台进程内拒绝已见 revision 的回退及同 revision 不同 payload。

回退错误数据时，使用正确的源数据发布更高 revision；不要降低 revision 或更换信任根。发布前保留前一份公开签名包用于审计。

## Agent、缓存与原子目录

采集器从 Core 的 `game_build_observed` 获取版本，在已消费的 header 换行处让出一次；Host 在控制锁以外下载，因此 getStatus、停止和退出仍可响应。当前局 bootstrap 的直接 Feed 路径同样遵守该边界；没有实际观察到版本 header 时保持未验证，不推测版本。

每次网络下载全程最多 4 秒，不跟随重定向、响应字节有界。默认缓存位于 `%LOCALAPPDATA%\Zoo\card-data\<server和信任根的摘要>\<build>.json`。缓存仍为原始签名 envelope，重启后先重新验签再使用。已验证缓存保护更高 revision；低 revision 或同 revision 不同 payload 的网络结果不会覆盖缓存。校验后先原子写盘，再由 Host 检查当前 collector、build、服务器与停止令牌，最终一次性注册不可变的元数据与定义整包。

Core 的一次解析 scope 固定一个整包快照。注册过程中不会分别替换元数据和效果定义。最多保留 8 个已安装 build；客户端最多保留 128 个本轮 revision 高水位项。缓存、信任文件及其父目录拒绝重解析点，Windows 文件读取还拒绝硬链接。

失败时日志采集继续，原有内嵌目录保留。元数据继续报告 `catalogVersionStatus` 的实际匹配状态；不会将旧目录标为新 build 匹配。IPC 只新增可选 `cardData` 对象（status、build、revision、message、matched），旧字段保持兼容，诊断不含账号、路径或密钥。

日志的 CARDRACE、TECH_LEVEL 优先于目录；动态种族不会拼入静态副种族。COST、INTERACTABLE_OBJECT_COST 和 BACON_SELL_VALUE 始终只来自日志。

## 验证与交付边界

Node 契约入口：`node --test tests/platform/card-data.test.mjs`。Agent 入口：`dotnet run --project tools/zoo-platform/tests/Zoo.Agent.Tests -- --check-card-data`。构建时使用仓库外 `--artifacts-path`，测试日志写入 `..\zoo-work\logs\optimization\`。

`services/platform/card-data.ts` 的服务端 enrichment 目前是独立纯函数，只接受已验证且完全匹配 build 的包，未接入事实入库链。它不能被记为“服务端已补全元数据”。真实游戏更新后的 24 小时恢复、已部署伴侣端到端下载和一周无 Worker 运行仍需单独实测。
