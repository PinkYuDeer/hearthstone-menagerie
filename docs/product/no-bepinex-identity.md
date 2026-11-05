# 普通安装的身份采集

- 玩家无需安装 BepInEx 或 HDT。Power、Bob、Zone 是标准日志来源。
- Zone 的实际 playerId 与 GameAccountId 必须精确对应；Hi/Lo 使用十进制字符串。Power 的本机声明作为严格账号锚点。
- Bnet AccountId 与 GameAccountId 分属不同命名空间；实体 `game=id` 不能作为共享对局 UUID。
- 日志不能保证提供八个完整 BattleTag。不得根据昵称、英雄、席位或账号数值生成 `#数字` 后缀。
- IdentityBridge 以外部只读进程运行，仅使用 query/read 权限；超时为 10 秒，失败不得阻塞日志采集。
- 炉石进程是 x64；HearthMirror 与 Scry 必须使用匹配的 x64 版本，管理员权限不能使 x86 库兼容 x64 进程。
- 用户允许先随包使用 x64 HearthMirror 32.4.2 与 x64 untapped-scry-dotnet，再用自有读取器替换。分发许可须逐项确认，不得标记为已确认。
- 参考来源登记在 `config/lib.json`，实际构建依赖由 `collect-vendor.mjs` 固定到 `data/vendor/identity/`，包含所需 VC++ 运行库；x64 与旧 x86 组分开校验，不得混入构建。
- 组队名单在开局前读取。没有完整 BattleTag 时使用游戏内名称，不补造后缀；双打分数只向裁判展示。
- 外部名单须与同局实际 playerId、GameAccountId 精确匹配，并保留新鲜度、日志追赶、UUID 和账号冲突校验。
- 不得放宽 `account_anchor_missing`，不得以唯一英雄兜底绕过账号锚点。
- 内置适配器须通过目标游戏版本验证；不得要求普通玩家提供 HDT 安装目录。
- 他人对战只来自身份桥读取的排行榜战斗列表（`public_combat_memory`）。旧 `public_combat_history` 的来源 GameBridge/HsMod 已移除。

组队名单协议见 [ingest-v2 架构](../architecture/ingest-v2.md)，用户决定见 [用户约定](../governance/user-agreements.md)。
