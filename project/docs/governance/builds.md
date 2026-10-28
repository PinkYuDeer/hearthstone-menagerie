# 构建规则

- 最新伴侣直接构建到内测仓库 release/companion/（入口 Zoo.exe，构建时结束运行中的伴侣）；其他完整构建放 zoo-work/builds/<目标>/，网站隔离构建分别用 builds/server-main/、builds/server-beta/。两分支合并后 release/ 下分 pages/ 与 companion/。
- 每个目标仅保一个最新成功完整包；源码、锁文件、平台和参数未变且manifest完整时直接复用，禁止重复构建。
- 替换只使用一个临时staging；成功后清旧包和bin/obj，失败清staging并保留最后成功包。
- 禁止 latest 子层、final2、ready、日期副本、旧完整包与重复ZIP；版本、参数和指纹写轻量manifest。
- 配置、profile和运行数据独立于包；旧包被占用时先保留，正常退出并核对占用后清理，禁止为清理强停服务。
- Zoo协议command使用当前 Zoo.exe 绝对路径并保留引号和 "%1"；搬迁后读回校验，不因改路径自动启动程序。
- 固定指纹的历史producer放samples/validation/，只用于对照，不作为最新可部署包。
- 正式release由发布工具维护current/previous和在用资源；禁止按临时构建规则删除正式恢复版本。
