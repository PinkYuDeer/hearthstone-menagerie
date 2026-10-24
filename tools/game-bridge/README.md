# 只读酒馆身份桥

`Zoo.GameBridge.dll` 是独立的 BepInEx 5 插件，不依赖 HsMod。只在正在进行的酒馆战棋对局里，每 250 毫秒枚举 `GameState.GetPlayerInfoMap()`，使用地图的实际玩家编号，按同一条 HsMod 复制 ID 的路径读取：`SharedPlayerInfo.m_gameAccountId` → `BnetPresenceMgr.GetPlayer(gameAccountId)` → `GetBattleTag().GetString()`。它读取当前对局已有的本机缓存，不发网络请求，也不修改游戏状态。

发生变化时及每两秒心跳时，插件原子覆盖 `%LOCALAPPDATA%\Zoo\GameBridge\identity.json`。输出兼容既有 `IdentityObservation`：`battleTag/account/gameUuid/players/source/observedAt/diagnostic/isSpectating`。玩家 `name` 优先为完整标签，同时单独提供 `fullBattleTag`；未获取后缀时该字段为 `null`，保留可用显示名。账户 Hi/Lo 始终为十进制字符串。`gameUuid` 只取实际 `GameEntity.Uuid`，空则为 `null`。本机账号只有明确存在于当前名单且不是观战时才提供。

额外的 `bridgeRunId` 标记插件本次启动，`gameProcessId` 是游戏进程号，`gameInstanceId` 标记本次插件观察到的 GameState/GameEntity 实例，`active` 表示有正在进行的酒馆对局。`gameInstanceId` 不是游戏 UUID。离开对局或正常停止后会清空活动名单；同 UUID 的终局历史可保留最多 120 秒，此时 `active=false`，不能据此绑定新局。进程崩溃后文件会停止心跳。读取端须校验心跳新鲜度，不能单凭文件存在绑定当前游戏。缓存尚未到齐时会明确报告缺失，不能保证首次读取即有 8 个完整标签。

0.1.2 增加固定发布标记 `bridgeBuildId`，以及缺少 UUID、本人账号不在名单、观战等诊断。这个标记不依赖裁剪版运行时缺失的程序集元数据 API。观战时始终不提供 `battleTag/account` 本人身份，即使被观战名单包含相同账号；没有活动名单时仍尽可能报告 `isSpectating`。已有身份字段和来源字符串保持兼容。

伴侣的 `getStatus.bridgeIdentity` 提供安全摘要：文件及快照时间、心跳年龄、是否活动/观战、人数、完整标签数、账号数、是否有共享 UUID/本人账号、插件发布标记和明确的接收或拒绝状态。它不包含玩家名单、完整标签、账号值、UUID 值、文件路径或异常消息。`snapshot_missing` 只说明尚未收到文件；需要结合 `bridgeUpdateStatus/Message` 和 BepInEx 加载日志区分尚未安装、等待游戏退出后更新、尚未加载及插件写入失败。`current` 仅表示磁盘 DLL 校验通过，不代表运行中的游戏已加载它。`snapshot_stale`、`waiting_log_catchup`、`log_game_inactive`、`game_uuid_mismatch`、`account_conflict` 和 `account_anchor_missing` 分别保留原因，不能全部归为“在线”。

读取端继续要求日志新鲜且存在实际玩家编号与账号的对应锚点；相同玩家编号出现冲突账号时拒绝快照。显式 `fullBattleTag` 通过格式验证后可补全短 `name`，不推测后缀。安装或更新运行中的游戏不会热加载插件；必须完全退出炉石后完成安装，再启动炉石。

扫描不等待首轮战斗、回合变化或鼠标悬停：游戏场景和当前酒馆名单可用后即开始读取，缓存到齐的下一次扫描立即更新完整标签。同一局中已经从 presence 确认的完整标签，仅在实际玩家编号与账号 Hi/Lo 都一致时保留，防止短暂缓存缺失把完整标签退回昵称；换局、离开游戏场景、账号变更或名单移除会清除对应关联。

