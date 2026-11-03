# 原生战团种族摘要

- Windows 身份桥只读榜单 `m_raceCounts`，不读取隐藏控件文字，不注入游戏，不计算随从总数。UUID、精确账号与 playerId 双读一致后才提供可选 `warbandSummaries`。
- Core 用独立 Power 本机账号锚点校验实时对局；观战、历史回放、身份冲突、本人死亡或无活动对局时不发。切局清状态，只上传各玩家计数的变化。
- 独立事件 `native_warband_summary` 只包含 `gameUuid`、`players[{playerId,races[{raceId,count}]}]`，以及固定来源 `client_native_race_counts`、`quality:supplementary`、`roundAssociation:unknown`、`autoAdjudication:false`。
- 种族使用已核对的枚举白名单；每族计数为 0–7，ALL 加具体族不得超过 7；双种族计数之和不是独立随从总数。未知枚举或损坏数据不能排入上传队列；真实空 Map 保持未知。
- Agent 持久化与 ingest-v2 上传均只保留上述字段，不上传卡牌、内存对象、名字或账号词。原生事件随现行基础采集计划上传，不扩展退休的 compact-v1 编码。
- 服务器独立生成 `player.tribe_native` 展示事实；唯一最高显示种族和数量，并列或 ALL-only 正数显示混编且无数量，空或全零显示未知。来源不同值显示待核对；同来源的新值替换旧值。
- 游戏真实 UUID 必须来自同一物理局中的独立身份事件；摘要不能建立自己的身份依据。`agent-*` 传输别名须沿用已鉴权座位、完整账号名单指纹和主来源的真实 UUID，账号相同的下一局仍拒绝合并。
- 原生摘要没有来源回合。`sourceRound:null`，`observedRound` 仅为采样上下文，观测时间只证明读取时刻；不能标为本回合或上一回合阵容。
- 页面保留已知回合的开战摘要，另显示游戏摘要与观测时间；没有开战摘要时用已知原生摘要补充。未知和冲突不得伪装成混编；选英雄前的可见性沿用现行规则，切局清空原生摘要。
- 此来源只供公共显示与补充核对，不进入动物计分、击杀、死亡、阵容数量或资源判定。
