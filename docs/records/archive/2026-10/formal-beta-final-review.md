# 正式内测最终独立复核

复核日期：2026-10-20。范围是八位真人、无第九位裁判的正式房间，以及固定 HTTPS 域名的最小采集入口。本记录只包含本轮读源码和独立执行得到的证据；不覆盖账户系统改造、伴侣热更新或旧视觉工作。

## Checklist

- [x] 复检完整终局名次对先前自动名次的成组纠正及人工记录保护。
- [x] 复检第三种矛盾证据到达后，原冲突复核与结算确认失效。
- [x] 复检 HTTPS 代理私密令牌、传输拦截顺序及 loopback smoke 例外。
- [x] 用真实引擎复检熊猫无时点修正、八人确认与跨局清空。
- [x] 用真实引擎复现无伴侣、无目标狮子的执行补录死锁，并报告主流程。
- [x] 狮子修复后复检无淘汰与明确实际对象两支，均完成八人共同核对。
- [x] 复检实际淘汰回合更正后重新开项、旧确认失效及对象补正后重新结算。
- [x] 将三项狮子真实引擎回归持久化到 `tests/formal-final-review-repro.test.mjs`。
- [x] 记录自动化证据与真实远程验收之间的限制。

## 复核结论

本轮发现的阻塞均已修复并独立回归；在下述范围和限制内，没有剩余可复现的阻塞项。此结论不等于已完成真实远程游戏及公网 TLS 验收。

### 已修复：新版无目标狮子的执行补录死锁

初次独立复现时，新版狮子只声明发动回合，引擎不会为其创建协作，但 projector 仍生成 `execution` 待补项；补录返回 `409 本项技能没有等待完成的协作要求`，最终结算也被守卫拒绝。

当前改为本人补录该声明下一回合的最后真实出局者，或明确该回合无人淘汰。自动房间不会按事件到达或登记插入顺序推定最后出局者；无人淘汰声明要求完整名次和七名出局者的真实淘汰回合。缺少回合时，每位出局选手可通过自己的 `elimination_timing` 表单补录。

独立回归使用真实 `TournamentEngine`、八个玩家会话和内存 SQLite，没有伴侣投影。测试仅把动物和对局起始阶段设为夹具；最终名次、淘汰回合和狮子声明都经过本人正式入口。无人淘汰与明确实际对象两支均在八人逐一核对后进入 `finished`、归档一局、真人裁判为 0。记录狮子事实没有创建协作、设置 `executionConfirmed`、改变名次或补造击杀。

还验证了旧“无人淘汰”登记之后真实淘汰回合被纠正的路径：七张已保存的有效确认全部失效，狮子本人重新看到 `manual_lion_target`，守卫返回 409；本人补正为实际对象后，八人重新确认可完成结算。真实自动房间第八张确认立即归档，因此七张旧票是纠正发生前的正常可达状态；此用例没有注入八张假票或暂停自动结算。淘汰回合及狮子登记均纳入完成回执上下文，狮子登记也纳入共同核对摘要。

## 已修复项的独立验证

| 项目 | 本次观察 |
| --- | --- |
| 终局名次纠正 | `formal-placement-reconciliation` 的真实引擎用例通过；完整终局证明成组纠正同局自动名次，循环换位可执行；人工改写、外局记录和不完整证明不产生部分写入。 |
| 新矛盾证据重开复核 | `formal-final-review-repro` 将三个不同视角依次提交第 8、7、6 名主张。前两种矛盾已经全员确认后，第三种到达会重新要求共同复核、清空有效结算确认并由守卫拒绝结算。 |
| bridge digest 传播 | `formal-companion` 验证 digest 包含所有语义替代值；重复证明和无关 journal 追加不改变该 digest。`formal-automation` 验证同一 issue 的新 digest 使旧票失效。 |
| 熊猫无时点修正及跨局 | 真实引擎接收空 `simultaneousPlayerIds` / `overrides`，八名本人分别确认后进入第二局，归档第一局，真人裁判为 0，下一局确认列表为空。 |
| 狐狸与兔子窄补录 | 14 项引擎专项通过：狐狸只绑定原生效回合的实际对象，仍由对象本人确认；兔子仅接受该参与者当前截图与真实金币条件，不代造已收到回执。包括错误时点、字段、权限、免疫和反弹等拒绝路径。 |
| 固定 HTTPS 入口 | 公网域名明文 GET/HEAD 返回 308；写请求返回 426；内部/开发入口返回 404。非本机来源不能伪装 loopback Host，错误代理令牌或伪造 XFP 不放行。真实临时 HTTP 服务确认：域名 Host 请求密码页返回 308、明文登录及只伪造 XFP 登录返回 426、正确代理令牌匿名查询返回 200、内部原生登录返回 404。 |
| 代理令牌和拦截位置 | `run.mjs` 仅将 `runtime.json` 的独立 `httpsProxyToken` 传给服务端；`publicDeployment` 不输出令牌。`server.mjs` 在平台代理、账号认证和请求体读取之前检查传输。Caddy 示例覆写 Host、XFP 和私密代理令牌。 |
| loopback smoke | `127.0.0.1`、`localhost`、`[::1]` Host 只在 loopback 来源允许本机 HTTP；外部来源使用这些 Host 返回 421。 |

## 本次实际执行

最终合并后的下列 10 个文件共 141 项通过，失败 0、跳过 0：

```powershell
node --test tests/formal-final-review-repro.test.mjs tests/formal-public-origin.test.mjs tests/formal-companion.test.mjs tests/formal-automation.test.mjs tests/formal-declaration-acceptance.test.mjs tests/formal-beta-deployment.test.mjs tests/formal-animal-automation.test.mjs tests/formal-placement-reconciliation.test.mjs tests/formal-platform-integration.test.mjs tests/formal-manual-exceptions.test.mjs
```

HTTP 集成测试输出的两条 temporary failure 是用例刻意注入的 SQLite 提交失败，用于确认回滚；两项均通过。28 种动物声明接收测试全部通过，但该测试只验证声明接收，不能证明每种动物都完成了真实游戏及最终结算专项验收。

## 验证限制

- 复核智能体未启动或替换 4173、4175、4182 实例，未发布客户端、启动游戏或读取用户日志；部署动作由主流程单独记录。
- 本轮没有重新执行 PostgreSQL/.NET 的完整 HTTP smoke；此前隔离验收证据见 `project/records/archive/2026-10/formal-beta-acceptance.md`，本记录不把旧报告算作本轮新执行。
- HTTPS 检查包含纯函数、部署配置与本机临时 HTTP 集成，未建立真实证书、TLS 隧道或远程账号会话。公网 TLS 可达性仍须部署后匿名探测及真实成员验收确认。
- 合成语义事实可以验证归约、登记、冲突与权限边界，不能替代真实游戏日志提取正确性，也不能把缺失事件视为未发生。
- 本轮未改局中 UI；教程、演示视角及共享控件的变更由负责该部分的主流程同步验收。
