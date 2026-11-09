# 旧全量测试整理：逐文件明细（2026-11-08）

主文档：[legacy-test-triage-20261108.md](legacy-test-triage-20261108.md)。路径相对于基点 `3503ae84` 的 `tests/`；`†` 读源码文本或 vm，`#` 数字动物编号，`L` 旧兼容条目数，`skip` 旧文件含跳过。

## JS

| 旧文件 | 用例 | 归类 | 组 | 前置 | 标记 |
|---|---|---|---|---|---|
| battlegrounds-art | 4 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| beta-test-automation | 9 | 有必要 | K7 | 阶段07任务1、2 | # |
| beta-test-bots | 5 | 有必要 | K7 | 阶段07任务1、2 | # |
| beta-test-rewards | 5 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | † # L1 |
| capture-plan | 14 | 有必要 | K10 | 阶段11任务1（规划器改用新引擎）、任务2（依赖表由定义推导） | # |
| combat-demo-review | 3 | 有必要 | K7 | 阶段07任务1、2 |  |
| companion-download | 1 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | † L1 |
| companion-update-auth-chain | 4 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 |  |
| companion-update-compression | 12 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | † L1 |
| companion-update-shutdown | 1 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 |  |
| companion-update-transport-e2e | 20 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | † |
| companion-update-windows-e2e | 1 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | † |
| companion-updates | 12 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | † |
| demo-early-game-end | 2 | 有必要 | K7 | 阶段07任务1、2 | # |
| demo-lion | 3 | 有必要 | K7 | 阶段07任务1、2 |  |
| demo-matchmaking | 3 | 有必要 | K7 | 阶段07任务1、2 | † |
| demo-selection-previews | 5 | 有必要 | K7 | 阶段07任务1、2 | † |
| formal-account-import | 8 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | L1 |
| formal-account-sync | 13 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | L2 |
| formal-acme-http | 9 | 没必要 | N6 | — | skip |
| formal-animal-automation | 36 | 有必要 | K10 | 阶段11任务1（规划器改用新引擎）、任务2（依赖表由定义推导） | † # |
| formal-automatic-achievements | 3 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | # L1 |
| formal-automation | 34 | 有必要 | K10 | 阶段11任务1（规划器改用新引擎）、任务2（依赖表由定义推导） | # L1 |
| formal-beta-restart | 13 | 有必要 | K6 | 阶段06（进行中）完成后 | # L1 |
| formal-beta-v2-archive | 1 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| formal-beta-v2-boundary-audit | 1 | 没必要 | N1 | — | L1 |
| formal-beta-v2-config | 3 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 | L3 |
| formal-beta-v2-entrypoints | 2 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| formal-beta-v2-smoke | 1 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 | L1 |
| formal-board-boundary-conflicts | 4 | 没必要 | N3 | — | † # |
| formal-certificate-storage | 7 | 没必要 | N6 | — |  |
| formal-client-distribution | 4 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | skip |
| formal-completion-paths | 7 | 有必要 | K4 | 阶段04已完成，可立即写 | # |
| formal-conflict-review | 7 | 没必要 | N5 | — |  |
| formal-declaration-acceptance | 5 | 有必要 | K3 | 阶段03已完成，可立即写 | # |
| formal-demo-adapter | 13 | 有必要 | K7 | 阶段07任务1、2 | † # |
| formal-dog-boundary-conflicts | 19 | 没必要 | N3 | — | † # |
| formal-elimination-order | 9 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 |  |
| formal-execution-penalties | 6 | 没必要 | N3 | — | # |
| formal-fox-lifecycle | 9 | 没必要 | N3 | — | # |
| formal-game-coverage | 3 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 |  |
| formal-god-binding | 7 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 | # |
| formal-hero-selection | 19 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| formal-maintain-https | 8 | 没必要 | N6 | — |  |
| formal-manual-exceptions | 14 | 有必要 | K4 | 阶段04已完成，可立即写 | # 含错误条目 |
| formal-native-context | 5 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 | † # |
| formal-placement-reconciliation | 7 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 |  |
| formal-pregame-readiness | 4 | 有必要 | K3 | 阶段03已完成，可立即写 | # |
| formal-public-origin | 4 | 没必要 | N6 | — |  |
| formal-release-pool | 5 | 有必要 | K2 | 阶段02已完成，可立即写；“首局可抽/发布池”部分等阶段10任务2（status 与 firstGameDrawable 取代旧表） | # |
| formal-remaining-lifecycle-review | 14 | 没必要 | N3 | — | † # |
| formal-room-scheduler | 6 | 有必要 | K7 | 阶段07任务1、2 | # |
| formal-sakura-restart | 1 | 没必要 | N6 | — | skip |
| formal-shared-player-evidence | 9 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 |  |
| formal-target-evidence | 13 | 没必要 | N3 | — | # L1 含错误条目 |
| formal-tournament-authority | 8 | 有必要 | K6 | 阶段06（进行中）完成后 | # |
| formal-upgrade-affordability | 10 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 | # |
| ingest/animal-combat-http | 5 | 没必要 | N3 | — | # |
| ingest/animal-verdict | 6 | 有必要 | K10 | 阶段11任务1（规划器改用新引擎）、任务2（依赖表由定义推导） |  |
| ingest/archive-assemble | 1 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/authority | 6 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/battle-claims | 6 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/battle-registration | 15 | 没必要 | N3 | — | # |
| ingest/battle-review | 5 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 |  |
| ingest/c8b-auth-fixture | 11 | 没必要 | N1 | — |  |
| ingest/c8b-public-full-run | 6 | 没必要 | N1 | — | # |
| ingest/c9-capacity-run | 3 | 没必要 | N1 | — |  |
| ingest/c9-oracle | 10 | 没必要 | N1 | — |  |
| ingest/capture-games | 4 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/clock-liveness | 6 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/coin-cap-evidence | 4 | 有必要 | K11 | 阶段11任务3（铸币上限进事实池） |  |
| ingest/coin-cap-http | 5 | 有必要 | K11 | 阶段11任务3（铸币上限进事实池） |  |
| ingest/coin-cap-multisource | 2 | 有必要 | K11 | 阶段11任务3（铸币上限进事实池） |  |
| ingest/combat-authority-http | 12 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 |  |
| ingest/combat-evidence-boundaries | 9 | 没必要 | N3 | — | # L9 |
| ingest/combat-execution-http | 3 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 |  |
| ingest/combat-human-plan-ownership | 6 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 | # |
| ingest/combat-ledger | 9 | 没必要 | N3 | — | L2 |
| ingest/combat-manual-scope | 3 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 | # |
| ingest/combat-manual-scope-http | 10 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 |  |
| ingest/combat-pending-authority-http | 2 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 |  |
| ingest/combat-proof | 6 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/combat-proof-boundary | 9 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/combat-registration | 9 | 有必要 | K5 | 阶段04已完成，可立即写 | # |
| ingest/combat-rules-http | 14 | 没必要 | N3 | — |  |
| ingest/combat-scope | 6 | 没必要 | N3 | — | # |
| ingest/combat-scope-http | 9 | 没必要 | N3 | — |  |
| ingest/combat-state | 1 | 没必要 | N3 | — |  |
| ingest/combat-variants-http | 3 | 没必要 | N3 | — |  |
| ingest/companion-standings | 1 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/companion-state | 6 | 有必要 | S3 | 阶段16（伴侣领域），可提前 | † # |
| ingest/consumer-roster-alias | 6 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/copy-opening-http | 5 | 没必要 | N3 | — | 含错误条目 |
| ingest/copy-source-scope | 2 | 没必要 | N3 | — |  |
| ingest/dog-execution-http | 13 | 没必要 | N3 | — |  |
| ingest/dog-proof | 23 | 没必要 | N3 | — | # |
| ingest/dog-rules-http | 10 | 没必要 | N3 | — |  |
| ingest/dog-scope | 12 | 没必要 | N3 | — | # L1 |
| ingest/eight-source-recovery-http | 1 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/evidence-rules | 4 | 有必要 | K10 | 阶段11任务1（规划器改用新引擎）、任务2（依赖表由定义推导） |  |
| ingest/game-clock | 7 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/game-over | 12 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/game-termination | 3 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 |  |
| ingest/gateway | 23 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 | L2 |
| ingest/god-opening-http | 5 | 没必要 | N3 | — |  |
| ingest/hawk-authority | 9 | 没必要 | N3 | — | # |
| ingest/hawk-display | 2 | 没必要 | N3 | — |  |
| ingest/hawk-early-end-http | 1 | 没必要 | N3 | — |  |
| ingest/hawk-evidence | 10 | 没必要 | N3 | — |  |
| ingest/hawk-manual-evidence-http | 10 | 没必要 | N3 | — |  |
| ingest/hawk-rules-http | 9 | 没必要 | N3 | — |  |
| ingest/hero-portrait | 7 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/hero-selection-visibility | 5 | 有必要 | K8 | 对局中部分可立即写；“结算后公开”部分等阶段06 |  |
| ingest/leaderboard-current | 3 | 有必要 | S3 | 阶段16（伴侣领域），可提前 | † |
| ingest/lion-authority-http | 8 | 没必要 | N3 | — |  |
| ingest/lion-boundaries-http | 10 | 没必要 | N3 | — |  |
| ingest/lion-display | 3 | 没必要 | N3 | — | L1 |
| ingest/lion-execution-http | 7 | 没必要 | N3 | — |  |
| ingest/lion-ledger | 15 | 没必要 | N3 | — | # L1 |
| ingest/lion-proof | 12 | 没必要 | N3 | — | # |
| ingest/lion-rules-http | 10 | 没必要 | N3 | — |  |
| ingest/lion-variants-http | 5 | 没必要 | N3 | — |  |
| ingest/live-source-priority | 12 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/live-stage | 4 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/loadgen | 1 | 没必要 | N1 | — |  |
| ingest/loadgen-fixture | 2 | 没必要 | N1 | — |  |
| ingest/loadgen-stream | 2 | 没必要 | N1 | — | L1 |
| ingest/log-feeder | 4 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/main | 3 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/manual-damage-revision-http | 5 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 | # |
| ingest/manual-early-game-end-http | 3 | 有必要 | K9 | 规则事实层已有，可立即写；改为通过 rules/facts 的公开接口驱动 | # |
| ingest/manual-rule-http | 5 | 没必要 | N3 | — | # |
| ingest/manual-verdict-http | 1 | 没必要 | N3 | — |  |
| ingest/matchmaking | 5 | 有必要 | S3 | 阶段16（伴侣领域），可提前 | † |
| ingest/native-warband | 5 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/native-warband-http | 3 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/opening-deep-evidence | 29 | 没必要 | N3 | — | # L1 |
| ingest/opening-evidence | 9 | 没必要 | N3 | — | L1 |
| ingest/opening-rule | 6 | 没必要 | N3 | — |  |
| ingest/opening-rules-http | 19 | 没必要 | N3 | — | † # |
| ingest/pairing-proof | 6 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 | L1 |
| ingest/pairing-status-http | 1 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 | † |
| ingest/pangolin-board-contract | 9 | 没必要 | N3 | — | # |
| ingest/pangolin-evidence | 33 | 没必要 | N3 | — | # L4 |
| ingest/pangolin-rule | 22 | 没必要 | N3 | — |  |
| ingest/party-roster | 5 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/player-loadout | 3 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/pre-game-roster | 4 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/protection-matrix-http | 3 | 没必要 | N3 | — | # |
| ingest/public-combat-deaths-http | 4 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/public-combat-memory | 4 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/pufferfish | 12 | 错误 | E1 | — | 含错误条目 |
| ingest/pufferfish-authority | 6 | 错误 | E1 | — | # 含错误条目 |
| ingest/pufferfish-http | 6 | 错误 | E1 | — | 含错误条目 |
| ingest/pufferfish-public-memory-http | 6 | 错误 | E1 | — | 含错误条目 |
| ingest/registration-display | 9 | 没必要 | N3 | — |  |
| ingest/review-privacy | 2 | 有必要 | K8 | 对局中部分可立即写；“结算后公开”部分等阶段06 |  |
| ingest/room | 16 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/room-consumer | 7 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/room-events | 5 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/room-game-names | 6 | 有必要 | K8 | 对局中部分可立即写；“结算后公开”部分等阶段06 | † |
| ingest/room-game-scope | 4 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/room-review-recovery | 4 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/roster-panel-facts | 10 | 有必要 | S3 | 阶段16（伴侣领域），可提前 | L1 |
| ingest/rule-evidence-cache | 11 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/rule-evidence-http | 8 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/rule-snapshot | 20 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/rule-snapshot-channel | 18 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 | L1 |
| ingest/rule-snapshot-combat | 9 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/rule-snapshot-storage | 7 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 | L3 |
| ingest/selection-previews | 6 | 有必要 | S3 | 阶段16（伴侣领域），可提前 |  |
| ingest/settlement-boundaries-http | 11 | 没必要 | N3 | — |  |
| ingest/settlement-ledger-domain | 11 | 有必要 | K6 | 阶段06（进行中）完成后 | L1 |
| ingest/settlement-outcomes | 6 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/settlement-proof | 17 | 没必要 | N3 | — |  |
| ingest/settlement-protection-http | 15 | 没必要 | N3 | — |  |
| ingest/settlement-rules-http | 11 | 没必要 | N3 | — |  |
| ingest/settlement-scoring-http | 14 | 没必要 | N3 | — |  |
| ingest/settlement-variants-http | 11 | 没必要 | N3 | — |  |
| ingest/source | 14 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/source-game-views | 8 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/source-roster-bindings | 13 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/start-local | 2 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/store | 11 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/summary-fidelity | 4 | 有必要 | K10 | 阶段11任务1（规划器改用新引擎）、任务2（依赖表由定义推导） |  |
| ingest/tavern-public-tiers | 7 | 没必要 | N3 | — |  |
| ingest/tavern-upgrade-evidence | 19 | 没必要 | N3 | — | # L3 |
| ingest/tavern-upgrade-http | 9 | 没必要 | N3 | — |  |
| ingest/tavern-upgrade-rule | 21 | 没必要 | N3 | — | # |
| ingest/upcoming-opponents | 2 | 有必要 | S3 | 阶段16（伴侣领域），可提前 | † |
| ingest/upgrade-resource-proof | 8 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/verified-card-catalog | 5 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| ingest/website-pairing | 4 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/website-proxy | 2 | 有必要 | S1 | 阶段16（伴侣领域）；服务端不依赖新引擎，可提前 |  |
| ingest/website-room-events | 3 | 有必要 | S2 | 阶段16（伴侣领域），可提前；写入房间的部分（room-consumer、website-room-events）等阶段08 |  |
| integration/accepted-birds | 12 | 没必要 | N2 | — | # L1 |
| integration/account-auth | 16 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † # L3 |
| integration/account-identity-cli | 6 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † L1 |
| integration/account-seat-recovery | 7 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † L2 |
| integration/accounts-admin-cli | 6 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 |  |
| integration/achievement-discussions | 3 | 有必要 | C1 | 阶段16，可提前 | † L1 |
| integration/animal-catalog-http | 3 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| integration/animal-discussion-sections | 2 | 有必要 | C1 | 阶段16，可提前 | † L1 |
| integration/animal-feedback-http | 5 | 有必要 | C2 | 阶段16，可提前 | † |
| integration/animal-history-generators | 1 | 有必要 | H2 | 阶段10（已保存数据转换）后 | † |
| integration/animal-stats-http | 6 | 有必要 | H2 | 阶段10（已保存数据转换）后 | # |
| integration/attachments | 6 | 有必要 | C1 | 阶段16，可提前 | † # |
| integration/auto-score-skills | 11 | 有必要 | K3 | 阶段03已完成，可立即写 | # L1 |
| integration/battletag-session | 7 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | # L2 |
| integration/bird-battle-reports | 16 | 没必要 | N2 | — | # L1 |
| integration/boost-moderation | 5 | 有必要 | C1 | 阶段16，可提前 | † |
| integration/catalog-route | 2 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| integration/combat-reader-audit | 9 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 |  |
| integration/combat-reports | 9 | 有必要 | K5 | 阶段04已完成，可立即写 | # |
| integration/demo-observer | 23 | 有必要 | K7 | 阶段07任务1、2 | # |
| integration/demo-refresh-tutorial | 2 | 有必要 | K7 | 阶段07任务1、2 | # |
| integration/demo-rooms | 23 | 有必要 | K7 | 阶段07任务1、2 | † # L1 |
| integration/demo-views | 54 | 有必要 | K7 | 阶段07任务1、2 | # |
| integration/discussion-expiry | 2 | 有必要 | C1 | 阶段16，可提前 |  |
| integration/discussion-opposition | 1 | 有必要 | C1 | 阶段16，可提前 |  |
| integration/discussion-opposition-threshold | 1 | 有必要 | C1 | 阶段16，可提前 |  |
| integration/discussion-quota-rewards | 6 | 有必要 | C1 | 阶段16，可提前 | † |
| integration/discussion-recommendations | 3 | 有必要 | C1 | 阶段16，可提前 | † |
| integration/discussion-reward-counts | 1 | 有必要 | C1 | 阶段16，可提前 |  |
| integration/discussion-reward-validity | 9 | 有必要 | C1 | 阶段16，可提前 | L2 |
| integration/discussions-votes | 3 | 有必要 | C1 | 阶段16，可提前 | L1 |
| integration/elephant-automatic | 3 | 没必要 | N2 | — | # |
| integration/elimination-order | 16 | 有必要 | K5 | 阶段04已完成，可立即写 | L1 |
| integration/finish-match-http | 1 | 有必要 | K6 | 阶段06（进行中）完成后 |  |
| integration/fox-knowledge | 15 | 有必要 | K4 | 阶段04已完成，可立即写 | # L1 |
| integration/gameplay-achievements-http | 12 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | † # |
| integration/global-invites | 2 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † |
| integration/god-bureau-http | 6 | 有必要 | H3 | 阶段16，可提前（读取结算的部分等阶段08） | † |
| integration/historical-rules-versions | 4 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | † # L2 |
| integration/ingest-combat-adapter | 8 | 有必要 | K12 | 阶段05已完成，可立即写；结算路径部分等阶段06 |  |
| integration/invite-revocation | 2 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 |  |
| integration/management-applications-http | 7 | 有必要 | C2 | 阶段16，可提前 | † |
| integration/management-login-file | 3 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 |  |
| integration/meng-site | 1 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | skip |
| integration/monkey-achievements-http | 4 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | † # L1 |
| integration/notifications-http | 7 | 有必要 | C3 | 阶段16，可提前 | † |
| integration/oracle-assets-auth | 1 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † |
| integration/pangolin-lion-flow | 2 | 没必要 | N2 | — | # |
| integration/passive-skills | 17 | 没必要 | N2 | — | # L3 |
| integration/postgame-armor-checks | 11 | 有必要 | K6 | 阶段06（进行中）完成后 | # L1 |
| integration/postgame-combat-checks | 11 | 有必要 | K6 | 阶段06（进行中）完成后 | # L1 |
| integration/presence | 37 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 | # L3 |
| integration/profile-privacy | 4 | 有必要 | A2 | 阶段16，可提前 | † # L1 |
| integration/public-profile | 6 | 有必要 | A2 | 阶段16，可提前 | † # L1 |
| integration/rabbit-confirmation | 1 | 有必要 | K4 | 阶段04已完成，可立即写 | # |
| integration/refresh-coins-http | 25 | 有必要 | A3 | 阶段16，可提前 | † # |
| integration/release-http | 5 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| integration/reward-redemption-http | 6 | 有必要 | A3 | 阶段16，可提前 | † L1 |
| integration/room-stream-cookie | 1 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 |  |
| integration/rooster-skills | 22 | 没必要 | N2 | — | # L2 |
| integration/seat-inheritance | 5 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 | L1 |
| integration/sequential-draft | 14 | 有必要 | K2 | 阶段02已完成，可立即写；“首局可抽/发布池”部分等阶段10任务2（status 与 firstGameDrawable 取代旧表） | # L2 |
| integration/server | 4 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 |  |
| integration/server-timezone | 1 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| integration/short-profile-links | 12 | 有必要 | A2 | 阶段16，可提前 | † |
| integration/short-room-links | 7 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 | L2 |
| integration/site-supervisor | 15 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| integration/site-task-registration | 3 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| integration/site-task-runner | 8 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| integration/skill-collaboration | 18 | 有必要 | K4 | 阶段04已完成，可立即写 | # L1 |
| integration/skill-notification-override | 11 | 有必要 | K4 | 阶段04已完成，可立即写 | # |
| integration/skill-visibility | 25 | 有必要 | K8 | 对局中部分可立即写；“结算后公开”部分等阶段06 | # L1 |
| integration/skunk-armor-entry | 4 | 没必要 | N3 | — | # |
| integration/sponsorships-http | 5 | 有必要 | C2 | 阶段16，可提前 | † |
| integration/sqlite-persistence | 2 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| integration/sse-publish | 1 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 |  |
| integration/tavern-founder-invites | 3 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † |
| integration/tournament | 27 | 有必要 | K6 | 阶段06（进行中）完成后 | # L3 |
| integration/tutorial-refresh-reward | 5 | 有必要 | K7 | 阶段07任务1、2 | † # |
| integration/tutorial-version-certification | 1 | 有必要 | K7 | 阶段07任务1、2 | † |
| integration/two-step-execution | 21 | 有必要 | K4 | 阶段04已完成，可立即写 | # L1 |
| integration/windows-launcher | 3 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| lion-demo-review | 6 | 有必要 | K7 | 阶段07任务1、2 | † L1 |
| live-dev | 60 | 有必要 | S4 | 阶段16（伴侣领域），可提前；不依赖新引擎 | L7 |
| live-dev-loadout | 3 | 有必要 | S4 | 阶段16（伴侣领域），可提前；不依赖新引擎 |  |
| live-dev-website | 4 | 有必要 | S4 | 阶段16（伴侣领域），可提前；不依赖新引擎 | # |
| maintenance-governance | 9 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 | # L1 |
| manual-demo-facts | 4 | 有必要 | K7 | 阶段07任务1、2 | # |
| migration-dry-run | 2 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） |  |
| new-lion-survivor | 23 | 错误 | E1 | — | # L3 含错误条目 |
| publish-update-cli | 5 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | † |
| rabbit-notification-window | 6 | 有必要 | K4 | 阶段04已完成，可立即写 | # |
| release-module-bundle | 8 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 | † # |
| release-pipeline | 12 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 | † |
| settlement-facts-http | 3 | 有必要 | K6 | 阶段06（进行中）完成后 |  |
| settlement-facts-ui | 6 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| signing-key-location | 2 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 |  |
| startup-snapshot | 3 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| test-bot-room | 4 | 有必要 | K7 | 阶段07任务1、2 |  |
| ui/account-assets | 17 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/account-protection | 5 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/achievement-previews | 15 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/achievement-progress-ui | 10 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/achievement-reports-ui | 9 | 有必要 | K11 | 阶段11任务3（铸币上限进事实池） |  |
| ui/achievement-visibility-ui | 2 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/animal-card-front | 5 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/animal-credit-feedback | 17 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/animal-detail | 29 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † # L2 |
| ui/animal-history | 10 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † L2 |
| ui/animal-history-lazy | 3 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/animal-interactions | 5 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/animal-reference-preview | 9 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/animal-refresh-ui | 28 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） |  |
| ui/animal-revision-credits | 5 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/animal-stats-motion | 7 | 没必要 | N4 | — | † |
| ui/application-conversations-ui | 1 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/application-review | 25 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † L1 |
| ui/armor-ledger-ui | 6 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # L1 |
| ui/art-crops | 2 | 没必要 | N4 | — | † |
| ui/assistant-referee-history | 6 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | L2 |
| ui/battletag-copy-ui | 12 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/bear-target-ui | 8 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # L1 |
| ui/beijing-time-ui | 1 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/beta-test-room-ui | 13 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/bird-skills-ui | 28 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # L1 |
| ui/bureau-navigation | 4 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/card-visuals-lazy | 6 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 |  |
| ui/catalog-card-interaction | 13 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/catalog-discussion-sources | 3 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/catalog-ui | 26 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/coin-cap-roster | 3 | 有必要 | K11 | 阶段11任务3（铸币上限进事实池） | † |
| ui/coin-distribution-ui | 11 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/combat-automatic-forms | 2 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/commemorative-achievements-ui | 7 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/companion-authorize | 4 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/copied-lineup-state | 6 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/damage-revision | 3 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） |  |
| ui/demo-guide-ui | 89 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/demo-later-round-notifications | 2 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/demo-loader | 4 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） |  |
| ui/demo-observer-controls | 10 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/demo-rabbit-rounds | 6 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/demo-render-ui | 14 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/demo-toolbar-ui | 67 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/dimensional-identity | 5 | 没必要 | N4 | — | † |
| ui/discussion-expiry-ui | 9 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/discussions-ui | 100 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † # L4 |
| ui/divine-office-ui | 30 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † L1 |
| ui/dog-report-ice-block-ui | 1 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/draw-presentation-timing | 22 | 没必要 | N4 | — | L2 |
| ui/early-game-end | 1 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/elephant-automatic | 2 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/finish-match-ui | 3 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/form-drafts-ui | 2 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） |  |
| ui/formal-binding-wait | 3 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/formal-companion-ui | 61 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # L2 |
| ui/formal-execution-review-ui | 14 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/formal-upgrade-review-ui | 14 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/fox-target-registration | 4 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/frontend-reminders | 6 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † L1 |
| ui/frontend-standings | 1 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/god-borrow-navigation | 7 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/god-bureau-page | 16 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † L1 |
| ui/god-round-eight-binding-ui | 4 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/god-service-achievements-ui | 8 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/hero-selection-preview | 23 | 有必要 | P4 | 阶段16，可提前 | † |
| ui/history-archive | 4 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/history-identity | 34 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † L2 |
| ui/ingest-review-reminder | 11 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/ingest-review-ui | 19 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/invite-records-ui | 14 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/judge-skill-edit | 5 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/judge-work-reminders | 26 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # L1 |
| ui/leaderboard-precision | 3 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） |  |
| ui/lion-survivor-ui | 9 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/lobby-presets | 2 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/management-application-ui | 15 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/manual-evidence | 8 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/monkey-achievements-ui | 7 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/monkey-predictions | 17 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/native-effects | 16 | 没必要 | N4 | — | † |
| ui/new-animal-achievements-ui | 1 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/notifications-ui | 30 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/offline-reseat-client | 15 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † L1 |
| ui/oracle-gate-ui | 20 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/pairing-handoff | 6 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/phase-progress-status | 17 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # L1 |
| ui/pick-progress-layout | 9 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/player-loadout | 4 | 有必要 | P4 | 阶段16，可提前 |  |
| ui/player-random-controls | 10 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/postgame-combat-ui | 9 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # L2 |
| ui/postgame-ui | 23 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/pregame-ui | 13 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） |  |
| ui/prestige-materials | 15 | 没必要 | N4 | — | † |
| ui/profile-history-ui | 13 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/profile-navigation | 19 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † L1 |
| ui/profile-privacy-ui | 6 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/profile-ui | 84 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † # L2 |
| ui/pufferfish-reflection | 3 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/quick-elimination | 18 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） |  |
| ui/random-player-selection | 8 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/reflection-reference | 5 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/reflection-ui | 9 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/refresh-coins-ledger-ui | 3 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/refresh-wallet-ui | 20 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † L1 |
| ui/reminder-audio | 6 | 没必要 | N4 | — | † |
| ui/role-catalog | 7 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † |
| ui/room-reconnect-client | 19 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/roster-effects-motion | 5 | 没必要 | N4 | — | † |
| ui/roster-hero-arrival-lifecycle | 6 | 有必要 | P4 | 阶段16，可提前 | † |
| ui/roster-leaderboard-order | 3 | 有必要 | P4 | 阶段16，可提前 | † |
| ui/roster-record | 11 | 有必要 | P4 | 阶段16，可提前 | † |
| ui/seat-inheritance-ui | 7 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † |
| ui/selection-preview-categories | 3 | 有必要 | P4 | 阶段16，可提前 | † |
| ui/sequential-draft-ui | 21 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # L1 |
| ui/settlement-adjustments-ui | 4 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # |
| ui/settlement-public-skills | 10 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/settlement-scoreboard | 15 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | # L1 |
| ui/skill-card-wheel | 4 | 没必要 | N4 | — |  |
| ui/skunk-armor-entry | 3 | 没必要 | N3 | — | # |
| ui/skunk-rule-link | 14 | 有必要 | P1 | 阶段12任务4（图鉴由引擎构建）之后；涉及臭鼬/鸳鸯/河豚文案的等阶段08任务5 | † # |
| ui/sponsorship-ui | 10 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/tavern-founder-ui | 5 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/theme-assets-loading | 18 | 没必要 | N4 | — | † L3 |
| ui/tournament-modules | 8 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # L1 |
| ui/tutorial-versions-ui | 10 | 有必要 | P3 | 阶段16，可提前（历史/战绩显示等阶段10） | † |
| ui/two-step-execution-ui | 34 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # |
| ui/viper-immune-record-ui | 7 | 有必要 | P2 | 阶段09任务1（先写页面守护再改表单）；须先完成阶段08；不得新增 DOM 依赖（README 第8节第7条） | † # L1 |
| ui/viper-registration-details | 2 | 有必要 | K8 | 对局中部分可立即写；“结算后公开”部分等阶段06 | † # |
| unit/accepted-achievements-migration | 2 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） |  |
| unit/accepted-birds-migration | 3 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） |  |
| unit/accepted-gameplay-achievements | 10 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | # |
| unit/accepted-topics-skills | 13 | 没必要 | N2 | — | # L1 |
| unit/account-achievement-pagination | 6 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 |  |
| unit/account-achievement-privacy | 4 | 有必要 | A2 | 阶段16，可提前 |  |
| unit/account-applications | 7 | 有必要 | C2 | 阶段16，可提前 |  |
| unit/account-http | 3 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 |  |
| unit/account-identities-migration | 20 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | L4 |
| unit/account-identity-certification | 5 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | L2 |
| unit/account-privacy | 6 | 有必要 | A2 | 阶段16，可提前 |  |
| unit/account-skill-impact | 19 | 有必要 | H2 | 阶段10（已保存数据转换）后 | # L2 |
| unit/account-stats | 28 | 有必要 | H2 | 阶段10（已保存数据转换）后 | # L2 |
| unit/account-stats-pagination | 10 | 有必要 | H2 | 阶段10（已保存数据转换）后 | # |
| unit/accounts | 58 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | L9 |
| unit/achievement-catalog | 2 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | † |
| unit/achievement-discussions | 7 | 有必要 | C1 | 阶段16，可提前 | L1 |
| unit/achievement-events | 7 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | L2 |
| unit/achievement-naming-credits | 4 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） |  |
| unit/achievement-notifications | 15 | 有必要 | C3 | 阶段16，可提前 | L2 |
| unit/achievement-reports | 11 | 有必要 | K11 | 阶段11任务3（铸币上限进事实池） | L1 |
| unit/animal-discussion-sections | 8 | 有必要 | C1 | 阶段16，可提前 | L1 |
| unit/animal-feedback | 14 | 有必要 | C2 | 阶段16，可提前 |  |
| unit/animal-refresh | 17 | 有必要 | K2 | 阶段02已完成，可立即写；“首局可抽/发布池”部分等阶段10任务2（status 与 firstGameDrawable 取代旧表） | # |
| unit/animal-stats | 19 | 有必要 | H2 | 阶段10（已保存数据转换）后 | # L3 |
| unit/assistant-referee-migration | 2 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） |  |
| unit/assistant-referee-participation | 6 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 |  |
| unit/battletag | 4 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 |  |
| unit/battletag-parity | 4 | 没必要 | N4 | — | L1 |
| unit/bear-target-selection | 12 | 有必要 | K3 | 阶段03已完成，可立即写 | # |
| unit/bird-skills | 13 | 没必要 | N2 | — | # L2 |
| unit/business-time | 4 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| unit/commemorative-achievements | 9 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 |  |
| unit/companion-update-access | 1 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 |  |
| unit/concurrent-draft | 18 | 有必要 | K2 | 阶段02已完成，可立即写；“首局可抽/发布池”部分等阶段10任务2（status 与 firstGameDrawable 取代旧表） | # L2 |
| unit/deer-condition | 4 | 没必要 | N2 | — | # |
| unit/demo | 18 | 有必要 | K7 | 阶段07任务1、2 | # L1 |
| unit/demo-combat-targets | 2 | 有必要 | K7 | 阶段07任务1、2 | # |
| unit/discussion-boost-moderation | 16 | 有必要 | C1 | 阶段16，可提前 | L2 |
| unit/discussion-boosts | 4 | 有必要 | C1 | 阶段16，可提前 |  |
| unit/discussion-expiry | 8 | 有必要 | C1 | 阶段16，可提前 |  |
| unit/discussion-governance-migration | 1 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） |  |
| unit/discussion-migrations | 6 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | L2 |
| unit/discussion-opposition | 7 | 有必要 | C1 | 阶段16，可提前 | L1 |
| unit/discussion-opposition-threshold | 11 | 有必要 | C1 | 阶段16，可提前 | L1 |
| unit/discussion-recommendations | 12 | 有必要 | C1 | 阶段16，可提前 |  |
| unit/discussion-self-votes | 11 | 有必要 | C1 | 阶段16，可提前 |  |
| unit/discussion-vote-events | 4 | 有必要 | C1 | 阶段16，可提前 | L1 |
| unit/discussions | 71 | 有必要 | C1 | 阶段16，可提前 | L4 |
| unit/divine-office | 10 | 有必要 | H3 | 阶段16，可提前（读取结算的部分等阶段08） | # L2 |
| unit/dog-ice-block | 7 | 没必要 | N2 | — | # L2 |
| unit/duck-binding-lifecycle | 9 | 没必要 | N2 | — | # L1 |
| unit/duck-connected-settlement | 7 | 没必要 | N2 | — | # 含错误条目 |
| unit/duck-wolf-rework | 15 | 没必要 | N2 | — | # 含错误条目 |
| unit/early-settlement | 2 | 有必要 | K6 | 阶段06（进行中）完成后 | # |
| unit/elephant-automatic | 11 | 没必要 | N2 | — | # |
| unit/finish-match | 7 | 有必要 | K6 | 阶段06（进行中）完成后 | # |
| unit/first-round-draw | 3 | 有必要 | K2 | 阶段02已完成，可立即写；“首局可抽/发布池”部分等阶段10任务2（status 与 firstGameDrawable 取代旧表） | # L1 |
| unit/flamingo-goshawk | 19 | 没必要 | N2 | — | # L1 |
| unit/formal-oracle-config | 1 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 |  |
| unit/founder-identity | 6 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † |
| unit/gameplay-achievement-store | 7 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 |  |
| unit/gameplay-achievements | 25 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | # L3 |
| unit/god-bureau | 20 | 有必要 | H3 | 阶段16，可提前（读取结算的部分等阶段08） | L2 |
| unit/god-bureau-privacy | 5 | 有必要 | H3 | 阶段16，可提前（读取结算的部分等阶段08） | L1 |
| unit/god-engine | 21 | 有必要 | K2 | 阶段02已完成，可立即写；“首局可抽/发布池”部分等阶段10任务2（status 与 firstGameDrawable 取代旧表） | # L3 |
| unit/god-skills | 21 | 没必要 | N2 | — | # |
| unit/historical-rules-versions | 7 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） | # L1 |
| unit/history-room-summary | 8 | 有必要 | K6 | 阶段06（进行中）完成后 |  |
| unit/judge-skill-revision | 11 | 有必要 | K3 | 阶段03已完成，可立即写 | # |
| unit/lion-forest-achievement | 4 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 |  |
| unit/lion-projection | 1 | 有必要 | K8 | 对局中部分可立即写；“结算后公开”部分等阶段06 | # |
| unit/lion-survivor-domain | 9 | 没必要 | N2 | — | # L2 |
| unit/management-applications | 10 | 有必要 | C2 | 阶段16，可提前 |  |
| unit/management-login | 7 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 |  |
| unit/million-pounds-achievement | 6 | 有必要 | K11 | 阶段11任务3（铸币上限进事实池） |  |
| unit/monkey-achievements | 11 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | # L1 |
| unit/monkey-predictions | 5 | 没必要 | N2 | — | # L1 |
| unit/mouse-collision | 8 | 没必要 | N2 | — | # |
| unit/mouse-condition | 4 | 没必要 | N2 | — | # |
| unit/new-achievement-topics-migration | 6 | 有必要 | A4 | 阶段10之后（转换完成后再确认哪些迁移仍在启动时运行） |  |
| unit/new-animal-achievements | 20 | 有必要 | H1 | 读取已确认结算的部分：阶段08（切换）后；铸币类：阶段11任务3 | # L2 |
| unit/notifications | 20 | 有必要 | C3 | 阶段16，可提前 | L1 |
| unit/offline-reseat | 25 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 | # L3 |
| unit/oracle-deployment | 5 | 没必要 | N4 | — | † skip |
| unit/oracle-gate | 42 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | L1 |
| unit/postgame-preparation | 20 | 有必要 | K6 | 阶段06（进行中）完成后 | # L3 |
| unit/pregame-preparation | 13 | 有必要 | K3 | 阶段03已完成，可立即写 | # |
| unit/pregame-withdrawal | 11 | 有必要 | K3 | 阶段03已完成，可立即写 | # |
| unit/public-data-ignore | 1 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 |  |
| unit/pufferfish-reflection | 17 | 没必要 | N2 | — | # L1 含错误条目 |
| unit/reflection-execution | 22 | 有必要 | K4 | 阶段04已完成，可立即写 | # |
| unit/refresh-coin-distribution | 8 | 有必要 | A3 | 阶段16，可提前 |  |
| unit/refresh-coin-protection | 12 | 有必要 | A3 | 阶段16，可提前 |  |
| unit/refresh-coins | 25 | 有必要 | A3 | 阶段16，可提前 | L2 |
| unit/restore-judge-tutorial | 1 | 有必要 | K7 | 阶段07任务1、2 | † L1 |
| unit/role-rules-1007 | 12 | 没必要 | N2 | — | † # L6 |
| unit/room-management | 7 | 有必要 | K1 | 命令层部分：阶段02已完成，可立即写；HTTP/SSE 部分：阶段08任务1（服务切换）后 | # L1 |
| unit/seat-history-stats | 1 | 有必要 | H2 | 阶段10（已保存数据转换）后 | # |
| unit/server-cli | 4 | 有必要 | O1 | 阶段16（备份与部署领域），可提前 | † |
| unit/skills | 18 | 没必要 | N2 | — | # 含错误条目 |
| unit/skills-audit | 13 | 没必要 | N2 | — | # 含错误条目 |
| unit/skills-revisions | 10 | 没必要 | N2 | — | # L1 |
| unit/skills-stage | 6 | 没必要 | N2 | — | # L1 |
| unit/skunk-auto-passive | 9 | 没必要 | N2 | — | # L1 |
| unit/skunk-reflection | 31 | 没必要 | N2 | — | # 含错误条目 |
| unit/skunk-single-hit | 12 | 没必要 | N2 | — | # L4 |
| unit/smoke-schedule | 3 | 没必要 | N1 | — |  |
| unit/sponsorships | 10 | 有必要 | C2 | 阶段16，可提前 |  |
| unit/standings | 17 | 有必要 | K6 | 阶段06（进行中）完成后 | # |
| unit/tavern-founder-identity | 7 | 有必要 | A1 | 阶段16任务1（补清单）后；代码不依赖新引擎，可提前 | † |
| unit/test-runner | 9 | 没必要 | N1 | — |  |
| unit/tutorial-versions | 4 | 有必要 | K7 | 阶段07任务1、2 | † L1 |
| unit/viper-immune-record | 14 | 没必要 | N2 | — | # L1 |
| unit/website-discussions | 5 | 有必要 | C1 | 阶段16，可提前 |  |
| windows-lightweight-package | 5 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 |  |
| windows-optional-runtime | 4 | 有必要 | U1 | 阶段16（更新与发布领域）；阶段18任务3（Mac 平台抽象）之前必须已有 | † |

