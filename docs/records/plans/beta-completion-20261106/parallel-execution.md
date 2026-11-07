# beta 并行执行安排（2026-11-06）

用户已取消内测目录全局单写者限制，允许子代理继续委派独立子任务。此安排补充现行 README，不提前放行后续阶段或降低门槛。当前阶段02，基线 `851edfc4`；结算实现 `a2dfbe74` 已提交，push 因 TLS 中断失败，阶段结束重试一次。

## 责任与路径

| 工作线 | 负责人 | 当前任务与可修改范围 | 集成依赖 |
|---|---|---|---|
| 通知与共享入口 | implementer / t2（通知提交已完成 `1786dfe2`） | `src/main/server/engine/tournament.mjs`、`src/main/server/engine/visibility.mjs`、`src/main/server/community/rabbit-notification-window.mjs`、`src/main/server/engine/rules/kernel/activation-runtime.mjs`、`src/main/server/engine/rules/adapters/notice-projection.mjs`、`src/main/server/engine/rules/animals/fox.mjs`；测试 `src/test/server/{animal-sources,notification-guards}.test.mjs`、`src/test/server/engine/rules/notice-projection.test.mjs`、`src/test/server/smoke/{opening-contracts,room-contracts}.test.mjs`、`src/test/server/support/opening.mjs` | t34独审通过；按通知→门禁→义务集成，当前提交未push |
| 旧依赖解除 | adapter-engineer / t31 | `src/main/server/engine/rules/adapters/{preparation-inputs,room-score-inputs,constraint-targets}.mjs`；`src/main/server/engine/rules/adapters/symbiosis-entry.mjs`；测试 `src/test/server/engine/rules/{room-score-inputs,constraint-targets,preparation-inputs}.test.mjs`；其他新增职责 helper 先登记 | 可与通知并行实施；接口契约和旧依赖清理完成后独立审查，不提前接管门禁 |
| 动物与剩余调用核查 | acceptance / t32（只读交付完成） | 已核查28动物、原生/复制/共生、待改guard及保留归档工具的调用矩阵；完整矩阵在团队任务t32；t35已交归档旧依赖迁移准备 | 发现交对应负责人；不把核查当作测试或实战通过 |
| 雄鸡终局甲义务准备 | adapter-engineer / t37（准备提交 `af2198b5`） | `src/main/server/engine/rules/animals/rooster.mjs`、`src/test/server/engine/rules/animals/rooster.test.mjs` | t38独审通过；按后续义务组集成，未push，不修改共享入口 |
| 门禁接管 | implementer / t2 | `src/main/server/engine/{tournament,pregame,postgame}.mjs`、`rules/kernel/{lifecycle,preparation,activation-runtime}.mjs`、`rules/adapters/{lifecycle-command,review-queue,preparation-inputs}.mjs`、`rules/animals/pangolin.mjs`；`src/test/server/lifecycle-guards.test.mjs`及已登记夹具 | 门禁与页面准备同源，不用运行时旧collaboration导入；到边界统一验证和独审 |
| 规范收条前置与修复 | adapter-engineer / t43/t47 | `src/main/server/engine/rules/adapters/{command-obligations,room-score-inputs}.mjs`、`kernel/execution-obligations.mjs`；`src/test/server/engine/rules/{command-obligations,execution-obligations}.test.mjs` | 仅本次真实命令写规范收条/独立通知确认，多受众执行进度须当前scope/digest/generation且全覆盖才完成；主线负责事务接线和协作DTO |
| 归档工具解旧依赖 | archive-engineer / t39/t44（提交 `57953f9b`） | `scripts/dev/rules/{archive-reconstruction,archive-comparison,export-archived-games}.mjs`、`src/test/server/engine/rules/archive-reconstruction.test.mjs` | t42独审及4文件隔离门槛通过，坏局逐局排除；真实09验证未执行 |
| 统计与消费者迁移 | archive-engineer / t46/t48/t50（提交 `cdb8a0d1`） | `src/main/server/engine/rules/adapters/skill-impact.mjs`及专测；`accounts/account-stats.mjs`、`engine/{animal-stats,animal-catalog}.mjs`、`achievements/god-bureau.mjs`、`community/discussions.mjs`与consumer专测 | t49统计/t57消费者独审通过，8文件独立门槛通过并提交，不混门禁/义务/Web，未push |
| 连续指令分离 | adapter-engineer / t54 | `src/main/server/engine/rules/kernel/execution-obligations.mjs`、`shared/constraint-animal.mjs`、`adapters/command-obligations.mjs`及两专测 | t53合同核对后分离通知/有限执行，t56新独审通过、6文件独立门槛通过并提交bd193afe；不代t2公开接线验收 |
| 河豚页面与图鉴 | ui-engineer / t55/t59 | t55：`src/main/web/js/tournament/{combat-registration,events-submit,form-drafts,render,skill-forms}.js`及`src/test/web/pufferfish-flow.test.mjs`；t59：`roles.js`与图鉴专测 | t58页面/t60图鉴独审通过、8文件独立门槛通过并提交3b76134e；用户授权与主站待同步项已记录，主站不动 |
| 独立审核 | reviewer / notification-reviewer / acceptance | 只读审核各线 diff 与证据；可进一步分派独立审核子任务 | 对冻结范围审核，发现修复后复审，不审核自己写的实现 |
| 协调、记录与Git | captain | `AGENTS.md`、`docs/governance/{working-agreement,user-agreements}.md`、本目录 `README.md`、`02-engine-switch.md`、本文件及阶段短记录 | 显式路径暂存提交；不纳入其他成员未完成实现，不写主站现场 |

