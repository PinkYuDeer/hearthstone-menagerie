# 分享链接省略协议

- 日期：2026-10-29（America/Los_Angeles）。用户已开启 HTTP 重定向并确认成功，要求房间邀请与邀请码兑换链接去掉 HTTPS 前缀。
- 追溯主站 `482cd63`、内测 `429b965`；仅调整分享字符串，保留域名、房间别名、兑换路径和查询/fragment 参数。实际导航及内部 origin 保留协议。皮肤与金币仅复制兑换码，本轮无需改动。
- 主站实现 `f2eea6f`、内测实现 `0011557`；内测在 dist 原地生效，没有伴侣构建或服务重启。

## 验证

- 主站：既有 UI 回归150/150，演示渲染/教程/工具栏137/137；smoke32/32文件、425/425用例。发布工具再跑smoke425/425通过。均零失败、零跳过。
- 内测：既有 UI/短链接/兑换回归6文件160/160；smoke33/33文件、428/428用例，零失败、零跳过。
- 4174 浏览器以实际 dist 房间头源码做隔离 fixture 渲染，显示与复制数据均为 `web.pinkyudeer.asia/?r=ABC123`；复制事件由既有UI回归覆盖。未使用真实账号建房或发码。正式及四类演示共用房间头，演示原本隐藏分享按钮，行为保留。
- 主站发布版本 `20261029T170218152Z-1b2e9c4f`，manifest commit 为 `f2eea6fe721bfe0ea06cd74027f5793f82db1a6a`；account、赛事bundle及room-header三个资产哈希与内容核验通过。受保护业务资产的匿名公网请求为401，未将其记为内容验收。
- 公网 `42.236.89.247` 与 `36.99.201.99`：根路径、房间查询、普通邀请码查询、身份兑换查询均301至同域HTTPS并保留路径/参数；两IP的HTTPS认证页均200。
- 本轮限定文件 diff --check 通过；未运行全量测试。内测其他会话的C#、版本、锁文件和未跟踪记录均未纳入本轮提交。

## 证据

- 日志：`../../../../zoo-work/logs/network/short-share-links-20261029/`，main含directed/demo/smoke/publish/public-probe/release-assets，beta含targeted及smoke结果。
- 预览：`../../../../zoo-work/evidence/short-share-links-20261029/preview.png`。