## C#

| 旧文件 | 行数 | 归类 | 组 |
|---|---|---|---|
| battle-collector/tests/Zoo.Collector.CardMetadata.Tests/RarityChecks.cs | 33 | 有必要 | CS4 |
| battle-collector/tests/Zoo.Collector.IdentityBridge.Tests/NativeWarbandSummaryChecks.cs | 186 | 有必要 | CS2 |
| battle-collector/tests/Zoo.Collector.IdentityBridge.Tests/PartyRosterChecks.cs | 134 | 有必要 | CS2 |
| battle-collector/tests/Zoo.Collector.IdentityBridge.Tests/PartyWatchChecks.cs | 55 | 有必要 | CS2 |
| battle-collector/tests/Zoo.Collector.IdentityBridge.Tests/PublicCombatCacheChecks.cs | 154 | 有必要 | CS2 |
| battle-collector/tests/Zoo.Collector.Tests/BattlestreamClassificationChecks.cs | 78 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/CoinCapChecks.cs | 129 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/CombatPairingChecks.cs | 51 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/DarkGiftChecks.cs | 152 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/DetailedProcessChecks.cs | 108 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/EliminationEvidenceChecks.cs | 319 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/EntityKeywordChecks.cs | 155 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/EventDetailChecks.cs | 190 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/EventSemanticsChecks.cs | 120 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/ExtendedObservationChecks.cs | 53 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/GameStateChecks.cs | 43 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/GeneratedRegexChecks.cs | 58 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/GrowthCounterChecks.cs | 181 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/HandLockChecks.cs | 122 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/HeroCleanupChecks.cs | 90 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/HeroCombatSettlementChecks.cs | 112 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/HeroSelectionChecks.cs | 262 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/IdentityMetadataChecks.cs | 46 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/LocalConcessionChecks.cs | 75 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/LogFieldCatalogChecks.cs | 34 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/NativeWarbandSummaryChecks.cs | 204 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/ObjectiveProgressChecks.cs | 34 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/OriginChecks.cs | 292 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/ParserCompatibilityChecks.cs | 110 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/PartyRosterClientChecks.cs | 151 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/PlayerLoadoutChecks.cs | 250 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/PowerIdentityChecks.cs | 152 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/PowerMetadataChecks.cs | 100 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/PublicCombatHistoryChecks.cs | 175 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/PublicCombatMemoryChecks.cs | 195 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/QuestChecks.cs | 103 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/RealEconomyAudit.cs | 71 | 没必要 | CN1 |
| battle-collector/tests/Zoo.Collector.Tests/RealPlayerAudit.cs | 61 | 没必要 | CN1 |
| battle-collector/tests/Zoo.Collector.Tests/RecruitmentCounterAudit.cs | 39 | 没必要 | CN1 |
| battle-collector/tests/Zoo.Collector.Tests/RecruitmentCounterChecks.cs | 421 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/RecruitmentTraceChecks.cs | 350 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/ReplayStateChecks.cs | 50 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/SelectionReplayChecks.cs | 33 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/SemanticFactChecks.cs | 470 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/SessionContextChecks.cs | 76 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/ShopActionParserChecks.cs | 48 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/ShopSnapshotExtractorChecks.cs | 61 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/SparseDefinitionChecks.cs | 63 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/TavernUpgradeAffordabilityChecks.cs | 320 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/TrinketTraceChecks.cs | 128 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/UnusedLogChecks.cs | 88 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/UsefulLogObservationChecks.cs | 68 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Tests/ZoneLobbyAccountsChecks.cs | 292 | 有必要 | CS1 |
| battle-collector/tests/Zoo.Collector.Windows.Tests/BattlestreamDisplayChecks.cs | 89 | 有必要 | CS3 |
| battle-collector/tests/Zoo.Collector.Windows.Tests/CurrentGameBootChecks.cs | 206 | 有必要 | CS3 |
| battle-collector/tests/Zoo.Collector.Windows.Tests/LogObservationDisplayChecks.cs | 33 | 有必要 | CS3 |
| battle-collector/tests/Zoo.Collector.Windows.Tests/MetadataReadScheduleChecks.cs | 21 | 有必要 | CS3 |
| zoo-platform/tests/Zoo.Agent.Tests/ArchiveRangeChecks.cs | 74 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/BatchChecks.cs | 226 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/CardDataAuthorizationChecks.cs | 103 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/CardDataChecks.cs | 171 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/ClosedNativeGameChecks.cs | 228 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/CoalescingChecks.cs | 216 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/CoinCapTransportChecks.cs | 138 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/CollectorFailureChecks.cs | 34 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/CompactWireChecks.cs | 86 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/CurrentGameBootstrapChecks.cs | 453 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/DarkGiftTransportChecks.cs | 76 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/DirectoryChangeChecks.cs | 228 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/DirectoryConnectionChecks.cs | 169 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/EliminationSettlementTransportChecks.cs | 36 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/ExitCaptureIntentChecks.cs | 113 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/HandLockTransportChecks.cs | 72 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/IdleCoverageChecks.cs | 70 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestCompanionContextChecks.cs | 186 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2CaptureGateChecks.cs | 27 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2Checks.cs | 48 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2DeadlineChecks.cs | 116 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2ErrorStatusChecks.cs | 181 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2MapperChecks.cs | 96 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2SessionChecks.cs | 68 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2TransportChecks.cs | 218 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2UploadChecks.cs | 275 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2WebLoginChecks.cs | 437 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/IngestV2WebRecoveryChecks.cs | 446 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/IpcAccessChecks.cs | 74 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/KeywordProjectionChecks.cs | 118 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/LargeNativeDefinitionChecks.cs | 254 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/MatchmakingChecks.cs | 273 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/MatchmakingStatusChecks.cs | 89 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/NativeBoundaryChecks.cs | 113 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/NativeChecks.cs | 206 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/NativeConnectionIdentityChecks.cs | 237 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/NativeHandshakeWaitChecks.cs | 160 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/NativeStartupChecks.cs | 106 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/NativeTaskBindingChecks.cs | 202 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/NativeWarbandChecks.cs | 204 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/OracleLoginChecks.cs | 219 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/PartyRosterStatusChecks.cs | 231 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/PendingCommitChecks.cs | 244 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/PendingNativeRecoveryChecks.cs | 258 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/PlayerLoadoutTransportChecks.cs | 56 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/PublicCombatHistoryChecks.cs | 192 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/PublicCombatMemoryChecks.cs | 116 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/RealtimeChecks.cs | 180 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/RecruitPairingTransportChecks.cs | 124 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/RememberMeChecks.cs | 206 | 有必要 | CS6 |
| zoo-platform/tests/Zoo.Agent.Tests/SelectionPreviewPlanChecks.cs | 56 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/SelectionReportChecks.cs | 35 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/SelectionStatusChecks.cs | 77 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/SemanticChecks.cs | 422 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/SemanticSourceContextChecks.cs | 51 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/SnapshotDeduplicationChecks.cs | 124 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/UpdateRecoveryChecks.cs | 258 | 有必要 | CS7 |
| zoo-platform/tests/Zoo.Agent.Tests/UpdateShutdownChecks.cs | 132 | 有必要 | CS7 |
| zoo-platform/tests/Zoo.Agent.Tests/UpgradeBoundaryTransportChecks.cs | 79 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Agent.Tests/UploadAuthorizationRecoveryChecks.cs | 298 | 有必要 | CS5 |
| zoo-platform/tests/Zoo.Desktop.Tests/AgentExitChecks.cs | 124 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/AgentExitSessionChecks.cs | 134 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/AgentRecoveryChecks.cs | 181 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/AgentStartupChecks.cs | 237 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/CloseBehaviorChecks.cs | 30 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/DataDirectoryMigrationChecks.cs | 288 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/DefaultProfileChecks.cs | 67 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/HomePresentationChecks.cs | 143 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/LoadingQuipChecks.cs | 22 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/OrbWaveMotionChecks.cs | 134 | 没必要 | CN2 |
| zoo-platform/tests/Zoo.Desktop.Tests/OverlayInstanceChecks.cs | 97 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/OverlayOrbPlacementChecks.cs | 101 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/OverlayOrbPresentationChecks.cs | 117 | 没必要 | CN2 |
| zoo-platform/tests/Zoo.Desktop.Tests/OverlayReceiptChecks.cs | 22 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/PackageBoundaryChecks.cs | 74 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/ProtocolActivationChecks.cs | 55 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/RoomLifecycleChecks.cs | 100 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/StartupLoginChecks.cs | 73 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/UpdateClientChecks.cs | 341 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Desktop.Tests/WebLoginChecks.cs | 134 | 有必要 | CS8 |
| zoo-platform/tests/Zoo.Runtime.Deployment.Tests/Tests.cs | 195 | 有必要 | CS7 |
| zoo-platform/tests/Zoo.Update.Tests/CompanionProcessChecks.cs | 66 | 有必要 | CS7 |
| zoo-platform/tests/Zoo.Update.Tests/StagingAccessTests.cs | 316 | 有必要 | CS7 |
| zoo-platform/tests/Zoo.Update.Tests/Tests.cs | 993 | 有必要 | CS7 |

