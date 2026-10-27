# 刷新币账户与接口

`RefreshCoinStore` 与账户、房间使用同一 SQLite 连接。功能开关关闭时，不向 `createAccountHttp` 注入 Store；账户响应的 `refreshCoinsEnabled` 为 `false`，刷新币 HTTP 接口返回 404。

## 账户与发币规则

- 已注册账户与 `AccountStore.authenticate` 采用相同口径：`accounts.redeemed_invite_id IS NOT NULL`。历史账户已绑定邀请码、尚待设置独立密码时仍计入；仅保留名称而未绑定邀请码的旧身份不计入。
- 新完成注册通过 `AccountStore` 的同步 `onRegistration(accountId)` 回调调用 `initializeRegistration(accountId)`，赠送 3 枚。账户、邀请码和赠币共用注册事务；历史已注册账户不自动补发，读取其钱包默认余额为 0。
- 首次真实完成选手教程额外赠送 5 枚。教程完成记录、毕业认证和 `tutorial_reward` 流水同事务保存；按账户幂等，重复完成或重启不重复赠送。历史认证不批量补发，未领取者可在随后真实完成教程时领取。裁判教程、自动演示和测试视角不赠币。
- 每个已注册账户每天可主动签到一次，获得 1 枚；日期和下一次开放时间按北京时间计算，0 点重置。数据库唯一索引保证同一账户同一天只能入账一次。
- 所有已注册账户适用破产保护：刷新币用尽时自动补给 1 枚，每个账户每天最多补给 1 枚、每周最多补给 5 枚，无需手动领取。日额度于北京时间每日 00:00 重置，周额度于北京时间周一 00:00 重置。消费最后一枚时，在同一事务内写入补给余额、`bankruptcy_protection` 流水与到账通知；失败或房间保存失败一并回滚，重试不重复赠币或通知。已使用钱包、当前耗尽的账户在下次访问或服务启动时补核保护；从未初始化的历史零余额账户不因此领取。模拟钱包不触发保护。
- 议事厅概览栏右侧显示签到按钮；签到成功显示一句祝福，按钮渐隐为“今日已签到”，可进入明细。跨日重新读取签到资格。钱包页显示签到状态，未签到时引导前往议事厅，已签到时禁用按钮；钱包页不直接提交签到。余额下方的“查看来源”支持悬浮、聚焦和点击展开获取方式与保护额度。
- 仅当前有效的开发者身份可以发币或读取全服发放历史。每次填写正整数数量、理由和幂等键，在单一事务内向当时全部已注册账户发放；记录操作者、理由、单人数量和人数。重试相同幂等键复用原批次，不向后续注册账户追加。
- 发放理由为 1–500 个字符，可换行和使用制表符；换行统一保存为 LF，拒绝其他控制字符及不可见格式字符。消费原因保持单行。
- 全服发放时，每个实际到账账户同时收到一条刷新币到账通知，展示数量与原文理由，链接至刷新币收支记录。通知与余额、流水共用事务；任何写入失败整批回滚，相同批次重试不重复通知，也不重置已读状态。
- 开发者也可创建全服刷新币兑换码，指定每人数量、理由和截止时间。不限总领取人数，有效期内每个已注册账户限领一次；创建兑换码本身不向钱包入账。兑换与余额、流水写入同一事务，重复领取不会再次加币。
- 分发页和兑换记录以北京时间显示截止时间。个人主页“兑换码”提供领取入口，成功后显示本次增加数量和前后余额；“账户”页的“我的资产”展示本人余额及获取方式。
- 开发者在自己的个人主页“发放刷新币”页统一直接发放或创建兑换码，下方“我的分发”仅列出本人创建的记录，支持理由/兑换码搜索、方式/状态筛选及每页 10 条分页。全服统计按实际流水展示持有量、累计到账/消耗、使用人数、来源和近七个北京时间自然日的流动；尚未领取的兑换码面值不计入到账或持有。旧 `/refresh-coins#coin-distribution` 入口自动转到本人主页。

## HTTP

