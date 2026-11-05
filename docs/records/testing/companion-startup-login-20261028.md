# 内测伴侣启动登录恢复

根因：ingest-v2 冷启动验证设备账号前隐藏 accountId，桌面将首个 IPC 状态误作已完成登录检查，短暂进入登录页。

修复：IPC 增加 loginRestorePending；桌面最多等待20秒确认，临时网络失败保留初始化重试，明确失效才显示登录。成功后保留原认证更新门控。初始化失败时普通轮询不能越过版本检查。已暂停采集的冷启动也验证账号，保持采集暂停。

验证证据根：`zoo-work/logs/companion-startup-login/`。

- Desktop 实际 runner：657项通过；覆盖恢复中→成功、未登录、失效、网络失败重试、超时和关闭取消。
- 网站 smoke：32/32文件、423/423测试，0跳过。
- Agent 首轮154/155：新增暂停夹具误将原有上传心跳当成日志采集；定向复跑保留失败日志，修正夹具以检查身份核验、暂停状态和无新增采集源。

- Agent 最终runner：155/155项；网页登录专项也通过。Agent/Desktop各有一个既有符号链接子夹具因当前账号权限未执行，不计通过。
- 正式包真实空数据启动与5个界面场景通过（loading、login、login-backend-failure、waiting、startup-failed）；错误恢复页截图核对通过。已关闭本轮隔离Agent。
- 首次构建因前述非RID测试改变锁文件、构建恢复win-x64段而触发输入指纹保护，未替换旧包；输入稳定后重试成功，失败stage由构建器清理。只保留一个最新成功包。
- 最新包0.1.24/build1793251285104，releaseId `a58a5992a662d85a7dad002943438548`；57个安装文件、53个签名应用文件及更新blob长度/哈希校验通过。公网签名清单与本地完全一致，首页303、ingest健康200、匿名blob401。
- 构建通过 `publish-windows.ps1 -ServerUrl https://test.pinkyudeer.asia -SkipTests` 发布；SkipTests不作为测试证据，前述runner与smoke已独立执行。未使用真实账号完成真人启动验收。
- 清理例外：自动审批以 `blocked by policy` 拒绝递归删除本轮 `zoo-work/tmp/companion-startup-login/` 测试构建目录；原地保留，不绕过删除策略。正式包和证据不受影响。