## 旧兼容条目（标题匹配 legacy / old saved / obsolete / v1 / 1007 等）

规则/房间/采集领域：不再重写（README 第4节第11条）。非规则领域按 Q3 的决定，每个文件后标了去向。

- **beta-test-rewards**（H1：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - legacy final-current fallbacks also exclude beta rooms
- **companion-download**（U1：保留（不是旧数据形状））
  - full companion download exports only verified portable files, reuses inputs and preserves the old archive on failure
- **companion-update-compression**（U1：保留（不是旧数据形状））
  - old clients receive the signed self-contained bridge until a capable client requests the optional runtime release
- **formal-account-import**（A4：并入“每个迁移一条”（Q4））
  - a legacy identity that completed normal registration retains its existing ID and password compatibility
- **formal-account-sync**（A4：并入“每个迁移一条”（Q4））
  - a historical judge badge without a completion stays V1 with its original earned date
  - deleted accounts, unclaimed legacy names and invitation-unbound identities are excluded
- **formal-automatic-achievements**（H1：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - automatic God yields no human service event even with a valid tag, retained role or legacy fallback
- **formal-automation**（K10：不重写）
  - a different attempt reopens a formerly completed requirement while legacy rooms keep their receipts
- **formal-beta-restart**（K6：不重写）
  - missing or invalid pregame declarations require fresh preparation instead of carrying old pending audit
