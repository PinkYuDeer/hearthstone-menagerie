# Windows 身份桥

自写的一次读取后退出的适配器，独立于日志解析核心。发现唯一 Hearthstone 进程后调用 HearthMirror 的 GetBattleTag、GetAccountId、GetBattlegroundsLobbyInfo、GetBattlegroundRatingInfo。没有游戏则返回 not_running，不加载读取库。没有网站调用，不运行原始 HDT/bg_tool。

旧 Collector.Windows 的本地测试构建使用用户提供 HDT 的 x64 HearthMirror 32.4.2 与依赖。该入口通过 build-local.ps1 将桥及依赖内嵌主 EXE，按内容哈希提取后调用。当前 Zoo Companion / Zoo.Agent 的 Windows 发布脚本没有自动捆绑或启用此库；Agent 开发入口使用 --identity-bridge / --identity-library-dir 显式配置。源码项目默认架构与构建时覆盖参数应区分：build-local.ps1 明确以 PlatformTarget=x64 构建，不能混入旧 bg_tool 的 x86 native DLL。

## 开发调用

运行桥需要 .NET Framework 4.7.2 或更新版本。内部调用仍传入提取目录，不是产品设置：Zoo.Collector.IdentityBridge.exe --library-dir <提取目录> --process-id <游戏PID>。

父进程异步调用 IdentityBridgeClient.ReadAsync，10 秒超时，失败保留诊断，不阻止日志采集。UI 对每个新炉石进程自动调用一次，用户可手动重试。若读取发生在尚未登录阶段，可手动重试。

每局更新大厅与评分使用追加参数 `--metadata-only`，只调用大厅与评分 API，跳过 BattleTag、AccountId；输出 source 为 windows_hearthmirror_metadata。因此补齐每局玩家信息不重复读取完整身份。参数可以任意排列，重复或不支持的参数返回诊断。

输出单行 UTF-8 JSON：battleTag、account（Hi/Lo 十进制字符串）、gameUuid、players、rating、source、observedAt、diagnostic。rating.solo 对应 Rating，rating.duos 对应 DuosRating；未知项为 null，真实读取到的 0 分保留为 0。大厅 API 无日志 Player ID，结合完整账号键由核心映射。玩家 Name 直接保留库返回值，不会剥掉 BattleTag 的 #数字 或按重复昵称归并。内存接口失败不构成拔线证据。

若大厅 Name 无后缀，先调用 HearthMirror 按精确游戏账号查询标签；缺失时，以外部只读视图查 BnetPresenceMgr.m_gameAccounts 的同一账号，经 m_ownerId 查 m_players 的同一主账号，再读 m_account.m_battleTag。主账号仍无标签时，只查询该玩家附属的同一游戏账号。不会调用游戏方法、注入插件、触发联网 presence 请求或使用鼠标悬停缓存。Hi/Lo、映射值自身的账号、owner 均需一致；空身份、冲突映射与超大数组保留失败诊断。

每个玩家的桥输出附带 rawName（未经补全的大厅原值）和 nameSource（lobby_name_full_tag / lobby_name_partial / hearthmirror_game_account / presence_game_account / presence_player_account / presence_player_game_account）。这两个字段供直接运行桥时本地核验；Core 的四字段 LobbyParticipant 协议会忽略它们，因此不会重复进入服务器遥测。真实账号缺少完整标签时追加 lobby_battle_tags_incomplete；人数和身份完整性应由测试者按实际房间人数检查，不能仅凭 diagnostic=ok 宣称八人完整。

此链路的字段已与 2026-10-23 本地安装的游戏程序集静态核对，仍待运行游戏验证缓存覆盖范围，特别是好友主账号标签与选英雄阶段。单次读取只复用当次视图，下一次调用重新建立缓存。无游戏时返回 not_running，不加载库。

GetBaconRatingChangeData 的 NewRating / RatingChange 本身没有单排或双打模式，不用它猜测对应分数。当前分数来自 NetCacheBaconRatingInfo；局末可再次读取获取刷新后的分数，尚未刷新的缓存值仍可能是局前分数。大厅和评分单项失败保留诊断，不清空其它成功读取的信息。

桥以 query/read 权限检查游戏进程；拒绝时输出 process_read_access_unavailable:win32=5，不误报未运行。库加载、API 兼容或进程发现失败也保留具体诊断，不自行改变权限。完整实时账号读取仍待本机游戏验收。

## 第三方依赖

自写桥与 IdentityBridgeClient 的许可见本目录 LICENSE；该许可不包含 HearthMirror、Scry 或 VC++ 组件。Newtonsoft.Json 为 MIT。未复制反编译的内存读取实现。用户提供并授权参考、复用附件组件；后续面向更多用户分发时需确认所选依赖的分发授权。当前只做本机测试，没有新的发布包。
