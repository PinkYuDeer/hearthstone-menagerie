# 朋友电脑更新准备访问被拒

用户截图：朋友电脑在下载0%、整理23%时提示 `Access to the path 'D:\测试\.update\ready\app\IdentityBridge\msvcp140.dll' is denied`。用户确认故障不在本机。

## 已确认

- 错误位于更新准备目录；当时仍在准备及复用本地文件，尚未安装替换。
- 当前准备流程直接删除旧目标文件、创建并校验复用文件；对 ready 只读残留和短暂文件占用缺少回归。
- 本机发布 DLL 为 Archive 属性；流复制不继承源文件只读属性和 ACL，不能由截图断言朋友现场的具体权限原因。
- 朋友现场的属性、ACL、占用进程与错误 HResult 未取得，未改朋友或本机权限。
- 临时恢复建议：退出旧伴侣，从固定内测 `/companion/download` 下载完整包，解压到新空目录启动，保留原目录。
- 用户反馈尚未重试增量更新，已直接下载新完整包；新目录启动结果尚未反馈。

## 修复与验收

新增 `UpdateStaging.cs`：仅对 `.update/ready` 自有待删内容解除只读位；每个目标校验后清除准备文件的只读位，保留其他属性，避免带入新 App 阻塞下一次升级。Check/Prepare 的读取、复用复制与下载落盘遇到 Windows 5/32/33 时按单次操作最多重试3秒并响应取消。持久失败保留原始 HResult/InnerException、显示 Windows 错误码及操作提示；不放宽 ACL，不重启整个下载循环。

夹具覆盖：只读损坏缓存与旧准备树、Check/Prepare 短暂锁、持续锁、取消、隔离 ACL 拒绝；验证原安装/已验证内容不变、进度不回退及实际网络字节不重复。新增真实两次连续安装，确认只读准备文件不会阻塞后续升级。最终 Windows 更新器528项、Launcher测试通过，日志在 `zoo-work/logs/companion-ready-access-20261101/`。

首轮 ACL 夹具恢复未标记 Access 段修改，恢复后的重试失败；修复夹具显式恢复逻辑后重跑。不能将首轮计为通过。

清理例外：`C:/Users/pinky/AppData/Local/Temp/zoo-update-tests-30ee71f414384aeb85a4ad39280426c3` 的两条测试 deny 已撤销、ACL 已恢复；删除临时目录被自动审批审查拦截，仅返回 blocked by policy。未继续尝试删除，目录保留；不包含用户安装或真实游戏数据。

真实朋友电脑复测单独记录，不以本机夹具替代。

## 发布

- 默认正式构建包含 Agent164、Desktop661、IdentityBridge117、更新器528项及Launcher检查，均执行成功；Agent/Desktop各一个既有symlink子夹具因本机权限未运行，不计通过。
- smoke33/33文件、429/429，零跳过；lint/source通过。所有显式编译UpdateCore的Desktop/Launcher/更新器及独立回放/恢复工具同步包含UpdateStaging。
- 伴侣0.1.33/build1793528894327/releaseId 0e9519fba3f14f1b0cd7ed045afe05f4 已构建发布并自动重启。53个签名应用文件及全部更新blob核验通过；完整ZIP58文件、15655310字节、SHA-256 9075e23bc5ffae6932bfd397bbf23b03f3ef3a61ae097257b56c6d69a1654680，导出已解压验签。
- 公网签名清单200并与本地一致；匿名blob401、完整包入口303、ingest200。Authenticode未签名，更新清单沿用现有可信签名。没有重启网站或修改生产库。
- 旧版准备器不能仅靠服务器发布获得此补丁，已卡住者可使用完整新包进入新安装目录。朋友已下载包，启动及下一次更新结果尚未反馈。
