# 架构与职责

现行架构（2026-11-21，beta 可维护性计划阶段 07 完成时）。改了架构、存储、协议或发布流程，同步改这里和[运维手册](../operations/runbook.md)。

## 1. 模块

```
伴侣（玩家电脑，安装目录顶层只有 Zoo.exe）
  Core：解析游戏日志 → 观察器一种事件一个文件 ──按协议上报──→ 服务器
  Platform/：日志位置、内存读取、凭据、窗口、进程与更新的接口；Windows 实现在 Platform/Windows/

服务器（一个进程，src/main/server/server.mjs，网站与采集同在端口 4175）
  ingest/：鉴权、去重、排序、连续性证明 → 固定封印的规则快照
      ↓ 观察（附来源与连续性）
  engine/rules/facts/<kind>.mjs   ←── 裁判人工登记（同一个池，人工优先）
      ↓ 事实（known / unknown / conflict，带来源 refs）
  engine/rules/kernel/ + animals/<key>.mjs + interactions/   规则内核、动物、交互
      ↑ 读记录                 ↓ 推导结果
  engine/room/records/（只存输入） ←─写── engine/room/commands/ ──→ engine/room/projections/、page/（只在内存）

页面（src/main/web/room/，Preact + TypeScript）
  发命令 ──→ 命令执行器；收到按观看者裁剪的公开房间 ──→ 阶段组件 phases/、登记组件 registrations/<种类>.tsx
```

- **伴侣**：Launcher、Desktop、Agent、Updater。Desktop 只依赖 `Zoo.Agent.Contracts`；Agent 依赖 Contracts 与 Core。游戏日志只在伴侣里解析，服务器不重新解析原始日志。
- **采集**（`ingest/`）：存来源帧、事件、检查点和规则快照（`data/live/ingest.sqlite`）；按来源归约版本（`SOURCE_REDUCER_VERSION`）重放事件，拒绝版本不符或散列不符的检查点。协议见 [ingest-v2](ingest-v2.md)。
- **事实**（`rules/facts/`）：一个文件一种事实，声明形状、时点、自动来源、人工表单、可见性和合并方式；只回答“实际发生了什么”，不判断能力是否达标。
- **规则内核**（`rules/kernel/`）：授予、窗口、声明、义务和固定的计分管线（第 2 节）。**动物**（`rules/animals/<key>.mjs`）只声明自己的参数、声明表单、交互策略和计分函数；名字、照片、图鉴都从这里推导。
- **房间命令层**（`engine/room/`）：命令只写记录；只有命令执行器调用推导；门禁读上一条命令的投影；命令在副本上执行，出错整条丢弃；读接口不改房间。
- **页面**：只读公开房间（投影），不出现动物键，不自己判断该谁做什么；“现在谁该登记什么”由服务端的登记清单给出。

## 2. 数据流

**一条事实从日志到计分**（三层）：
1. 伴侣观察器把日志里的一种事件变成协议表里的一条观察，带本地序号上传；断线重传按序号去重。
2. 采集模块按设备与来源排序、证明连续性，把一个房间一段时间的观察封成固定快照；网站在同一事务里消费最新快照。
3. 事实文件的 `automatic.extract` 从快照读观察，得出事实；裁判对同一坐标的人工登记优先。动物只读事实，不读观察和来源。

**一次登记从页面到结算**：
1. 服务端按房间当前状态生成登记清单（谁、哪一种登记、必须还是可选）。
2. 页面按清单画登记组件，提交命令（带预期的局与修订）。
3. 命令执行器校验权限和门禁，只把输入写进房间记录。
4. 推导：内核从记录和事实池重算全部结果；投影（分数、登记清单、公开房间）只在内存，按观看者裁剪后推送。
5. 结算时本局冻结归档；已归档的局永不重算、永不改写，换规则也不变。

**房间记录的形状**：`meta`（修订、阶段、设置）、`roster`（选手与裁判）、`current`（本局）、`games[]`（已归档的局）。每局的 `records` 分为 `draft`、`declarations`、`facts`、`decisions`、`receipts`、`observations`，只存输入，不存算出来的字段（类型在 `engine/room/records/*-types.d.ts`）。

**计分管线**（`rules/kernel/pipeline.mjs`）：名次分 → 技能产生 → 拦截（巨型、免疫、护甲、反弹，`rules/interactions/`）→ 派生 → 调整（平分）→ 定稿 → 罚分 → 合计。结算顺序的玩家说明见[积分结算与显示](../product/scoring.md)。

## 3. 依赖方向