- **formal-beta-v2-boundary-audit**（N1：不重写）
  - v2 runner and entrypoints stay outside the legacy runtime boundary
- **formal-beta-v2-config**（O1：保留（不是旧数据形状））
  - formal beta v2 config isolates ports and data from the legacy platform
  - formal beta v2 arguments reject legacy platform ports and repository data
  - formal beta v2 can opt into website account authentication without the legacy bridge
- **formal-beta-v2-smoke**（O1：保留（不是旧数据形状））
  - formal beta v2 smoke entry is independent of the legacy platform runner
- **formal-target-evidence**（N3：不重写）
  - Lion preserves historical directed declarations without reinterpreting their target
- **ingest/combat-evidence-boundaries**（N3：不重写）
  - legacy registration compatibility: a late ghost never silently preserves an automatic kill: a domain review blocks all settlement routes
  - legacy registration compatibility: late source conflict, opponent change and earlier death each reopen a previously applied kill
  - legacy registration compatibility: judge retention resolves only the current digest and materially changed evidence requires fresh review
  - legacy registration compatibility: a start-board conflict from a third player reopens the kill and boundary changes invalidate review
  - legacy registration compatibility: the existing manual removal resolves its review and survives serialized recovery without resurrection
  - legacy registration compatibility: v2 automatic rooster Ren waits for both actual round-end survivors and complete preceding kill scope
  - legacy registration compatibility: HTTP-supplied evidence markers cannot certify Ren, while an explicit judge correction remains authoritative
  - legacy registration compatibility: v2 lion never chooses a target from same-round event arrival or UUID order
  - legacy registration compatibility: an existing v2 manual lion target remains authoritative while unproven automatic candidates stay deferred
