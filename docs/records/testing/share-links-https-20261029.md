# 分享链接显式 HTTPS

- 用户要求邀请码复制链接及房间分享地址均保留 `https://`；主站规则见[主站验收记录](../../../../动物园里有什么/project/records/testing/share-links-https-20261029.md)。
- 内测普通邀请码继续指向主站短链接；其他身份保留本站兑换地址，HTTP origin 升级 HTTPS。房间复制及显示均使用完整 HTTPS URL，保留六位房号及旧参数。
- 定向 profile-ui/history-identity 122/122、零跳过；标准smoke33/33文件、427/427、零跳过、16.630秒；lint、source guard及diff检查通过，未运行全量。
- 源码`429b965`已push，dist原地生效；公网匿名首页303、认证页/认证状态200，鉴权资产摘要未验证。未重启服务、直接改库或创建真实邀请码/房间；原PID52152持续运行。
- 日志 `../../../../zoo-work/logs/network/share-links-https-20261029/beta/`；smoke结构化证据 `../../../../zoo-work/logs/optimization/beta/smoke-2026-10-29T14-10-25-060Z.json`。仅审核本轮文件提交push，保留原有未跟踪 `.claude/`。