所有接口复用账户 cookie、现有来源检查和 JSON 要求，不接受客户端提供的账户身份代替当前账户。

| 接口 | 返回/请求 |
| --- | --- |
| `GET /api/account/refresh-coins` | `{ wallet: { balance, daily, bankruptcyProtection, ledger } }`，最近 20 笔流水 |
| `GET /api/account/refresh-coins/ledger?page=1&filter=all` | `{ ledger, total, page, pageSize, pageCount, filter }`，每页 20 笔；`filter` 可选 `all`、`income`、`expense` |
| `POST /api/account/refresh-coins/check-in` | `{ entryId, amount, balance, replayed, daily, wallet }` |
| `GET /api/account/refresh-coins/grants` | 开发者：`{ grants, eligibleAccountCount }` |
| `POST /api/account/refresh-coins/grants` | 开发者请求 `{ amount, reason, idempotencyKey }`，返回 `{ grant, replayed }` |
| `GET /api/account/refresh-coins/codes` | 开发者：`{ codes }`，包含兑换码、单人数量、截止时间与领取人数 |
| `POST /api/account/refresh-coins/codes` | 开发者请求 `{ amount, reason, expiresAt, idempotencyKey }`，返回 `{ code, replayed }` |
| `GET /api/account/refresh-coins/distributions?search=&mode=all&status=all&page=1&pageSize=10&expectedAccountId=...` | 开发者本人分发：`{ distributions, total, page, pageSize, pageCount, eligibleAccountCount, asOf, timeZone }`；`mode` 可选 `all/direct/code`，`status` 可选 `all/completed/active/expired`；搜索按字面匹配理由/兑换码 |
| `GET /api/account/refresh-coins/statistics?expectedAccountId=...` | 开发者全服统计：`{ supply, accounts, usage, today, sources, recentDays, distribution, businessDay, asOf, timeZone }` |
| `POST /api/account/refresh-coins/redeem` | 已注册账户请求 `{ code, expectedAccountId? }`，返回 `{ amount, balanceBefore, balance, replayed, wallet }` |

`daily` 包含 `day`、`timeZone`、`amount`、`eligible`、`checkedIn`、`nextResetAt`。流水含 `id`、`kind`、`amount`、`delta`（等同 amount）、`balanceAfter`、`reason`、`metadata`、`businessDay`、`grantId`、`createdAt`。发放记录含 `id`、`actorAccountId`、`actorName`、`amount`、`reason`、`idempotencyKey`、`recipientCount`、`createdAt`。

`bankruptcyProtection` 包含 `amount: 1`、`dailyLimit: 1`、`weeklyLimit: 5`、`usedToday`、`weeklyUsed`、`nextDailyResetAt`、`nextResetAt`、`day`、`weekStart`、`timeZone`。`usedToday` 表示今天是否已补给，`weeklyUsed` 是本周已用补给额度；`day` 是今天的北京时间日期，`weekStart` 是本周北京时间周一的日期。`nextDailyResetAt` 是下次北京时间 00:00 的日额度重置时间，`nextResetAt` 是下次北京时间周一 00:00 的周额度重置时间；`timeZone` 为 `Asia/Shanghai`。

个人主页领取前重新验证当前 cookie 对应账户，并提交预期账户 ID；若验证后再次切换账户，服务端返回 409，不产生兑换或入账。已成功领取的重复请求即使发生在到期后也可查询原领取结果，展示当前余额，不再次加币。

分发页的读取与发放请求同样绑定 `expectedAccountId`，跨标签切换账户后返回 `409 ACCOUNT_CHANGED`，避免旧页面读取或操作新账户的分发。两个报告接口只读，不触发破产保护补币，并使用 `private, no-store` 响应；报告仅在打开此页或主动更新时读取。

账本增加 `code_redemption`、`tutorial_reward`、`bankruptcy_protection` 类型时，在事务内升级旧版 CHECK 约束，保留原有流水顺序、索引、触发器和外键关系，不重算钱包余额。

## 对局消费