- **ingest/combat-ledger**（N3：不重写）
  - resolved legacy keep and explicit legacy withdrawal migrate human ownership and cannot be regenerated
  - old pending v2 reviews are superseded in place and replaced by one current version review
- **ingest/dog-scope**（N3：不重写）
  - dog scope rejects a retired scope and respects explicit request filtering without room mutation
- **ingest/gateway**（S1：不重写）
  - br-stream-v1 accepts real flush chunks and resets at ack+1 after uncertain retry
  - state-delta-v1 restores complete player snapshots before validation, hashing and persistence
- **ingest/lion-display**（N3：不重写）
  - pending, human kept, withdrawn, not-applicable and legacy states retain their own meanings
- **ingest/lion-ledger**（N3：不重写）
  - conflict restoration keeps suspension until a real current-digest choice and supersedes obsolete review
- **ingest/loadgen-stream**（N1：不重写）
  - loadgen stream matches state-delta-v1 field and new-player semantics
- **ingest/opening-deep-evidence**（N3：不重写）
  - late changed declared rounds or tribes pauses old real reports and allows only withdraw of the obsolete scope
- **ingest/opening-evidence**（N3：不重写）
  - fox binds its true target then records actual 7-board -3 once, independently of retired guard and automatic setting
- **ingest/pairing-proof**（S2：不重写）
  - snapshot keeps combat, result fallback, legacy unknown and explicit ghost evidence distinct
