# 新增登记种类步骤

先确认现有六种（声明、执行、战斗登记、事实登记、核对、结算）确实放不下：新动物的专属登记应当只在动物文件的 `registrations` 里声明，用现有种类就能显示。

1. 种类名加进 `src/main/server/engine/rules/declaration-types.d.ts` 的 `RegistrationKind`，服务端和页面共用这一处类型。
2. 服务端在 `src/main/server/engine/room/page/` 里产生这种条目（一个模块或现有模块加一段）：`kind`、`status`、`form`、`command`、`subject`、`blocking` 都要给；能不能提交与命令门禁用同一个函数判断。
3. 房间分区写测试：该出现时出现、提交后变为已完成、别的视角看不到；用机器人房间生成场景样本，`UPDATE_PUBLIC_ROOM_CONTRACTS=1` 写入 `src/test/contracts/public-room/`，提交说明写原因。
4. 页面新增 `src/main/web/room/registrations/<种类>.tsx`，在 `registrations/list.tsx` 的 `views` 里登记；需要的状态文字放 `labels.ts`。
5. 页面分区写组件测试，只读第 3 步的样本：画出来、填写、提交时发出的命令与样本里的 `command` 一致；多种状态写成一张表。
6. 页面不出现动物键，不自己判断该谁登记；边界检查（`check-rules-boundaries`）和 `check:types` 通过。
7. 演示与教程自动沿用新组件；在 beta 用机器人房间走到这种登记一次。

阶段 04 任务 6 核对（2026-11-18）：主站移入的六只新动物都只用现有种类。百灵鸟、电鳗用声明，考拉用声明与执行，蜣螂的记名投票用事实登记，变色龙用执行、声明与核对，犀牛只有执行通知；页面无需改动。
