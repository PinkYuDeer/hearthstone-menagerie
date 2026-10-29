# 分享链接显式 HTTPS

用户要求：邀请码分发复制链接、分享房间地址均带 `https://`，避免浏览器按 HTTP 打开主站而遇到 SakuraFrp 503。

## 修改

- 两站普通邀请短链接改为 `https://web.pinkyudeer.asia/i?=<编码后邀请码>`；其他身份邀请在当前 origin 为 HTTP 时改为 HTTPS，保留域名、兑换路径与参数。
- 房间复制地址将公开 joinOrigin 的 HTTP 升级 HTTPS；页面分享地址同时展示完整协议，不再剥掉协议头。六位房号与旧房间参数沿用。
- 两站共用各自原有 room-header 渲染器。教程、自动演示与测试观察视角仍不显示真实分享按钮，未另建界面或改动模拟数据。
- 本轮为前端修改；未修改 SakuraFrp/DNS、后端配置或直接写生产库，未重启服务；标准API探测会话已登出。

## 验证

- 主站既有 profile-ui/history-identity 两文件扩展回归：133/133、零跳过。覆盖普通与友情邀请、HTTP origin 升级、房间可见地址和真实 click→clipboard，房号参数保留。
- 主站初轮夹具使用未暴露的 `h.context` 注入 location，132通过/1失败；改为 harness 的 origin 参数后通过，失败保留于外置 `main/directed-initial-failed.tap`，不计通过。
- 内测相同两文件：122/122、零跳过。内测标准smoke33/33文件、427/427、零跳过、16.630秒。
- 主站标准smoke32/32文件、424/424、零跳过、25.939秒；两站全仓 lint、增量source guard及diff检查通过，未运行全量。
- 发布前4174六份真实脚本与dist字节一致且no-store；发布后完成隔离浏览器19项复验：真实邀请事件/房间模块复制及显示完整HTTPS，390px无横溢，原demo renderer隐藏真实分享按钮，截图已看。只使用合成邀请码/房间，未提交真实业务表单；探测会话与浏览器已关闭。
- 浏览器辅助夹具前三次未完成（缺URL、待决Promise、动态eval执行失败）均保留为失败证据，未计通过；改为直接注入真实注册代码及文件stdio后通过19项，未为夹具改变产品源码。
- 主站源码`482cd63`经`publish.mjs --id share-links-https-20261029`发布1030文件；发布门禁smoke32/32文件、424/424、零跳过、26.467秒。公网21项通过，含新哈希引用/摘要、Brotli/immutable、旧资源兼容及登录/登出；previous为`draw-refresh-limit-20261028`。
- 内测源码`429b965`原地生效且已push；公网匿名首页303、认证页/认证状态200。内测鉴权资产摘要未验证，不把匿名可达当作资产验收。主站25016、内测52152原进程持续运行。
- 证据根：`../../../../zoo-work/logs/network/share-links-https-20261029/`。本轮仅审核任务文件提交push，保护内测原有未跟踪 `.claude/`。