- **ingest/pangolin-evidence**（N3：不重写）
  - ordinary room actions, HTTP-shaped authority markers and the legacy capability cannot grant the new authority
  - a changed reflection direction suspends the old prohibition instead of leaving its obsolete penalty active
  - v2 C15 cannot fall back to the retired played-activity review entry
  - real evidence closes the native v2 execution even when the new engine never created a legacy collaboration
- **ingest/roster-panel-facts**（S3：不重写）
  - a legacy non-v2 companion still resolves its observed opponent and uses the compatible domain binding
- **ingest/rule-snapshot-channel**（S2：不重写）
  - legacy fixed JSON exposes the same manifest and chunks after restart without read-side writes
- **ingest/rule-snapshot-storage**（S2：不重写）
  - a legacy round with no pairing collection preserves unknown coverage instead of asserting an empty collection
  - a legacy round without coin-cap collection records unknown coverage in one extra missing chunk and keeps current complete rounds unchanged
  - fixed manifests survive restart, accept legacy full JSON and reject missing or corrupt chunks
- **ingest/settlement-ledger-domain**（K6：不重写）
  - legacy automatic panda overrides retire only in active games and preserve human rulings
- **ingest/tavern-upgrade-evidence**（N3：不重写）
  - reflection changes withdraw only the obsolete requirement and permit new evidence in the corrected direction
  - an obsolete or changed ability snapshot cannot authorize a new exception
  - … mechanically completes with real facts and no legacy collaboration or auto-referee
- **integration/accepted-birds**（N2：不重写）
  - hawk armor corrections update recipients and clear obsolete confirmations before settlement
- **integration/account-auth**（A1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - a registered identity uses its account name and cannot referee through a legacy bearer without tutorial certification
  - a stored legacy referee tutorial pass unlocks after three real games without reopening its demo
  - legacy cookies cannot log in; invitation registration with the same BattleTag retains seats and discussion ownership
- **integration/account-identity-cli**（A1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - dry run exercises real SQLite constraints while preserving all data and legacy JSON
- **integration/account-seat-recovery**（A1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - authenticated rejoin repairs one unbound ASCII-case legacy seat and restores its notification over HTTP and SSE
  - multiple matching legacy seats stay ambiguous and unclaimed
- **integration/achievement-discussions**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - mechanism API accepts new and change subtypes, defaults legacy requests and filters persisted edits
- **integration/animal-discussion-sections**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - animal section HTTP create and edit persist independently across restart, then legacy edit and deletion clear rows
- **integration/auto-score-skills**（K3：不重写）
  - old pending scoring requests stay manually reviewable after restore while new declarations auto-confirm
- **integration/battletag-session**（A1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - legacy sessions stay readable but cannot mutate rooms, skills or discussions until corrected
  - identity completion also persists with legacy JSON room storage
- **integration/bird-battle-reports**（N2：不重写）
  - old saved rooms gain an empty battle ledger, old God history keeps its identity and bird declarations count in progress
