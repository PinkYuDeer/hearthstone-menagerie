# 普通安装的身份采集

普通玩家不需要预装 BepInEx 或 HDT。Power、Bob、Zone 是正常日志采集路径；可选进程内桥未安装时，不应提示玩家缺少必装组件。

## 本次确认的来源

真实 build 254477 的 Zone 开局包包含八位实际 playerId 与 GameAccountId（Hi/Lo 十进制字符串）。Power 独立声明本机视角的同一编号和账号，可作为严格锚点。Bnet AccountId 与 GameAccountId 是两个命名空间，不混用；`game=id` 是实体编号，不作为共享对局 UUID。

Zone 不包含完整战网昵称。三份固定样本和 10/22 两段游戏在首战前都仅观察到一个完整 BattleTag。因此补齐八人账号并不等于取得八人 `#数字`；不能根据昵称、英雄、席位或账号数值生成后缀。审计证据见 `outputs/no-bepinex-log-audit.md`。

## 无 BepInEx 的增强路线

现有自写 `Zoo.Collector.IdentityBridge` 已采用外部只读进程路线：用 HearthMirror 读取当前大厅账号及 UUID，再按当前名单中的账号查询 presence 缓存里的完整 BattleTag。它以 query/read 权限打开进程，作为独立子进程有 10 秒超时，失败不能阻塞主日志采集；不需要把插件装进游戏。

现有本机参考库是 HearthMirror 32.4.2，不能据其旧版本声明推断兼容当前 build 254477。正式包尚未启用该旧库，当前也未运行游戏做兼容验证。复用方向成立，但本次不把它标成已经实现的八人完整后缀保证。

接入正式版前需要：匹配当前 Unity/Mono 与游戏 build 的只读读取实现；逐项确认依赖的分发许可；用同局八人 GameAccountId 与实际玩家编号精确对应外部名单；保留现有新鲜度、日志追赶、UUID 冲突及账号冲突校验。旧适配器没有实际 PlayerId，不能直接放宽 `account_anchor_missing` 或用唯一英雄兜底来绕过校验。普通玩家无需提供 HDT 安装目录，这应是经验证的内置适配器。

本轮仅修改源码与隔离验证，不更改游戏安装、运行中程序、房间或发布更新源。
