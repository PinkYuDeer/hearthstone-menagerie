# 协议与采集数据入口

更新：2026-10-24。本分支负责协议与伴侣；总进度只维护在[主站optimization-progress.md](../../../../动物园里有什么/project/docs/progress/optimization-progress.md)。

- [紧凑语义事件协议](../../../protocol/README.md)：wire编号及既有传输合同。
- 事件schema `protocol/events.schema.json`：只在存档分支 `wip/beta-2026-10-24`，内测主线尚未合入；试点仅game_build_observed，不能按完整schema使用。
- [按build签名卡表](card-data-v1.md)：包、信任根、大小/revision限制、生成发布与客户端验证。
- [Core解析基准](parser-benchmark.md)：真实样本、前后事件等价与性能口径。
- [伴侣更新契约](../product/companion-hot-update-contract.md)：更新源与兼容约束。
- [网页授权](../product/companion-web-authorization.md)、[Oracle策略](../testing/oracle-test-policy.md)：当前安全边界。

机器可读源码留在根目录 `protocol/`；文档集中在 `project/docs/protocol/`。真实日志、签名私钥、发布包和原始输出保持仓库外，样本位置见[工作区地图](../../../../动物园里有什么/project/docs/governance/workspace-guide.md)。