- **integration/demo-rooms**（K7：不重写）
  - a pending demo poll cannot restore the old room or its timer after the visitor exits
- **integration/discussion-reward-validity**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - startup migration removes legacy withdrawn rewards despite their retained first-adoption snapshots
  - authors may mark their own comments adopted but receive no planning reward, including legacy snapshots
- **integration/discussions-votes**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - legacy vote retries keep support and its Boost until explicitly cancelled
- **integration/elimination-order**（K5：不重写）
  - serialization preserves automatic-winner ownership and timing, while legacy first place remains manual
- **integration/fox-knowledge**（K4：不重写）
  - a saved field-wide notice for a fox still awaiting its opponent is retired on restore
- **integration/historical-rules-versions**（A4：并入“每个迁移一条”（Q4））
  - CLI dry run, backup, legacy migration and rerun operate only on isolated files
  - CLI refuses to apply while a service is listening and leaves database and legacy bytes intact
- **integration/monkey-achievements-http**（H1：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - God borrowed Monkey and copied Monkey credit the historical judge, including overtime and startup backfill
- **integration/passive-skills**（N2：不重写）
  - existing manual approvals are reused and a legacy pending duplicate is rejected as retained audit
  - old playing rooms acquire missing native passives once without changing settled history or totals
  - old playing God … creates a deferred passive on restore and keeps the first-game window
- **integration/postgame-armor-checks**（K6：不重写）
  - legacy settlement must complete missing armor and recheck after final-round corrections or withdrawals
- **integration/postgame-combat-checks**（K6：不重写）
  - restored settlement rooms may complete missing checks and legacy rooms retain an operable final check path
- **integration/presence**（K1：不重写）
  - old observing streams cannot preserve a new same-name judge registration after membership was revoked
  - legacy cross-round roster repair persists …
  - startup repairs and persists a legacy automatic departure without restoring an intentional leave
- **integration/profile-privacy**（A2：保留，每类合并为一条（阶段10不转换账号与社区表））
  - bureau privacy rejects non-boolean values and legacy privacy updates retain the directory preference
- **integration/public-profile**（A2：保留，每类合并为一条（阶段10不转换账号与社区表））
  - existing legacy profiles remain viewable without relaxing their invitation-bound login requirement
- **integration/reward-redemption-http**（A3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - unified coin redemption retains its receipt and credits once across repeated pasted codes and legacy retries
- **integration/rooster-skills**（N2：不重写）
  - correcting the final round excludes obsolete Yong facts while preserving the earliest valid score
  - legacy God metadata 24 remains read-only in settled history while a current rooster is a real animal
- **integration/seat-inheritance**（K1：不重写）
  - legacy lobby history and stale client inheritance fields cannot transfer old scores
- **integration/sequential-draft**（K2：不重写）
  - an already running old workflow-two round finishes its old draft and uses the new rules next game
  - an old saved lobby adopts the direct first-game draw; explicit old-workflow fixtures stay old
- **integration/short-room-links**（K1：不重写）
  - constructing and restoring old rooms fills missing codes, preserves saved codes and keeps codes stable
  - short and legacy sharing URLs both serve the tournament, including HEAD requests
- **integration/skill-collaboration**（K4：不重写）
  - old notifications restore as unacknowledged, persist individual alert acknowledgement, and do not reopen rejected alerts
- **integration/skill-visibility**（K8：不重写）
  - report ownership metadata separates ordinary and God copied skunk, and legacy ambiguity fails closed
- **integration/tournament**（K6：不重写）
  - legacy storage migrates seated entrants to active and never grants ownership to missing seats
  - workflow migration upgrades untouched lobby rooms and preserves legacy active games through restart and settlement
  - legacy pending skunk reports retain subthreshold losses and win/tie on approval without accumulating damage or fabricating events
- **integration/two-step-execution**（K4：不重写）
  - legacy execution requests preserve completed audit, while an uncompleted receipt explicitly upgrades to the new workflow
- **lion-demo-review**（K7：不重写）
  - pure receipt adapter cannot hide lion review; historical receipt-only decisions no longer suppress it
- **live-dev**（S4：不重写（S4 只留约5条））
  - a retired session cannot overwrite a new session even with a higher sequence
  - a gap or session interruption after the attack prevents legacy life reconciliation, including delayed delivery
  - legacy reconciliation ignores gaps before the attack, after the life update and in another source or session
  - legacy saved streams project existing life and incomplete histories without needing a replay
  - final placement accepts the legacy final status, prefers the explicit final field and never promotes terminal leaderboard values
  - legacy field observations remain available after updating an old saved stream
  - same-game client counter views merge as observed maxima without adding legacy counts or changing balance
- **maintenance-governance**（O1：保留（不是旧数据形状））
  - source guard limits new files while preserving legacy baseline
- **new-lion-survivor**（E1：不重写）
  - reflected decree needs actual completion instead of the obsolete combat-start proof
  - obsolete nonterminal, contradictory and wrong-window Lion proofs are all atomic rejections
  - repeated native, copied and symbiotic obsolete proofs cannot merge into a false penalty
- **ui/animal-detail**（P1：不重写）
  - retired pending table bookmarks return to the animal catalog
  - animal details keep feedback controls without the retired confirmation table
- **ui/animal-history**（P1：不重写）
  - 1007 history connects back to PDF rules and early missing-rule notices are updated
  - catalog and detail pages keep animal links without retired confirmation tables
- **ui/application-review**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - own canonical and legacy named profile URLs open the same private application thread
- **ui/armor-ledger-ui**（P2：不重写）
  - legacy reports join their unique player skill while a God report stays in the God record
- **ui/assistant-referee-history**（P2：不重写）
  - historical God labels and score owners use the archived names after later transfers
  - archived referee names are escaped and legacy rounds do not borrow the current auxiliary roster
- **ui/bear-target-ui**（P2：不重写）
  - legacy projections only infer public native bear immunity and never private copied abilities
- **ui/bird-skills-ui**（P2：不重写）
  - current two-tribe choices and legacy Naga choices populate declaration selectors correctly
- **ui/discussions-ui**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - animal editors place three design suggestions before separate benefit and downside bodies and retain legacy text
  - a legacy logged-in identity requires its BattleTag and keeps the existing token for completion
  - an expired token with a legacy nickname opens fresh login instead of an unusable completion flow
  - a legacy cookie follows the same token when its BattleTag was completed in another page
- **ui/divine-office-ui**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - unconfigured and legacy ready accounts start on the right-hand roaming option with both time sections collapsed
- **ui/draw-presentation-timing**（N4：不重写）
  - old room snapshots without a server start time honor their recorded local fallback
  - legacy workflow never starts the modern roll loop and unassigned judge rooms retry only once
- **ui/formal-companion-ui**（P2：不重写）
  - legacy rabbit exception preserves the participant and validates explicit numeric conditions
  - live roster supports simultaneous powers, replacement, removal and legacy capture fallback
- **ui/frontend-reminders**（P2：不重写）
  - legacy screenshot reminders ring only during play while game-action notifications can arrive before play
- **ui/god-bureau-page**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - separate date columns omit clock times and highlight only officiating dates, including legacy and missing dates
- **ui/history-identity**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - a logged-in legacy identity completes its BattleTag using the same token and role
  - short-code links restore identity, take precedence over old room parameters and stay short when switching identity
- **ui/judge-work-reminders**（P2：不重写）
  - a reply from an obsolete evidence revision does not restart the reminder
- **ui/offline-reseat-client**（P2：不重写）
  - an identity switch during room entry cannot apply a stale seat claim or reopen the old room
- **ui/phase-progress-status**（P2：不重写）
  - legacy games retain their settlement action while showing all eight registered places
- **ui/postgame-combat-ui**（P2：不重写）
  - pending kill facts disable final submission and obsolete final checks ask for a new review
  - private final checks remain limited to their owner and judges, including legacy settlement repair
- **ui/profile-navigation**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - the own-profile menu is current across canonical and legacy URLs and profile sections
- **ui/profile-ui**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - a legacy own-name query uses private data and canonicalizes to the named profile URL
  - legacy own profiles update the visible address without navigating or losing the section
- **ui/refresh-wallet-ui**（P3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - the legacy developer distribution link redirects to the own profile tab without reading a wallet
- **ui/sequential-draft-ui**（P2：不重写）
  - legacy bans display the complete roster and let judges select an offline participant for a proxy ban
- **ui/settlement-scoreboard**（P2：不重写）
  - legacy archived statistics without score history still support the current settlement preview
- **ui/theme-assets-loading**（N4：不重写）
  - a slow obsolete decode cannot replace the newer theme, and prepare follows the current theme
  - a late failure from the obsolete theme cannot replace the ready state or reject the current wait
  - homepage loading follows a theme switch and never releases on the obsolete assets
- **ui/tournament-modules**（P2：不重写）
  - legacy wire animal identities are pinned for every recorded rules release
- **ui/viper-immune-record-ui**（P2：不重写）
  - legacy projection still keeps every role 13 candidate while inferring the public native bear
- **unit/accepted-topics-skills**（N2：不重写）
  - legacy archived monkey winner/last declarations retain their previous three-point scoring
- **unit/account-identities-migration**（A4：并入“每个迁移一条”（Q4））
  - merges unbound legacy accounts into the existing BattleTag and preserves target credentials and valid sessions
  - legacy Boost rows without timestamps merge deterministically under a uniqueness constraint
  - standalone old rooms.json state also rejects alias collisions across seats
  - unbound legacy merging keeps the strongest distribution tier and adds consumed quotas
