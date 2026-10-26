# Reducer 基准与冻结参考（计划D阶段0）

## 边界

生产基线为内测3956a80；阶段0不修改reducer、BattleTag或服务代码，不合入旧journal隔离分支。工具输出及真实输入不入Git。测量不等于容量验收，后续仍须逐阶段对拍与分级压测。

## 基准入口

`node tools/perf/reducer-bench.mjs --out <ZOO_WORK_ROOT内新目录>`默认使用匿名合成fixture。`--backup <离线SQLite副本>`要求批准的外置备份路径，readOnly/query_only和前后SHA核对。`--samples 100`输出首调用及100暖样本的process CPU/wall原始观测和nearest-rank p50/p95/p99。首调用不是独立进程冷启动分布，Windows CPU计时存在0/16ms量化，不把0解释成零工作。

六场景：固定previous追加64条、追加1条、重复64条、非相关64条、追加后裁判snapshot、真实10viewer产品投影函数组合。计时不包括输入装载、备份校验与fixture建库；不是完整平台鉴权、SQLite提交、网络或推送成本。10viewer为8选手+裁判+观察，不能用10次JSON.stringify代替。备份房间若含测试bot，不能篡改bot标记冒充真人视角；该场景改用明确标识的独立匿名8真人fixture，报告各场景source/事实数量与分母差别。

R0.1复核只比较相同备份、source、previous、追加定义及计时口径。旧journal分支14092e7含未合入共享读取优化；3956a80的snapshot路径不同，不能把两者直接判成同实现±20%。旧10viewer数字仅为序列化代理，也不是本轮真实产品投影的比较靶值。±20%外必须记录原因和必要的同口径控制实验，不以备注替代调查。

## 冻结参考与逐批对拍

冻结实现只供测试，生产禁止导入tests/support。参考reducer及其BattleTag、rankings、settled-eliminations依赖均锁定3956a80；除相对import位置与跨平台换行外，不得为让优化测试变绿而修改reference。基线元数据和SHA守卫用于发现漂移，不要求优化后的生产SHA仍等于旧SHA。

仓内journal多在测试源码内联构造。fixture采集工具只能显式运行允许的合成测试，保留来源/调用序号/previous/options；原始事实与账号样本不能被采入Git。静态journal无历史批次时，original使用原数组单批的fallback，manifest必须明示其与whole重合；另用原call记录验证真实空批和options变化，不能编造历史批次。

每批两侧独立previous，深冻结并检验未改变，使用strict深比较完整输出，包括effects、issues、seen和journal顺序。原始、逐条、固定种子随机、整包四切批分别与参考运行，不要求不同切批的历史effect账本彼此相等。乱序事实、迟到身份修正、同sequence异factId，以及空facts的alias/options改变均需实际触发断言。

可选真实样本通过显式环境路径从外置样本树读取，不是CI默认项；逐路径防链接逃逸，恢复其真实scope/options，不把固定合成owner导致的身份不匹配当作有效主路径覆盖。默认跳过必须记录，不算通过。

## 责任

阶段0只建立可重复测量与正确性安全网；后续快速优化、增量缓存、存储拆分仍须通过这些入口及统一冒烟。性能门槛、发布维护窗口和停止条件以用户计划D及主站唯一optimization-progress为准。
