# 临时金币支付片段

- 两片段保留指定 GameState 历史并脱敏姓名，无开局、玩家定义或资源旧值，测试须显式补充前置观测。
- real-temp-mixed-payment：Player2，R=4、U=0、T=1、NUM=3；T 1→0、U 0→3、NUM 3→7，实际支付 4。之后 U 3→1 是返还，不能扣减已付金额。
- real-temp-only-payment：Player6，R=8、U=0、T=10、NUM=26；T 10→3、U 不变、NUM 26→33，实际支付 7。
- mixed 来源 combat-20261019.Power.log，SHA-256 `a2c7788687fba659c0530f5e77d897228450317a4cea29924d17a0a8427051f9`；only 来源 full-20261018.Power.log，SHA-256 `44ca39186e1b18aa1ac5e14b3c172b8cec88740c318a70e51510f1d413fadf7b`。
- NUM 为 NUM_RESOURCES_SPENT_THIS_GAME。分别保留或过滤 NUM 时，累计标签与资源支付段回退逻辑须给出相同金额，不能叠加两类依据。
- 对照完整样本的逐回合支付：baseline 为 3/4/6/7/7/9/9/16/23/18，共102；combat 为 3/7/8/6/9/15/12/22/20/29，共131；full 为 3/4/6/6/7/25/10/20/25/21/10/21/17，共175。
- baseline 第8回合包含 U 正差11与临时币5，仅统计 U 会漏计。
