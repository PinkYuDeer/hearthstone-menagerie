# 多伴侣验收规则

- 用隔离网站、ingest、端口和匿名fixture；数据写zoo-work/runtime或corpus，禁止使用生产data。
- 每设备独立配对与session；manifest标明roomId、gameUuid、来源、视角和是否模拟，秘密不得进仓库。
- 两来源覆盖选手与观战；不在房间保持paired_idle，入房后从本局开头补传，seq重复须幂等且内容冲突409隔离。
- 八来源分别绑定八席，核对每次seal后的cursor、状态和ack；缺席、掉线、恢复须正确显示覆盖与缺口。
- 第九来源验证观战对象内外切换；按事件发生时的视角归属，禁止把B的观察回填到A。
- 裁判仅补缺失事实，冲突进入review；禁止覆盖已生效值或把手动值伪装自动证据。
- 在已确认回合后中断隔离ingest，本地继续积压；恢复从ack+1续传，重复帧不得增加room_events。
- 重启与不中断结果须逐条比较key、value、evidence、最终状态和coverage；仅摘要相同不足以通过。
- 归档启用后按manifest收齐分块，核对offset、hash、ack和长度；离线回放须与实时状态逐项一致。
- 结束关闭归档开关、停止自己创建的隔离服务，先关闭store再清临时库；保留必要manifest与恢复方式。
- 真实采集、隔离上传、桌面视口和真人验收必须分别记录，禁止互相替代。