## 并行与验证约定

- 每份文件同一时刻有明确修改负责人；扩展范围先登记，同文件交接后再写，不依靠全局停工。
- 已登记团队改动不算未知外部修改；未知归属改动仍执行 README 停止条件，不覆盖、不默认认领。
- 子代理可把自身范围内的独立任务继续拆分；向上级登记子代理 ID、任务、路径和依赖，禁止递归占用其他工作线文件。
- 当前先运行三条工作线；确有独立任务再增加成员，避免为了并行重复全量测试或拆成相互等待的碎片。
- 现有子会话报告剩余委派深度0，不能绕过运行时限制；需要额外独立工作时由 captain 在可用层级增派。用户授权不等于平台额度已改变。
- 局部定向测试可用独立日志并行；五项静态、smoke和全量由 captain 协调，在所涉实现冻结、diff稳定的快照执行，数字和退出码据实记录。
- 共享入口与正式接管提交保持结算→通知→门禁→义务；不同文件的准备可并行，主Agent统一审核、暂存、提交和push。
- 阶段05完整验收闭环后，06/07由不同负责人按不重叠文件并行或交替；08等待06和07双方验收、独立审核、提交与push闭环，且07第4步图鉴构建完成。动物整理、核查和测试按动物簇分工，共享catalog/index/构建及组合验证由主线集成，不并发覆盖。
- 生产数据、部署、真实用户与Mac测试等原约束不变。主站既有现场和服务保持不动。

## 并行核查待落实（t32，只读结论不代验收）

- F1 狐狸缺实际对位仍用旧绑定发限制：通知t2负责，公开guard先红后绿，不恢复旧fallback。
- F2 河豚旧动作/页面仍要求被击杀和爆炸前榜：后续门禁清理按已确认真实死亡+下一招募榜规则处理，覆盖无战斗淘汰；界面文字与旧调用同步核查，未落实前不勾事实guard3/4。
- F3 雄鸡武义务查询未带终局回合：后续义务组与计分查询对齐，补错误回合甲不关闭义务及终局更正回归。
- F4 动物中残留旧triggered/thresholdMet/eligibility分支：逐项按原始事实原则清理；只读发现不代表公开可利用或已修复。
- 保留归档工具仍引用旧skills/golden-recorder：删旧前解除静态依赖；导出默认旧快照路径与输出边界在09实际运行前核对，副本/报告写入不冒充纯只读，不执行生产数据操作。

## 本次调整验收

- [x] README与协作约束取消全局单写者，并写明子代理继续委派。
- [x] 已派发通知主线、adapter旧依赖解除、28动物只读核查三路，登记不重叠范围。
- [x] 未启动任务描述已修正；阶段02审核依赖t2/t31/t32，06与07同在05验收后分负责人启动，07总验收等待06审核通过。
- 运行中的t2及已完成任务保留历史合同与证据；创建时团队简介/成员角色标签无法通过运行中编辑接口修改，现行AGENTS、治理、目标、本安排和发给成员的新指令优先，旧“单写者/仅待审”标签不再代表当前限制。
- 独立文档审核t33复审通过，COLLAB-1已修正，无新阻塞；6份文档的30个本地链接均存在。
- [x] 稳定快照五项静态exit0（source17/0、imports516模块2310导入/0、syntax639/0、boundaries121/0、lint0），smoke17/17、全量1514/1514，均0失败0取消0跳过；证据 `logs/collaboration-parallel-*-20261106.log`。
- 本次提交仅含6份已审协作文档；上述快照包含在途通知/t31实现，不代替其独立审核，不将其业务完成项勾选。push按阶段结束重试约定处理。
