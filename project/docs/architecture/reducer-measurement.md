# Reducer 测量与正确性约束

## 测量

- 使用 `node tools/perf/reducer-bench.mjs --out <zoo-work内目录>`，默认输入为匿名合成 fixture。输入、输出及真实样本不进入 Git。
- `--backup <离线SQLite副本>` 仅接受获准使用的外置备份；须只读打开、启用 query_only，并核对运行前后文件 hash。
- CPU 与 wall time 分别记录；首调用与暖样本分开，分位数使用 nearest-rank。单次首调用不代表独立进程冷启动分布，Windows 的零计时不代表零工作。
- 场景覆盖固定 previous 下的追加、重复、非相关事实、裁判快照及八选手加裁判和观察者的真实产品投影；禁止用重复序列化代替视角投影。
- 计时范围须明确。fixture 装载、建库、鉴权、提交、网络与推送未纳入时，不得宣称测得整个平台成本。
- 比较须使用相同备份、source、previous、追加定义及计时范围；不同实现或序列化代理不可直接比较。
- 测试 bot 不能伪装真人。替代 fixture 须明确标识来源、事实数量及分母。
- 微基准、固定 previous 缓存命中率及线性外推不能证明生产容量；容量判断须使用真实负载的 CPU、RSS、延迟和恢复结果。

## 冻结参考

- 冻结 reference 只供测试，生产禁止导入 `tests/support`。
- reference 与其依赖由基线元数据和 hash 守卫锁定；除相对 import 和换行适配外，禁止为通过优化测试修改 reference。
- 两侧使用独立 previous，深冻结输入并严格比较完整输出，包括 effects、issues、seen 与 journal 顺序。
- 原始、逐条、固定种子随机、整包切批各自与 reference 比较；不要求不同切批的历史 effect 账本相同。
- 用例须实际覆盖乱序事实、迟到身份、同 sequence 异 factId、空 facts 的 alias/options 变化与输入不可变性。
- 没有历史调用批次的静态 journal 须标明整包 fallback，禁止编造原始批次。
- 真实样本须通过显式外置路径读取并防链接逃逸，保留原 scope/options；跳过不能记作通过。

## 保守缓存

- reducer 始终先执行完整 options 校验。仅合法 factId 全部属于已见 ID 或非相关 kind 时，才可尝试单 transition 缓存。
- 新拒收 ID、无效事实、稀疏数组走慢路径；重复 ID 按原逻辑跳过 payload 校验。资格判断不遍历已证明被忽略的 payload。
- 首次候选执行完整算法，保存实际输入、options 与精确后继结果；不得假定无新事实就无状态变化，也不得清空 effects。
- 命中须完整 previous 和实际读取的 options 值相等，并保留嵌套对象键顺序；仅接受普通自有数据字段与数组。
- accessor、符号、非 plain 对象、循环、共享引用或深度超过 128 层时走慢路径。
- 返回结果须深克隆，禁止暴露缓存快照、改变输入或添加枚举元数据。
- 值比较成本为 O(state)。交错 source 会驱逐单槽缓存，重启后冷启动；不增加定时器或历史压缩来掩盖成本。
- 缓存内存包含输入、结果、options 和键结构快照，须实际测量，不得宣称固定字节上限或整体 O(1)。
