# 动物园里有什么

一个面向线下赛事的《炉石传说：酒馆战棋》自定义玩法管理系统。项目把角色图鉴、赛事房间、身份抽签、技能申报、裁判协作、分局结算和赛事历史放在同一个本地 Web 应用中，适合由一名裁判主持、八名选手参与的多人对局。

## 项目提供什么

- **角色图鉴**：展示 23 个动物角色的技能、发动时机、状态标签和完整规则。
- **赛事大厅**：创建或加入房间，提供 BO2、BO3、BO5 预设（默认 BO3）和自定义局数，加入链接使用短房间码。
- **身份与选角**：首局直接随机抽签；后续局按排名完成 BAN/PICK，并保留动画、可用性和裁判确认状态。
- **上帝·共生**：裁判独立占用上帝席位，按当局规则借用动物技能，共生结算分进入总榜。
- **分阶段流程**：赛前技能、游戏进行、局后技能、结算和完赛均有独立的协作状态。
- **裁判协作**：技能申请、目标通知、截图证据、击杀/伤害登记、名次登记和分数修正都保留审计记录。
- **赛事历史**：完赛房间进入历史对局，保留每局动物、分数、技能明细和最终排名。
- **主题与素材**：亮色和暗色主题、星空/云层背景、角色卡渐变、响应式布局和减少动态效果支持。

## 技术结构

项目不依赖前端构建工具，也不需要安装 npm 依赖。Node.js 服务直接提供 `dist/` 中的静态页面，并通过 `lib/` 中的模块处理赛事状态和规则计算。

```text
server.mjs                 HTTP 服务、静态资源和赛事 API
lib/tournament.mjs         房间、阶段、身份、裁判操作和权限
lib/pregame.mjs            赛前准备、BAN/PICK 与身份抽签
lib/execution.mjs          游戏进行中的出局、战斗和技能登记
lib/postgame.mjs           局后技能和完赛确认
lib/skills.mjs             角色技能验证、运行时效果和结算明细
lib/standings.mjs          分局积分、排名和同分比较
lib/visibility.mjs         不同身份可见的技能与协作信息
dist/index.html            角色图鉴入口
dist/tournament.html       赛事页面入口
dist/manual.html           规则手册
dist/js/                   浏览器端 JavaScript
dist/css/                  页面样式，按页面主题拆分
dist/assets/               本地素材根目录
dist/assets/backgrounds/   云层背景素材
dist/assets/animal-photos/ 动物角色照片
dist/assets/forest-entry/ 入场动画素材
dist/assets/night-sky/     暗色星空素材
dist/assets/icons/         图标素材
dist/assets/illustrations/ 入口插画素材
dist/assets/portraits/     角色图集素材
tests/unit/                规则与状态计算的单元测试
tests/integration/         服务、房间和完整流程测试
tests/ui/                  浏览器端渲染与交互测试
```

房间数据默认使用 `data/rooms.json.sqlite` 中的 SQLite WAL 存储：房间状态和会话分别存放在独立行中，按房间串行提交，修改一个房间不会重新序列化或写入其他房间。首次启动时会自动读取旧的 `data/rooms.json` 并迁移；原 JSON 文件保留作回滚和人工备份，不再作为运行时写盘目标。需要兼容旧工具时，创建服务时传入 `persistenceMode: 'legacy'` 才会恢复全量 JSON 写盘。

SSE 推送按房间版本缓存裁判、选手和旁观者投影，同一房间同一视角复用序列化结果；重连时使用 `Last-Event-ID` 避免重复发送相同快照。慢连接会合并待发送更新，缓冲区超过 512 KB 或积压超过 8 个版本时主动断开，避免单个掉线客户端占满服务器内存。可以通过 `maxSseBufferBytes` 和 `maxSsePendingEvents` 调整上限。

## 本地运行

需要 Node.js 22.5 或更高版本（使用内置 `node:sqlite`）。

```powershell
node server.mjs --port 4173 --host 0.0.0.0
```

Windows 也可以运行：

```powershell
.\启动赛事.ps1
```

打开以下地址：

- `http://localhost:4173/`：角色图鉴和赛事入口
- `http://localhost:4173/arena`：赛事大厅
- `http://localhost:4173/manual.html`：规则手册和补充规则

更换加入链接的公开来源时，可以传入：

```powershell
node server.mjs --port 4173 --host 0.0.0.0 --join-origin https://example.com
```

也可以设置 `ZOO_JOIN_ORIGIN` 环境变量。`/api/info` 会返回当前加入来源和本机连接诊断地址。

默认使用 SQLite；如需临时兼容旧版 JSON 工具，可显式启动 `--persistence legacy`。迁移完成后建议恢复默认的 SQLite 模式。

## 规则和状态模型

每局按以下顺序推进：

```text
赛前发动 → 游戏进行 → 局后技能 → 结算
```

裁判确认是状态流转的边界。需要外部游戏事实的技能不会由网页臆测，必须由选手或裁判登记并确认；技能计算会保留来源、目标、回合、截图、回复和修正记录。玩家看到的技能信息按身份隔离，裁判可以查看并修改本局结算前的有效选择。

结算以基础名次分、技能分和裁判修正组成最终积分。总榜按总分排序；同分时依次比较所有分局中的最高结算分，再从最后一局向前比较，所有比较项都相同才并列。完整的角色规则、反弹顺序、上帝共生边界和结算例外以 `dist/manual.html` 为准。

## 测试

运行全部 Node.js 测试：

```powershell
npm test
```

针对规则、角色图鉴和反弹逻辑，可以单独运行：

```powershell
node --test tests/unit/role-rules-1007.test.mjs
node --test tests/ui/reflection-reference.test.mjs
node --test tests/unit/skunk-reflection.test.mjs
```

修改服务端模块后，也建议执行对应文件的语法检查：

```powershell
node --check lib/skills.mjs
node --check lib/tournament.mjs
```

## 版本管理

项目使用 Git 管理，当前远程仓库为私有仓库：

<https://github.com/PinkYuDeer/hearthstone-menagerie>

每个可交付版本至少包含一条提交记录和一个版本标签。例如：

```powershell
git add .
git commit -m "feat: describe the change"
git tag -a v1007 -m "Release 1007"
git push origin master --tags
```

当前版本标签为 `v1007`。新版本应在完成测试后更新页面版本文字、提交记录和对应标签。