仅在首局抽签动画结束后、进入赛前准备前开放：每人最多刷新两次，每次消费 1 枚。选手点击右下角“准备就绪”后可在进入赛前准备前取消，再继续刷新；取消不会退还刷新币或重置次数。无刷新币或两次刷新耗尽时由服务器自动就绪，此类就绪不可取消，后来获得刷新币也不会解锁。就绪状态保存在 `current.animalDrawConfirmed`；`confirm_draw_animal` 传入 `ready: false` 取消本人手动就绪，原确认请求保持兼容。全员就绪且全部揭晓动画结束后裁判才能继续；离线选手可由裁判代为准备。上帝此时可暂选借用动物，若刷新命中则清空上帝暂选。

刷新币统一使用明暗主题下的银边爪印铸币图案，提供四档尺寸；悬浮图标或对局刷新按钮时旋转刷新轨道，每次旋转后停顿，遵循减少动画偏好。钱包页、个人主页资产与对局“拥有”数量的提示说明每日签到、活动奖励与自动破产保护；钱包页与个人主页来源提示共用邀请码额度来源风格的双列布局，依次展示首次加入、选手教程毕业、参与活动、议事厅每日签到，以及破产保护的日/周已用额度（已用数量 / 上限），悬浮或聚焦额度可查看实时重置倒计时，跨日和跨周后重新向服务器读取额度；四个演示视角复用同一提示，并明确保护仅用于正式账户。

正式刷新确认重新读取钱包；仅余额为 1、今日保护尚未使用且周额度尚有剩余时，余额预览计入自动补给，显示 `1 → 1` 并说明补给 1 枚。日或周额度已用完、缺少保护状态及模拟钱包均按正常扣减显示 `1 → 0`；每局最多两次刷新的上限保持不变。

对局控制器调用 `consume(accountId, { amount: 1, idempotencyKey: roomId + ':' + operationId, reason: '首局动物刷新', metadata: { roomId, roundNumber: 1, playerId, fromRoleId, toRoleId } })`，返回 `{ entryId, amount: -1, balance, replayed }`。次数、阶段、本人所有权和预期动物由引擎验证；客户端不指定刷新结果。 `availableBalance` 只读预测可用的破产保护币，保证离线耗尽选手跨日后仍能在裁判抽签时取得正确刷新资格，不会因尚未读取钱包而自动锁定就绪。一次刷新通过 `withOperationTime` / `AsyncLocalStorage` 固定操作时间，资格预测、扣币与响应共用同一北京时间业务日，避免跨午夜时读取到互相矛盾的额度。

消费在已有 SQLite 事务中使用 savepoint，房间保存失败时外层回滚会同时撤销消费和流水。同一账户、同一操作标识不会重复扣币；重用标识但改变数量、理由或 metadata 时返回 `409/REFRESH_COINS_IDEMPOTENCY_CONFLICT`；余额不足返回 `409/REFRESH_COINS_INSUFFICIENT`。

## 启动与回退

四个演示视角共享正式对局刷新控件，使用独立模拟钱包与时钟；不会请求或消费真实账户余额。选手教程首抽为其他动物，使用正式刷新按钮和弹窗刷新为小鹿；刷新动画直接显示于席位。完成教程后，服务端验证真实结束条件才发放毕业礼，客户端不能指定奖励。

正式启动入口 `node server.mjs`（含 `npm start`、启动赛事脚本）默认启用刷新币账户接口、对局刷新及对应议题应用迁移。需要临时回退时，使用 `node server.mjs --refresh-coins off`；已存余额与账本保留，恢复启动后继续使用。程序调用 `createServer()` 仍默认关闭，测试和独立嵌入须显式传入 `{ refreshCoinsEnabled: true }`。

旧式 JSON 启动 `--persistence legacy` 默认关闭刷新币；此模式无法与 `--refresh-coins on` 同时使用。

预览命令 `node scripts/preview-refresh-coins.mjs` 在独立临时数据库、本机 4218 端口启动，输出测试账户及预览链接。可在参数中指定其他端口，不读取正式账户与房间。重跑命令即可重置测试数据。