- **unit/account-identity-certification**（A4：并入“每个迁移一条”（Q4））
  - legacy topic vote schemas without direction keep their support and reason during alias consolidation
  - merging legacy accounts keeps the highest completion version and its date without resetting permanent achievement history
- **unit/account-skill-impact**（H2：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - explicitly unbound God with complete history is a zero sample while absent legacy binding stays unknown
  - ambiguous historical God source or missing bound data stays unknown
- **unit/account-stats**（H2：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - referee prerequisite includes legacy finished current only once and excludes live previews
  - legacy finished room uses engine result calculation rather than obsolete skill-result totals
- **unit/accounts**（A1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - legacy migration reserves matching BattleTags once but never authenticates an account without an invitation
  - registration claims an unbound legacy account using an invitation while preserving its ID and retiring old cookies
  - logout retires legacy mappings instead of silently logging the old cookie back in
  - migration cannot bind a new legacy token to an already registered account by name
  - legacy token conflicts roll back the newly created account atomically
  - legacy accounts may bind their first ordinary recovery invitation or upgrade to developer
  - local managed reset removes legacy credentials and allows login using the generated password
  - already bound legacy accounts cannot be reclaimed by another registration invitation
  - revocation preserves legacy identities without grant records and other active grants of the same identity
- **unit/achievement-discussions**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - mechanism proposals support both subtypes while legacy omitted types default to adjustment
- **unit/achievement-events**（H1：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - legacy candidates and old unlock records keep a single fallback without double counting recovered events
  - unlock percentages count registered people once, including private and registered legacy accounts
- **unit/achievement-notifications**（C3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - an uninvited legacy co-creator receives its existing achievement upon first registration binding
  - reconciliation skips uninvited legacy accounts and revoked identities
- **unit/achievement-reports**（K11：不重写）
  - new rooms and restored legacy current rounds default to an empty optional report list
- **unit/animal-discussion-sections**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - legacy bodies and old rows remain unchanged when the auxiliary section table is introduced
- **unit/animal-stats**（H2：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - confirmed legacy current is counted once, including engine calculation fallback
  - legacy result roles can restore missing picks without exposing private room data
  - legacy placements are recovered only from complete unique participant rankings
- **unit/battletag-parity**（N4：不重写）
  - BattleTag boundary and Unicode behavior exactly match frozen implementation
- **unit/bird-skills**（N2：不重写）
  - legacy single-tribe declarations normalize to the current tribe list
  - persisted legacy single-tribe facts still settle with the current name and original counts
- **unit/concurrent-draft**（K2：不重写）
  - legacy saves without personal confirmation metadata keep full BAN selections ready after restore and editing
  - PICK and later BAN use cumulative totals, highest settlement and last settlement even for legacy round-basis settings
- **unit/demo**（K7：不重写）
  - legacy demo settlement completes missing final combat checks before confirming scores
- **unit/discussion-boost-moderation**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - upgrade retracts legacy milestones invalidated by logged moderation without erasing ordinary withdrawal history
  - legacy milestone reconciliation respects re-support after moderation and the most recent invalidation
- **unit/discussion-migrations**（A4：并入“每个迁移一条”（Q4））
  - migrates only the two requested legacy proposal authors and restores BattleTag ownership
  - expands a legacy animal CHECK without losing topics, threaded comments or votes
- **unit/discussion-opposition**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - startup upgrades legacy support rows and retains opposition and reasons across repeated restarts
- **unit/discussion-opposition-threshold**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - legacy status constraints and retained opposition upgrade once with all children intact
- **unit/discussion-vote-events**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - internal legacy toggles and author self-votes record their source while keeping external support counts correct
- **unit/discussions**（C1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - legacy accepted support changes preserve original recipients before reward reconciliation
  - migrates legacy discussion tables and places existing topics in pending
  - legacy toggle comment votes retain their semantics across changed sessions
  - legacy token-only votes are cleared once while topics, comments, and new identity votes persist
- **unit/divine-office**（H3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - legacy unconfigured ready offices migrate to roaming while explicit choices, licenses and timetables remain intact
  - participation preserves exact Unicode names, supports current-only legacy settlements and rejects invalid finite data
- **unit/dog-ice-block**（N2：不重写）
  - legacy … cannot award dog survival with combat-start Ice Block
  - contradictory archived dog reports cannot fall back to a duplicate legacy combat record
- **unit/duck-binding-lifecycle**（N2：不重写）
  - historical God copied duck uses its saved host, copy and first-game timing rather than the new game context
- **unit/first-round-draw**（K2：不重写）
  - older workflow … excludes lion and monkey after first-game bans
- **unit/flamingo-goshawk**（N2：不重写）
  - goshawk legacy saved directed declarations remain compatible
- **unit/gameplay-achievements**（H1：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - legacy shared skillTrace supports detection without counting another player’s entries
  - legacy shared traces and repeated historical 苦命鸳鸯 awards retain the earliest confirmed date
  - 比翼双飞 legacy shared trace, earliest-date deduplication and separate 苦命鸳鸯 awards remain compatible
- **unit/god-bureau**（H3：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - legacy fallback counts known historical helpers but excludes judges who joined after settlement
  - finished current-only legacy settlements are counted once while an archive remains authoritative
- **unit/god-bureau-privacy**（H3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - bureau visibility defaults public and legacy privacy updates preserve the saved bureau preference
- **unit/god-engine**（K2：不重写）
  - God is a separate ninth scoring identity and old history remains unchanged on restore
  - old draw states without complete results cannot borrow, while stored active God declarations lock selection and redraw
  - legacy ongoing later games migrate a current symbiosis from settled totals without rewriting old games or completed finals
- **unit/historical-rules-versions**（A4：并入“每个迁移一条”（Q4））
  - explicit string and legacy numeric versions take precedence over historical inference
- **unit/lion-survivor-domain**（N2：不重写）
  - new current requests cannot be revised into historical direct targets or a different rule strategy
  - a saved unmarked declaration retains historical last-elimination semantics after restore without acquiring a new marker
- **unit/monkey-achievements**（H1：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - God needs the actual archived binding and owner; unknown historical judges never fall back to the present judge
- **unit/monkey-predictions**（N2：不重写）
  - legacy monkey winner and last-place declarations keep their original independent rewards
- **unit/new-animal-achievements**（H1：删（读旧房间/结算/成就记录，阶段10转换后无调用方））
  - legacy Turtle savings count separate legitimate entries even when their trace values are identical
  - lion self elimination uses actual targetless outcomes and keeps legacy execution, timing and immunity guards
- **unit/notifications**（C3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - recipient lookup normalizes Unicode and skips unavailable or uninvited legacy accounts
- **unit/offline-reseat**（K1：不重写）
  - an old lobby entrant remains a spectator if the replacement roster has already started
  - legacy cross-round released seats and missing draft participants repair …
  - a repaired legacy disconnect is consumed even if its player later moves, leaves and another membership change follows
- **unit/oracle-gate**（A1：保留，每类合并为一条（阶段10不转换账号与社区表））
  - existing databases migrate without accepting legacy acknowledgement-only L2 questions
- **unit/postgame-preparation**（K6：不重写）
  - legacy panda timing review stays optional without exposing private candidates
  - new rooms require an exact explicit omission list, while old rooms retain their confirmed transition
  - restored old rooms keep optional panda adjudication and new rooms persist the strict postgame gate
- **unit/pufferfish-reflection**（N2：不重写）
  - an explicit legacy living roster never revives absent players
- **unit/refresh-coins**（A3：保留，每类合并为一条（阶段10不转换账号与社区表））
  - new registrations and newly registered legacy names receive exactly three; historical accounts stay at zero
  - grant batch includes invitation-bound legacy accounts, excludes unregistered names, and replays the original recipient snapshot
- **unit/restore-judge-tutorial**（K7：不重写）
  - verified legacy passes preview without writes, persist below threshold, and recover idempotently
- **unit/role-rules-1007**（N2：不重写）
  - 1007 cat and rabbit are global declarations, include self, exclude bear, and keep two uses
  - 1007 pangolin affects every other player during rounds one and two, excluding its owner
  - 1007 fox accepts next-round timing and has three uses
  - 1007 fox may be approved as an early declaration before the next opponent is paired
  - 1007 viper awards rather than deducts when the confirmed poison target is itself
  - 1007 turtle halves positive skill effects and blocks negative ones on its owner
- **unit/room-management**（K1：不重写）
  - a legacy room automatically enrolls its creator and strips any judge session tokens from public output
- **unit/skills-revisions**（N2：不重写）
  - restored live snapshots suppress obsolete spider death notices while preserving history and legitimate status notices
- **unit/skills-stage**（N2：不重写）
  - v1 and rooms without phase retain their previous request compatibility
- **unit/skunk-auto-passive**（N2：不重写）
  - old playing skunks acquire one automatic activation while pending historical uses keep their original IDs
- **unit/skunk-single-hit**（N2：不重写）
  - legacy approved reports stay compatible but separate sub-ten losses and wins never accumulate
  - first-game God accepts confirmed blank timing, excludes early sources, and ignores legacy accumulation
  - immutable approved old role-twelve armor records remain readable without changing into reflection
  - an old approved parrot armor declaration remains historical armor after role twelve is reworked
- **unit/tutorial-versions**（K7：不重写）
  - unversioned completion rows and achievement-only certificates migrate to V1 even on a newer deployment
- **unit/viper-immune-record**（N2：不重写）
  - 旧版 workflow 1 的双毒液申报：其中一命中免疫选手时不再被拦，结算各命中分别计分
