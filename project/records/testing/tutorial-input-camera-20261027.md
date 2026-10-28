# 教程选禁与兔子镜头验收

- 证据：`zoo-work/logs/optimization/tutorial-input-camera-20261027/`；唯一进度见主站 optimization-progress。
- 定向7文件192/192、demo-views 64/64、零跳过；smoke 32/32文件、424/424、零跳过、22.651秒；全仓lint、source guard与diff通过。
- 4174使用隔离DOM内联当前正式CSS、选禁/技能记录组件与教程引导，状态及动作均为独立模拟，不调用生产写API。1280与390px分别确认选择、禁用及两个镜头目标；无实体手机验收。
- 首次PowerShell脚本封装器未转发stdin，页面未载入夹具，改用同一CLI原生可执行文件后载入成功；该次未计通过。
- 首次窄屏点击后状态未变化，显式滚动到控件再点击，选中狮子、禁用大象分别落正确状态；覆盖更新后的截图与JSON才作为证据。
- 发布dry-run仅验证1030文件构建，不激活；线上探测见final-checks.json，正式服务与数据库未变更。
