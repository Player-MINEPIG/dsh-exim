# Group bots development build

[中文](guide.zh.md)

## Trying DSH 0.4.0-rc.1

Enable the matching official IM bundle in the target profile before installing the ExIM development package. Desktop uses the Web client entry. Use only one receiver per Feishu bot. The patch disables official session commands across the profile, so prefer an isolated profile. Bots outside ExIM management retain official message routing.

Check admission, workspace and tool grants in 群聊机器人 before opting in. New sessions use the main directory of the workspace’s default environment. Verify the individual group and direct chat sessions and send boundaries after rebinding. To roll back, opt out and verify official routing before removing the package.

## Group member preset

In mobile QQ allow the bot to receive all group messages and speak proactively. Select 全部消息 in the group rule. Ordinary messages become background on the next turn. The chat card shows the latest receipt time and pending count. Batch and timer decisions may stay silent. If a mention becomes background in full mode, set the bot's at element ID from the official message under 任务与成员 for this chat. Only structured mentions match.

For the first session, select individual tools, save, create and bind a session, then select its character in Tavern. Afterwards, enable or disable tools and save to update the active session. Changes to bot or global grants reach chats inheriting them. Clearing an override immediately restores inheritance. Revocation blocks new calls. Operations already in progress may continue.

If pre-upgrade settings differ from the active session, review all checked tools and click 同步工具权限到当前会话. A session restored from history keeps only tools allowed by both its old grants and the current settings. Use the same button to add the remaining grants. Open 当前会话参数与换绑 to check grants. The panel lists available tools separately if they differ from the grants.

Search uses the official Web service. Page reads allow anonymous public IPv4 requests on standard ports and same-origin redirects. Search terms, URLs and image prompts reach their respective services. Official image reading requires local and internal media sources to be disabled.

Set the default image model in Magpie, enable its image MCP service and turn on MCP Hub under DSH Settings → Magpie Gateway. In the dsh-exim profile patch, set `imageSettingsPath` to `!!js dshHomePath('storages', 'magpie-connect', 'settings.json')`. ExIM reads `baseUrl`, `apiKey` and `mcpEnabled` from this file and receives image bytes directly from the Hub. The old `imageModel` and `nanoBananaModel` settings are ignored.

Enable 生成图片 to grant `exim_generate_image`. 当前会话参数与换绑 shows Magpie MCP. Omit `model` or pass `auto` to use Magpie’s current image default. For a single request, pass a full model ID listed by Magpie, such as `codex/gpt-image-2`. The aliases `nano-banana` and `gpt-image` work when exactly one model matches. A member can ask “Use Nano Banana to draw a cat this time.” ExIM waits for the original job and never regenerates automatically after failure. Images stay in this chat’s storage. Sharing requires the separate `exim_send_file` grant.

Send or quote an image and ask “Turn this into a pin” or “Combine the pin you just made with this new picture.” For message images, grant `im_read_image`, allow IM downloads and disable local and internal media sources. Supply `reference_images` in order, for example `["#12.2", "image-12345678-1234-4234-8234-123456789abc.png"]`. The first entry selects the second media element of message 12 in this chat. Replace the second with a real generated filename from this chat, available via `exim_file_list`. Use up to four images, 10 MiB each and 20 MiB total, subject to IM and model limits. Magpie receives the selected images. Resend the original if its reference expires. Omit this parameter for text-only generation.

With Magpie 0.9.1, open Settings → Magpie Gateway → Web Search, test the gateway, then enable the switch that routes DSH searches to Magpie. Wait for the enabled status. The test checks connectivity only. The switch changes the provider for the entire instance. Each chat still needs its own search grant.

Files persist across bindings under files in plugin storage, separated by chat. Notes accept flat md, txt, csv and json names with up to 64 KiB of text and replace existing names. Each chat holds up to 256 files and 256 MiB. The send grant can share saved files and images back to that chat.

## Reading group video, audio and PDF attachments

