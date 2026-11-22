# 按 build 签名卡表

## 包与信任

- `GET/HEAD /collector/v1/card-data/{build}` 仅接受 1–12 位无前导零正整数；只读取固定 `{build}.json`，不接受客户端 URL 或路径。非法build返回400，其他方法405；有效包支持ETag与304。
- 未配置或未发布返回 404，已发布包校验失败返回 503；此公开接口不使用账号令牌。
- 使用 deployment 中既有 updatePublicKey，RSA-SHA256/PKCS#1 v1.5、至少 2048 位；运行平台与 Agent 不读私钥，不接受网络信任根。
- Agent 必须验证 deployment.serverUrl 与当前服务器 origin 一致。
- 信封含 schemaVersion=1、规范 Base64 payload/signature；签名覆盖解码后的原始 UTF-8 payload 字节，不重新序列化。
- payload 含 product=Zoo Card Data、数字文本 build、1–2147483647 的 revision、ISO issuedAt，以及 metadata/definitions 各自的 Base64 data、bytes、SHA-256。
- 两目录必须具有相同 build、zhCN、固定源 URL、源哈希与 sourceCardCount；每个定义 ID 必须存在于元数据目录。
- 上限为信封 4MiB、payload 3MiB、单目录 2MiB、100000 卡牌 ID、10000 效果定义；拒绝重复 ID、不完整目录及越界字段。

## 发布

- 从同一份核验 SHA-256 的完整 cards.json 同时生成两目录，源卡数不得少于 30000，不修改内嵌目录。
- `scripts/companion/publish-card-data.mjs` 显式指定 build、递增 revision、输入、源哈希、外置输出目录及匹配已安装信任根的 trust-file。
- 缺少既有签名私钥即失败，不生成替代密钥；生成、验签和 revision 检查通过后才原子替换包。
- 平台从 `ZOO_CARD_DATA_DIRECTORY`、`ZOO_CARD_DATA_TRUST_FILE` 读取配置；同目录新包重新读取验签，配置修改按授权流程重启。
- 本分支的内测服务（`scripts/server/run.mjs`）默认读取 `run/companion/card-data/` 与 `run/companion/app/deployment.json`，上述环境变量可覆盖。当前正式内测文件夹仍运行旧分支，保留 `data/formal-beta/card-data` 与 `release/companion/app/deployment.json`；服务阶段迁移前不移动在用内容。
- 禁止 revision 回退及同 revision 不同载荷；错误数据用更高 revision 修正，保留前份公开签名包供审计。

## 采集与缓存

- 仅使用实际观察的 game_build_observed；header 换行处让出解析，下载在控制锁外执行，不阻塞状态、停止或退出。
- 下载总时限 4 秒，响应有界，不跟随重定向。缓存按服务器与信任根摘要隔离，保存原始签名信封，重启重新验签。
- 缓存保护已验证 revision 高水位；验签后原子写盘，再检查 collector、build、服务器与停止令牌，一次性注册不可变整包。
- 单次 Core 解析 scope 固定一个整包快照，不分开替换元数据与效果定义。
- 最多保留 8 个已安装 build 与 128 个 revision 高水位；缓存、信任文件及父目录拒绝重解析点，Windows 读取拒绝硬链接。
- 下载失败继续日志采集并保留内嵌目录，catalogVersionStatus 如实报告，不将旧目录标成匹配新 build。
- IPC 的可选 cardData 仅报告状态，不含账号、私密路径或密钥。
- 日志 CARDRACE、TECH_LEVEL 优先；费用与出售价值只取日志。孔雀的非空开场种族已使用服务端验签且完全匹配build的目录；未知日志primary不回退成静态种族，客户端自报目录元数据不授予权威。

## 服务端规则目录

- `createVerifiedCardCatalogRegistry.prepare(builds)` 从固定私密快照中的实际build观察与开场元数据选择待验签build；上传的目录声明不能替代实际build依据。
- 准备时的文件读取与验签在房间队列外执行；领域事务只读取固定、深冻结的目录视图。依赖含build、revision、payloadSha256与sourceSha256。
- 文件首次发布、revision变化或签名失效可在无新采集事件时触发缓存快照重评；失效目录不得继续提供旧种族。重复空闲消费保持稳定。
- 当前结论变化先进入裁判复核；领域、报告分数、安全显示与待证据项同事务提交，SQL失败后重试不得漏用已准备的新目录。
