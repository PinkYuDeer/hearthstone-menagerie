# 真实临时金币支付抽样

两份 fixture 仅保留完整指定时间戳的 GameState 历史记录，并将个人 BattleTag 替换为 `测试玩家#1000`。没有 PowerTaskList 动画重复流，没有新增 CREATE_GAME、玩家定义或资源旧值，测试必须明确补充这些前置观测。

| Fixture | 固定来源与 SHA-256 | GameState 时间 | 已知支付前状态 | 实际支付 |
| --- | --- | --- | --- | --- |
| `real-temp-mixed-payment.powerlog` | `combat-20261019.Power.log`，`a2c7788687fba659c0530f5e77d897228450317a4cea29924d17a0a8427051f9` | `17:18:57.2210460` | Player 2，R=4、U=0、T=1、NUM=3 | T 1→0，U 0→3，NUM 3→7：4 金币；后续欧穆效果返还 U 3→1 不减掉已付的 4 金币。 |
| `real-temp-only-payment.powerlog` | `full-20261018.Power.log`，`44ca39186e1b18aa1ac5e14b3c172b8cec88740c318a70e51510f1d413fadf7b` | `16:59:47.5677196` | Player 6，R=8、U=0、T=10、NUM=26 | T 10→3，U 保持 0，NUM 26→33：7 金币。 |

`NUM` 指 `NUM_RESOURCES_SPENT_THIS_GAME`。两段都在 PLAY 初始结算段更新资源和 NUM，然后进入 TRIGGER / POWER 效果。测试分别保留和过滤 NUM，确认精确累计标签与资源支付段回退逻辑给出相同金额，且不会把两种证据叠加。

完整固定样例在仅消费 GameState 通道、按奇数 TURN 对 NUM 正差值独立审计后，包含临时币的逐回合花费为：

- `baseline-20261016.Power.log`：3、4、6、7、7、9、9、16、23、18，总计 **102**。其中第 8 回合为 U 正差值 11 与临时币 5；原先只取 U 会少计成 97。
- `combat-20261019.Power.log`：3、7、8、6、9、15、12、22、20、29，总计 **131**。
- `full-20261018.Power.log`：3、4、6、6、7、25、10、20、25、21、10、21、17，总计 **175**。
