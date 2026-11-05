# 赛前成员默认头像验收

唯一进度入口：主站 `project/records/progress/optimization-progress.md`。
证据根：`zoo-work/logs/optimization/pregame-default-portrait-20261028/`。

- 使用用户图2对应的原始透明PNG：170×194、44,850字节，原字节缓存到`dist/assets/battlegrounds/default-battlegrounds-portrait.png`；来源、SHA256见同目录NOTICE。
- 赛前固定显示默认头像，保留已选动物名牌；尚未选择动物也保留头像。仅成员状态收掉空榜位列；正式英雄、生命/护甲、酒馆等级及局中榜位沿用原布局。760px以下等待入局的出局控件位于成员信息列。
- 选手教程、裁判教程、自动演示、测试视角共用正式renderer；没有新增控件、私有数据、钱包或采集协议变更。
- 定向`formal-companion-ui`、`roster-effects-motion`、`hero-selection-preview`共80/80、零跳过。最终`npm run test:smoke`并发2：32/32文件、423/423、零跳过、20.426秒；前次同样全绿，最终CSS调整后已重跑。
- agent-browser隔离DOM加载真实CSS/JS及站内资产，1280/600/390px × 明暗 × 四视角 × 有无动物共48组通过；验证无空榜位、头像与文字间距、八席、无横溢和英雄切换，另测无事实的playing状态操作列。桌面/手机明暗截图已查看。初次资源尚未落盘时的缺图截图不作通过依据，落盘后重新导航及验收。
- eslint、source guard通过；NOTICE原文件为CRLF，普通diff检查将CR判为尾空白，使用`git -c core.whitespace=cr-at-eol diff --check`核对通过，未重排旧文件。
- 内测run-v2以pagesFromDist运行，修改原地生效，无需构建伴侣或重启。公网健康探测首页303、auth/me200、TLS正常。匿名静态资源请求均401，鉴权后的公网字节摘要未验；失败探测保存在deployment.json，不计资源发布通过。未修改生产库或进入真实房间。
- 仅提交本轮资源、CSS/JS、既有回归和说明；伴侣启动登录恢复及其他会话文件未暂存。提交号见Git历史。

## 追加：名牌随头像同比缩放

- 原固定84×18px名牌在68px窄屏头像上左右突出；头像尺寸统一变量，名牌宽高、字/描边、内边距及底部偏移按原92px基准同比缩放。桌面仍84×18px，平板约73×15.7px，手机约62.1×13.3px，默认/正式头像共用。
- agent-browser隔离夹具加载真实CSS/JS，320/390/480/600/768/1280px × 明暗 × 四视角 × 默认/正式头像共96组通过；名牌两侧均位于头像范围内，宽高和字号比例一致，动物名称完整、行及页面无横溢。手机明暗截图已查看，证据`ribbon-checks-*.json`及`ribbon-mobile-*.png`。
- 相关既有回归80/80、零跳过；最终smoke32/32文件423/423、零跳过，19.066秒；diff检查通过。CSS原地生效，无伴侣构建/后端重启/生产库操作，仅提交本轮CSS及文档。