| 规则 | 由谁检查 |
|---|---|
| 动物键只出现在 `rules/animals/<key>.mjs`；外面不间接取某只动物的文件 | `check-rules-boundaries` 的 `animal-key-location`、`animal-key-indirection` |
| 动物 → 事实、内核、`rules/shared/`；动物之间不互相导入；动物只读合格的事实 | 同上，`C2-evidence` |
| 内核与动物不读时钟、不取随机数、不做 I/O、不改输入 | 同上，`B6-*` |
| 事实只导入 `rules/facts/`、`rules/shared/`、`ingest/storage/continuity.mjs` | 同上，`fact-leaf-import` |
| 服务端与页面用 animalKey，不用数字编号（历史编号只在 `ruleset.mjs`） | `B7-numeric-animal`、`check:source` |
| 采集模块不出现动物键，不按事实种类写处理 | `check:source`、采集分区测试 |
| 页面只读公开房间，不导入引擎 | 页面分区测试（只读契约样本）、`check:imports` |
| 伴侣观察器与协议不调用 Windows 专有接口 | 伴侣 C# 测试（`AgentPlatformTests`、`DesktopPlatformTests`） |
| 记录、登记清单、公开房间、协议表的形状一处声明 | `check:types` |

## 4. 长期有效的规则

- **事实池与人工优先**：同一物理坐标（选手、局、游戏回合、时点）的事实只有一份，人工登记覆盖自动来源，保留历史与撤回恢复；缺证就是未知，不猜，不伪造回执。
- **时间模型**：一局按游戏回合计，八个时点由 `rules/facts/support/timepoints.mjs` 定义；判断迟到的采集数据按事实发生的回合，不按收到的时间。
- **狐狸、兔子、河豚、鸳鸯平分与臭鼬反弹**的结算口径见[用户确认的规则与约定](../product/confirmed-rules.md)。
- **只保留最新行为**：不保向前兼容，不翻译旧字段；已保存的数据用转换工具一次性改写（`scripts/maintenance/convert-rooms-latest.mjs`）。
- **记录与投影分开**：记录只存输入；投影随时可以从记录重算，不保存。
- **数据变更**：先自动快照、支持 `--dry-run`、先在副本上验证；秘密、真实日志和生产库不进 Git。
- **路径**：运行路径只由 `src/main/server/paths.mjs` 提供；跨目录导入用 `package.json` 的 imports 别名。运行时为系统 Node 26+。

## 5. 三件事各改哪里

| 要做的事 | 只改 | 步骤 |
|---|---|---|
| 新增一只动物 | `rules/animals/<key>.mjs`、它的测试、一张照片 | [新增动物](../testing/new-animal-checklist.md) |
| 新增一种采集事实 | 伴侣一个观察器、协议表一条、`rules/facts/<kind>.mjs`，各带测试 | [新增事实](../testing/new-fact-checklist.md) |
| 新增一种登记 | 服务端登记清单一种 `kind`、页面一个 `registrations/<种类>.tsx`，各带测试 | [新增登记](../testing/new-registration-checklist.md) |

## 6. 伴侣、登录与更新

- 安装目录顶层只有 `Zoo.exe`，其余程序在 `app/` 下（`check-single-entry.mjs` 检查）；不带插件目录，不依赖 BepInEx。
- 配对：Agent 经采集接口创建配对，网站账号批准后用本机保管的设备秘密换取会话；记住登录用当前 Windows 用户的 DPAPI，冷启动复核账号归属。
- 重新登录只在网站账号、服务端账号与本地归属一致时复用原设备和采集，不重置确认序号与待传记录；取消、退出和归属变化拦截迟到的批准。
- 普通退出停止读取、保存已解析批次、等 Agent 退出并释放锁，不等网络队列清空；退出不覆盖用户主动暂停的选择。
- 应用内增量更新：清单与文件签名，按网络字节计进度，解压后验长度与 SHA256；构建即发布到 beta 更新源。

## 7. 页面发布与恢复

- 页面源在 `src/main/web/`；`scripts/release/publish.mjs` 构建带散列的资源并原子切换 `run/pages/pointer.json`，不手改 `run/pages/`。认证、私有资源保持权限检查和 no-store。
- 服务与页面从 `run/server/current.json` 指向的部署副本运行，经 `scripts/release/deploy-server.mjs` 部署后生效；beta 按需启动、验完即停。
- SQLite 在建表和迁移前 `VACUUM INTO` 快照，保留十份，备份失败就不启动；备份读取已提交的 WAL 视图，不直接复制在线库文件。
- 监督器只管自己的子进程，校验端口归属；任务入口失败每六十秒重试，最多五次。
- 运行数据在受忽略的 `data/`，编译产物在 `build/`，长期约定在 `docs/`，过程记录在 `docs/records/`，`zoo-work/` 只放临时文件。