Enable 读取视频, 读取音频 and 读取 PDF separately in the target chat’s tool permissions. Saving updates the active binding. Send a file, then quote the original message and mention the bot to summarize a PDF, transcribe a voice message or describe video and dialogue with timestamps. Identify the intended file when there are several. Reads prefer cached originals and fall back to official IM downloads.

Adjust retention and capacity under 群聊机器人 → 会话配置. Defaults are 256 MiB per chat and 24 hours from storage. Reads do not extend retention. Set hours to 0 to disable and clear caching while keeping on-demand downloads. The oldest items are evicted first. Revoking a reader clears its cached type. Expired items become unreadable immediately and are removed at startup and every minute.

New attachments received after authorization are eligible even without a mention. Prefetch writes only to the plugin’s private `attachment-cache` directory, inaccessible to chat file tools, and never calls a model. QQ prefetch accepts supported Tencent HTTPS sources. Feishu resources must match the receiving bot and original message. IM download limits and queue capacity apply. The original message must still be accessible in IM history at read time.

Keep `storageDir` and other existing fields under the Web profile’s `dsh-exim` configuration. Add these two fields for a configured Magpie gateway and use a Gemini model available on that gateway.

```yaml
    geminiSettingsPath: !!js dshHomePath('storages', 'magpie-connect', 'settings.json')
    geminiModel: agy-cli/gemini-4-neon
```

`exim_read_video`, `exim_read_audio` and `exim_read_pdf` each accept one media ID such as `#12.2` or `12` for the first item. On a cache miss, official IM saves on-demand downloads to the DSH attachment store with its own retention policy. The tool sends the original and the question to Gemini’s `generateContent` endpoint through the gateway and returns up to 12,000 characters. Enable IM downloads with local and internal media sources disabled. The file limit is the lower of the IM limit and 10 MiB. Proactive replies, new topics and unattended discussion batches cannot invoke the tools.

During a window opened by a mention, the original caller may confirm an offer such as “Shall I test the earlier video?” with “Yes” if they are the only speaker in the batch. After other members join in, mention the bot again and identify the attachment. Resend the file if its QQ download link expired and no valid cache entry remains. Quoting the old message does not refresh it.

Prefer MP4, WAV, MP3 or PDF. The official QQ adapter prefers the WAV rendition of voice messages. The reader sends the audio directly to Gemini without transcribing it first. The chat session receives Gemini’s text analysis. If only SILK or AMR is available, resend as WAV or MP3. If the platform offers no downloadable attachment, try sending the original as a file.

## Shared Bilibili videos

