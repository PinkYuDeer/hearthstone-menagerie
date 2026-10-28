# 创意工坊

- 议题 kind 为 workshop，分类为 website-theme、skin-effect、other；三类均须标题与描述。
- 标签简称网站、皮肤、其他；“创意工坊·”文字、边框及淡底使用 #64C6B5 → #8195D5 → #B789D1 → #D99BAD 渐变，网站、皮肤、其他文字分别取紫、青、粉；浅色主题加深文字以保持可读，与议题状态标签共用字体、尺寸和内间距。
- compose=skin 只预填皮肤创意草稿，不自动发布；只有 skin-effect 支持可选图片。
- website-theme 可选上传一个 ZIP，最多20MiB（页面标为20MB）；上传区在创意描述下方，以附件展示。编辑可保留、替换或移除，详情须登录后下载原文件，不执行投稿内容。
- 同系列最多 4 张静态 PNG，槽位为 seat、leaderboard-long、leaderboard-short、champion。
- 单图最多 2 MiB、边长 4096、像素 8388608；服务端须校验分块、CRC 和解压布局，拒绝 APNG。
- 建议尺寸依次为 960×600、1600×240、800×240、1600×900，不强制固定宽高。
- 普通 JSON 上限64KiB，仅议题创建与编辑的工坊负载可扩到28MiB，以容纳20MiB ZIP的base64；PNG仍为4张、每张2MiB。
- 议题和图片必须同事务写入；保留图片须属于当前议题，删除议题须级联删除图片。
- GET/HEAD `/api/discussions/images/:id` 须账户鉴权、private/no-store；列表与详情只返回元数据和受控 URL。
- ZIP 存于 discussion_workshop_archives，与议题同事务并级联删除；GET/HEAD `/api/discussions/archives/:id` 须账户鉴权、attachment、nosniff、private/no-store。
- ZIP 校验有界目录、路径、CRC 和解压内容；最多512项、单项32MiB、总计64MiB，暂不支持加密、分卷及ZIP64。
- 静态 PNG 创意制作上线后向全园开放，动态特效须设解锁条件；投稿或采纳不自动生成可装备资产。

## 预览与维护

- 上传、列表与详情共用 `workshop-preview.html`，以独立模拟状态和动作调用正式席位、积分榜、冠军渲染及 CSS。
- 入口统一叫“预览”；草稿入口位于四张上传图片下方，发布后的正反卡片与详情均可预览。
- 预览不连接真实赛事或账户资产，控件不可操作；缺图或错误图回退默认外观，关闭须卸载帧并清空图片。
- 父子帧消息须同时校验同源与来源窗口；图片仅接受严格站内 API 或受限静态 PNG data URL。
- 迁移必须保留原记录、rowid、索引、触发器及外键，通过[维护工具](../operations/runbook.md)先预览和自动快照。
- 回退须评估新增议题和图片，遵守整库恢复流程；不得只删新表或单独替换议题表。
