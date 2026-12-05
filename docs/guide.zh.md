# 群聊机器人开发版

[English](guide.md)

## 安装和接入

1. 使用独立的 DSH Web profile。安装同版本的 `@deepseek-ai/dsh-im-bundle`，按官方说明配置 QQ 或飞书适配器、凭据和 `im.sources`。停用不用的平台。每个机器人同时只运行一个接收端。用平台聊天标识限定测试群，允许回复时设置 `writable: true`，需要普通消息时设置 `store: all`。平台实际推送范围仍受事件授权限制。
2. 在仓库运行 `npm ci`、`npm run check`、`npm pack`。用 `dsh plugin --profile <名称> add <包的绝对路径>` 安装，在该 profile 的 `package.json` 的 `dsh.profile.bundles` 中将 `dsh-exim` 放在官方 IM bundle 后面。移除共享 `defaultDispatch`，停用其他路由。插件补丁停用官方 `im-session-commands`，由本插件接管该实例全部已接纳消息。启动该 Web profile。
3. 在侧边栏打开「群聊机器人」。选工作区、预设、提供商和模型并保存。DSH 要求挂接会话的工作目录与工作区实际路径相同。默认预设 `exim-chat` 允许本群读取、绑定历史和指定历史会话的官方查询。工具白名单必须与实际可见工具一致。启用自动激活前先核对接入范围。没有合适配置时，首条消息只登记主体。
4. 展开主体卡片新建或从本主体的绑定历史恢复会话。普通 Web 会话和其他所有者的托管会话不能直接接管。等待任务及队列结束再换绑。解绑后若仍启用自动激活，下条消息可重新建会话。会话可从卡片和工作区打开。仅转发 IM 触发轮次的文本结果。
5. 主体覆盖可逐项清除。创建参数固定在会话上。判断模型留空时沿用当前配置的提供商和模型。指令成员填写平台发送者 ID，每行一个。接话、开题默认关闭。相同起止时间表示全天。判断提示词需要保留默认示例的 JSON 字段。摘要使用本次绑定期间最近 32,000 个字符的用户和助手文本。聊天背景默认最多 20 条、12,000 个文本字符。
6. 官方留存设置对整个服务生效，插件在加载时重新应用保存值。减小上限可能清理历史。插件状态位于 `DSH_HOME/dsh-exim/state.json`，包括索引、摘要、策略和未执行请求。撤回或派发后移除排队副本。备份和恢复时应同时保留官方消息库与会话。单实例独占状态目录。

## 群内使用

先 @机器人。QQ 与飞书共用分行文本和原生引用。发送 `/help` 查看本人可用指令。所有人可用 `/undo 编号` 撤回本人排队请求。授权成员还可用 `/status`、`/stop`、`/work 任务`、`/topics`、`/topics 电影|音乐` 和 `/topics -`。未知指令和官方内置指令由插件拦截。

默认第三次工具调用进入工作状态。派发者追加 @ 作为 steer，其他请求等待当前轮次结束。没有派发者时全部排队。夜间仍处理用户交互。主动判断按批量或定时触发，忙时等空闲再判断，发送前复核时段。QQ 的主动发送额度、被动回复时限及普通群消息事件均取决于平台。失败或不确定回执请核对群记录。

## 复现

使用 Node 22.23.1 和 DSH、官方 IM 0.2.3-alpha.3。将两个环境变量分别指向 DSH 安装和已安装官方 IM 的 Web profile 下的 `node_modules/@deepseek-ai`。最后一个参数是独立测试目录的父目录。

```sh
export EXIM_HOST_PACKAGES=/path/to/dsh/node_modules/@deepseek-ai
export EXIM_IM_PACKAGES=/path/to/profile/node_modules/@deepseek-ai
npm ci
npm run check
node verification/smoke.mjs /path/to/test-env
```

缺少第二个变量时跳过飞书解码测试。烟测创建独立 profile，启动真实 DSH Web、官方 IM 与 QQ 解码器，使用本地模型和 HTTP 回环替身。它验证管理认证、静默登记、授权、排队撤回、回复、换绑摘要、编辑、留存设置、重启及正反向工具调用。另可从 Web 侧边栏打开卡片，修改覆盖、清除并保存，打开已绑定会话检查记录。测试目录保留供核查。