From the plugin directory, run `sh src/bili/setup.sh "${DSH_HOME:-$HOME/.dsh}/dsh-exim/bili"`. The installer needs curl, Python 3.12 and either uv or venv with pip. It downloads and verifies the [pinned bili-scroll MCP](https://github.com/c1overzz/dsh-bili-scroll/tree/9af983215cfe82117dff870b0d38021e53d18975/vendor/bilibili-mcp). Append the contents of `src/bili/cordis.patch.yml` once to the same patch file in the Web profile. Reload and refresh the tool list.

Select an image-capable model in the active session, then enable B 站看画面 in the target chat settings and save. Send a BV ID, a bilibili.com/video link or a b23.tv or bili2233.cn short link. The plugin also extracts supported links from structured QQ and Feishu shares. Only a tool call contacts Bilibili. The first part’s storyboard supplies three previews by default and at most six per call. Requested timestamps use the closest available previews. Coverage can be partial and there is no audio. DSH stores images as attachments and sends them to the session model.

Use a QQ card’s `jump_url` directly for previews. For Bilibili miniapp cards with just a title and preview, also enable B 站搜视频. The model can send public titles or keywords to Bilibili and retrieve up to five candidates. The service can read the preview from QQ and compare the first three covers locally. A unique title match can be used if the preview is unavailable. Conflicting covers, missing matches or unresolved duplicates return candidates for confirmation. Search alone never retrieves storyboard frames.

To upgrade, rerun the installer above, reload the `exim-bili` service and refresh the tool list. Keep a single MCP patch.

Grant B 站读字幕 separately. To enable it, provide a service-account-only `bili_credential.json` in the installation directory using the bili-scroll format. Frame requests in this MCP process also use any configured credentials. Subtitles may be absent or auto-generated and are truncated at 12,000 characters. Keep previews anonymous if login is unnecessary. Before removing the MCP, rebind authorized chats to sessions without these tools.

## Upgrading to DSH 0.3.0-rc.4

Use matching DSH and official IM builds. Node must satisfy `^24.22.3 || >=26.13.1`. Keep the previous plugin on older hosts. Before upgrading, back up the profile, official IM stores, sessions and dsh-exim state. Wait for tasks and queues to drain and stop the previous receiver.

After backing up, remove legacy `im-qq` and `im-feishu` adapters and profile overrides. Keep `config.sources` under `id: im` for the first startup. The plugin imports resolved rules in order into `state.json` once. Edit them under 群聊规则 afterwards. Changes to the original expressions no longer propagate. The plugin copies no credentials and leaves management off.

Add the same application ID under official Bots or reuse the existing record. Limit the official allowlist first and preferably leave the official Agent unset. For owner chats, update the task plugin’s `stewardImBindings` entry with the `sourceId` shown under 官方接入范围 (`im-connector:<record ID>`) before resuming traffic. Review group rules and opt in. Bindings persist by platform, application ID and chat. Send a new message in the test group and check the source, commands and session. After recreating a bot, check the source again and opt in again.

## Setup and operation

1. Install `@deepseek-ai/dsh-im-bundle@0.3.0-rc.4` in an isolated DSH Web profile. Run `npm ci`, `npm run check` and `npm pack` in the plugin repository. Install with `dsh plugin --profile <name> add <absolute-package-path>`. Verify that the profile’s `package.json` lists this plugin after the official IM bundle in `dsh.profile.bundles`. The patch still disables `im-session-commands` across the profile.
2. Start Web, add a QQ or Feishu bot in official Bots and restrict it to a test group. Run one receiver per account. Open 群聊机器人 → 机器人配置, review both scopes and select 开启托管. Replies require both official and local send permission. Ordinary messages also require platform event grants and 全部消息.
3. Open 群聊机器人 from the sidebar. Choose a workspace, preset, provider and model and save. DSH requires the actual working directory to equal the attached workspace path. The default `exim-chat` preset allows local chat reads, binding history and official queries targeting historical sessions. The tool allowlist must match the visible tools. Check admission before enabling automatic creation and binding. New sessions require send permission. Configure proactive participation separately. Without a suitable configuration the first message only registers the subject.
4. Expand a card to create a session or restore one from this subject's history. Ordinary Web sessions and sessions owned by another router cannot be adopted directly. Wait for the task and queue to finish before rebinding. Manual unbinding pauses the chat. Bind manually or resume the policy for subsequent messages. Open sessions from the card or workspace. Only IM-triggered turns forward text results.
5. Clear individual overrides to inherit again. Creation settings stay with the session. Decisions follow the bound session by default. Summaries follow the corresponding historical session. Grant command access per bot or chat. In a group that allows messages and replies, have each member mention the bot with `/whoami`. The bot posts their platform sender ID in the group, even before binding. Copy the IDs into the command access list, one per line. Joining and opening topics default off. Equal start and end times allow the full day. Preserve the example JSON fields in decision prompts. Summaries use the last 32,000 characters of user and assistant text during the binding. Chat context defaults to 20 messages and 12,000 text characters.
6. Save retention separately under global advanced settings. Official retention applies service-wide. The plugin reapplies saved values on load. Lower limits may prune history. `DSH_HOME/dsh-exim/state.json` holds indexes, summaries, policy and outstanding requests. Withdrawal or dispatch removes the queued copy. Back up and restore the official stores and sessions together with this state. Use one instance per state directory.

Models come from the host catalog for each provider. Use Refresh after catalog changes. When switching providers, replace any model absent from the new catalog. Choose a custom decision provider and model together. Existing sessions keep their original model. New sessions require a listed model. Select the workspace only. Legacy directory overrides are ignored. Existing sessions keep their original paths.

## Bot settings

Manage accounts in official Bots. Under 群聊机器人 → 机器人配置 select 打开官方机器人管理 to add accounts, replace credentials, enable or disable bots and check connectivity. Accounts refresh every five seconds or on manual refresh. Adapter state alone cannot verify platform connectivity.

- 官方接入范围 updates the official chat and member allowlists, preserving send permission and Agent configuration. Enter one platform ID per line. Select 不限制 explicitly to remove a restriction. The official list updates. A previously opened RC1 official editor may retain old values and saving may enable sending. Reopen and review before saving. The plugin rejects stale drafts when the official configuration changes.
- 群聊规则 applies locally. Official IM admits and stores messages first. History tools can still read locally filtered messages. Except for bound owner chats, a managed account applies the first matching rule and consumes unmatched messages without forwarding them to the official Agent. Opting out restores official routing and preserves bindings and rules.
- 全局默认配置 → 新托管机器人的默认群聊规则 initially accepts only mentions and disables sending. Opt-in prepends a template copy if no dedicated or shared rule exists. Automatic creation is optional. Template changes affect future copies.
- New rules go first. Drag or click a number to reorder and press Esc to cancel. Wait for tasks and queues to finish before editing. Confirmed changes take effect without reloading official IM. Shared rules affect other bots. Deleting a rule may expose a later match. Either layer can prevent execution and acknowledgments. Proactive turns without a sender require all reachable rules in the chat to permit sending.
- Set models, permissions and participation under 机器人策略. Subject overrides take precedence over bot settings, global settings and built-in defaults, in that order. Clear an override to inherit again. Creation parameters affect new sessions only.

## Member permissions for tools

1. Mention the bot with `/whoami` in the target group, or send it in a direct chat. Use the platform sender ID returned by this bot.
2. Open the chat in Chat management → Chat settings → Session settings. Select the tools, expand Member permissions for tools, then enter sender IDs for each tool, one per line. Generic MCP tools require explicit grants here. For existing tools, select the option to restrict members.
3. Save the policy. An empty restricted list denies everyone. Lists survive deselection, so review them before re-enabling a tool. Configure groups and direct chats separately. Work mode still requires a work grant when the task reaches its tool threshold.

Only direct requests and explicit mentions confirmed by official IM qualify. IDs from message text, quotes and tool arguments have no authority. Background reception, proactive turns and queued requests with expired messages cannot use restricted tools. Replies and session history are shared within each chat. Use a separate direct chat for sensitive tools and enforce data scope in the business service.

## In the group

Under 任务与成员 enter one platform sender ID per line. Command access enables management. Work access allows chat to enter work mode. Starting `/work task` requires both. Upgrade copies command grants to work grants once. Manage them independently thereafter. Chats can override either grant list.

Sender blocks apply at both bot and chat level. To block a whole chat, paste its full card key into the bot’s 聊天黑名单. Blocks override grants. The commands below apply to unblocked users. Official history remains queryable. If an unauthorized conversation reaches the work threshold, the bot receives a stop prompt and explains the denial. Earlier tool actions are not rolled back.

Mention the bot first. QQ and Feishu share multiline text and native reply references. Send `/help` for commands available to the sender. Everyone can use `/whoami` to see their own platform sender ID and withdraw their own queued request with `/undo ID`. Authorized members can also use `/status`, `/stop`, `/topics`, `/topics movies|music` and `/topics -`. The plugin intercepts unknown and built-in official commands.

Custom prompts under 接话高级选项 must return `{"join":true,"seq":12,"motivation":"a chance to continue the joke"}` with a sequence number from the batch. A missing or invalid reason prevents a join. Return `{"join":false}` to decline. The main Agent can decline either a join or a topic in character. A confirmed send within the last minute provides timing context without imposing a minimum wait.

Casual replies default to one message. The model can mark separate beats with `[[next]]` on its own line, up to three messages spaced about 0.4 to 1.6 seconds apart depending on the next message length. Ordinary line breaks, code blocks, work and tool results stay together. The first response to a mention quotes the request. During proactive replies or listening, the model may use a first line such as `[[quote:12]]` for an eligible quote or return only `[[silent]]` to say nothing. A new eligible mention or recognized quote of the bot interrupts the sequence.

Under 发言策略, both 唤起后保持接收 and 收到新消息时延长接收 default to on. The initial window lasts five minutes and each new message leaves at least one minute. Override either switch or duration globally, per bot or per group. Admit ordinary group messages and keep the history message limit above zero.

Lin mentions the bot and three people add comments while it replies. Their messages appear under 待接收. Once idle, the bot can quote one, continue the topic or stay silent without another mention. Lin can steer and restart the timer by mentioning it again. Other mentions queue and receive the batch as background. Quote display depends on platform support.

With the defaults, activation at 12:00 keeps the window open until 12:05. A message at 12:01 leaves that deadline unchanged. A message at 12:04:40 extends it to 12:05:40. Messages do not add up extra minutes. Disable renewal to keep the deadline fixed during ordinary chat.

The third tool call starts work mode by default. Further mentions from the dispatcher steer the task. Other requests wait for completion. Without a dispatcher all requests queue. User interactions continue overnight. Proactive checks run on batches or timers, defer while busy and check the window again before sending. QQ controls proactive quotas, passive reply deadlines and ordinary group events. Check the group for failed or uncertain receipts.

## Reproduce

Use Node 24.23.0 and DSH and official IM 0.3.0-rc.4. Point the two variables at `node_modules/@deepseek-ai` in the DSH installation and an IM-enabled Web profile respectively. The last argument is the parent directory for isolated tests.

```sh
export EXIM_HOST_PACKAGES=/path/to/dsh/node_modules/@deepseek-ai
export EXIM_IM_PACKAGES=/path/to/profile/node_modules/@deepseek-ai
npm ci
npm run check
node verification/smoke.mjs /path/to/test-env
```

Official adapter tests skip without the second variable. Set `EXIM_STEWARD_MODULE` to the task package’s `dist/channels.js` to include the steward integration. Set `EXIM_PACKAGE` to the installed dsh-exim directory to test a packaged build. The smoke test creates a fresh profile, runs real DSH Web, official IM and QQ decoding with a local model fixture and loopback HTTP transport. It checks management authentication, silent discovery, authorization, queuing, withdrawal, replies, rebinding, summary editing, retention, restart and positive and negative tool calls. Also open the card from the Web sidebar, edit and clear an override, save and open the bound session to inspect its messages. The test directory remains available for inspection.

Owner private chats explicitly bound to the central steward are handled by the task plugin. The route remains separate from ordinary conversations across IM reloads. Unavailable dependencies produce an explicit response without starting an ordinary session. Groups and unbound sources keep their existing rules.

## Grant DSH MCP tools

1. Configure a trusted server in DSH MCP settings with the default `eager` loading mode. Choose a stable unique server name without double or trailing underscores. Once connected, refresh the ExIM tool list.
2. In the target chat's tool settings, check the server and full ID. Select individual tools, for example `mcp__wj_roster_demo__get_headcount`. Enter the permitted member IDs for that tool in this chat and save. Leave directory tools unchecked for counts-only access. Configure group and direct chats separately.
3. Check the current session's grants and available tools. Uncheck and save to stop new calls. In-flight requests may finish. Revoke before removing or replacing a server. Restoring a server under the same name reuses saved grants.

The general catalog shows only connected, globally registered tools with verifiable MCP manager ownership. A missing instance or unverifiable definition keeps a tool out. Standalone clients, the on-demand `load_tools` entry and the reserved `exim_bili` namespace stay outside this catalog. Dedicated Bilibili grants still work. Cold start waits up to 30 seconds for selected MCP tools. After a timeout, check the server and restore the session.

Tools can send arguments to a service or change data. Review the server and individual operations before granting access. Keep secrets out of chat configuration. Scope the service credentials and prefer dedicated direct chats for personal records.
