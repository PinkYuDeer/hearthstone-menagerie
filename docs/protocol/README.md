# 协议

- [采集协议表](event-schema.md)：每种事件的字段、可见性与时点；传输遵循[ingest-v2](../architecture/ingest-v2.md)。
- [签名卡表](card-data-v1.md)：包、信任根、版本与缓存。
- [解析基准与事件 schema](parser-benchmark.md)：等价检查与测量口径。
- [伴侣更新](../product/companion-hot-update-contract.md)：发布与恢复。
- [网站授权](../product/companion-web-authorization.md)：账号与设备归属。
- [原生战团种族摘要](native-warband-summary.md)：单视角内存补充、未知回合与显示边界。

机器可读定义放 `src/main/server/protocol/`；真实日志、私钥与发布产物不进入文档或 Git。