构建与验证（只读取本仓库的已有 DLL，不会寻找或更改游戏安装目录）：

```powershell
powershell -File tools/game-bridge/build.ps1
dotnet run --project tools/game-bridge/tests/Zoo.GameBridge.Tests.csproj -- --plugin tools/game-bridge/artifacts/plugins/Zoo.GameBridge.dll
```

产物为 `tools/game-bridge/artifacts/plugins/Zoo.GameBridge.dll`，可由分发打包步骤复制到 `dist/plugins/`。依赖目录可通过构建脚本的 `GameReferences` / `BepInExReferences` 参数指定。引用 DLL 不随插件复制。

可另行显式传入 `-RuntimeReferences <游戏的Hearthstone_Data/Managed目录>` 及实际 `-BepInExReferences <BepInEx/core目录>`，构建后用 Cecil 对照这些真实程序集核对所有直接类型、方法和字段引用，包括编译器生成的调用。此检查只读文件，不加载或启动游戏，不会自动寻找游戏目录。反射字段与动态缓存内容仍须另行验证。

快照使用固定结构的独立 JSON 编码器，只依赖游戏已有的基础类库。不得使用桌面版 `DataContractJsonSerializer`：实际炉石的裁剪版 `System.Runtime.Serialization.dll` 可能仅含几个 Attribute，没有该序列化器，插件虽然能加载却会在首次写入时抛出 `TypeLoadException`。构建脚本检查真正的 net472 产物及序列化依赖；测试也反射调用这个 DLL 的编码器，覆盖引号、反斜杠、控制字符、Unicode 与代理对、空值、数组、账号精度和 UTF-8 大小限制。孤立的 UTF-16 代理字符规范化为替换字符，避免读取端解码失败。

捕获或写入失败时，BepInEx 日志最多每十秒记录一次异常类型、HRESULT 及最多五层方法名；不输出异常消息、参数、快照内容或文件路径。若看到 `Identity snapshot write failed` 且快照不存在，应先解决发布错误，不能把缺少完整标签归因于对局日志没有提供。

Windows 发布器在同目录写完临时文件并关闭后，用原生 `ReplaceFileW` 替换已有快照、`MoveFileExW` 创建首次快照，读取端始终看到完整旧版或完整新版。它不调用游戏裁剪类库中缺失的 `File.Replace` / `FileStream.Flush(bool)`；读取端需要允许删除共享（现有采集器已设置），短暂文件锁导致的替换失败会保留旧快照并在下一次扫描重试。UTC 心跳使用带格式提供者的受支持 `DateTimeOffset.ToString` 重载；诊断使用受支持的 `StackTrace.FrameCount` / `GetFrame`。

安装由用户手动进行：在已经安装 BepInEx 5 的炉石目录中，将这一个 DLL 放到 `BepInEx/plugins/` 后重新启动游戏，并在采集器里开启本地身份桥读取。构建脚本不会安装 BepInEx、复制插件到游戏或启动游戏。插件不遍历好友名单，不读取聊天，不上传快照。删除该 DLL 并重启游戏即可停用；读取端仍应拒绝已过期的旧快照。

安装核验只需检查 DLL 与快照元数据：存在 HsMod.dll 不表示已安装 Zoo.GameBridge.dll；完整标签能被 HsMod 复制，也不表示旧 HearthMirror 的 `m_gameAccounts[].m_battleTag` 读取路径能得到同一数据。进入下一局后，`identity.json` 应每两秒以内更新 `observedAt`，`active` 为 true，`gameProcessId` 对应当前炉石进程；完整名单可通过仅统计 `players` / `fullBattleTag` 的数量确认，无需打印个人名单。游戏已在运行时复制插件不会加载新 DLL，须重新启动炉石一次。

上游 API 参考：[HsMod Helpers](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/HsMod/Patches/Helpers.cs#L45-L106)、[复制完整 BattleTag](https://github.com/Pik-4/HsMod/blob/4cc34534758ed9c6fd29b9f76fccc76d28dc693a/HsMod/Main.cs#L369-L405)。本插件没有引入 HsMod 的其它功能或补丁。
