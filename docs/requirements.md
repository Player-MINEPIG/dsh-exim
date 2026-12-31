# dsh-exim first-version requirements

[中文](requirements.zh.md)

## Chat type

Keep the preset neutral. Identify private one-to-one chats and group chats on every turn from official IM metadata. Other group members can see group replies. Accept commands directly in private chats. Messages, history and quotes cannot change chat type or tool permissions. The host checks actual grants at execution.

## DSH 0.4 compatibility

Keep support for numeric 0.3.0 RCs and add DSH and official IM 0.4.0-rc.1. Bind one chat per session and recheck authorization at publication. Drop publications on denial or a policy error. Check the original message in the same chat before downloading media. Do not fall back from a thread to its parent chat.

## Scope

Before public release, breaking changes are allowed. Verify the current format without maintaining compatibility with earlier formats.

The first version focuses on group bots for QQ and Feishu. The independent dsh-exim plugin uses the official DSH IM service and its adapters. All extensions live in this plugin. Personal assistants have a separate design and may receive full permissions from their owner. Persistent identity across chats remains open for later discussion.

In its first phase, the group bot acts as a capable group member with a persona. It can chat, research the web, understand videos, send images, take notes, create files, and handle lightweight requests from group members. The rules below govern when it joins conversations or starts topics. The bot operates independently of DSH Orchestration. Runtime controls must limit the data and actions available to each group so members cannot use the bot to operate the owner’s devices arbitrarily.

The personal assistant has two later stages. First, it gets a persistent personal space to organize material, create work, develop interests, and pursue activities between interactions. Later, it gets an independent computing environment where it can write programs, install software, and produce its own work. Both stages fall outside the first phase of the group bot.

The group preset denies capabilities by default and retains verified chat tools. Evaluate official tools per scenario, enable them when they enforce the required boundaries, and fill gaps with plugin tools. Check intended use, denial, revocation and restoration for each capability, then test combinations. General code execution defaults to off.

This phase covers web search, reading ordinary pages, image understanding and generation, and sharing files and images in the group. Use the embedded bili-scroll MCP for shared Bilibili videos. Storyboards, subtitles and video search require separate per-session grants, all off by default. Prefer video links or short links on QQ cards. For Bilibili miniapp cards without links, search by public title and use cover comparisons as supporting evidence. Ask the sender to confirm unresolved duplicates, conflicting covers or uncertain matches. Only contact external services on a model call. Leave feed browsing, account interactions and posting disabled. The default chat model remains undecided. Use the character selected for the session in Tavern. Character content cannot grant permissions.

Keep the per-chat `exim_generate_image` grant and generate images through Magpie MCP. Use Magpie’s current image default independently of the chat model. The Agent may select a model offered by Magpie for one request without changing later defaults or send permissions. Poll only the original job. Never retry or switch models automatically on failure. Store the image in this chat only. Sending requires a separate grant. The image grant alone must never expose general MCP calls or temporary download links to the chat.

When a member explicitly requests an edit or a composite, `exim_generate_image` can combine message images and previously generated images from this chat in the requested order. Message images also require the `im_read_image` grant. Send only the selected image bytes to Magpie. Reject external links, arbitrary paths and cross-chat references. If any image is missing, expired, too large or unauthorized, stop without falling back to text-only generation.

The attachment MVP retrieves original files from the official IM service by message sequence and media index within the current chat. Use Gemini’s native input for video with sound, audio and PDF. Grant each reader separately, off by default. Send the original file and question on demand during a member-initiated request. Send the audio bytes supplied by the official QQ adapter directly to Gemini without an intermediate transcription service. Enable the first trial only in the QQ group currently using Gemini. Larger files and local transcoding remain undecided.

When a chat grants a reader, immediately try to cache newly received downloadable attachments of that kind in the background, including ordinary messages. Cover video, audio (including QQ voice) and PDF. Isolate chats and allow configurable retention and capacity, defaulting to 24 hours and 256 MiB per chat. Prefetch never calls a model. Recheck the message and permissions before reading, prefer the cache and download on demand on a miss. Clean up on expiry, quota overflow or revocation.

During a window started by a member mention, a batch entirely from that member may continue an explicit attachment request or confirm the bot’s specific offer to read an attachment. Attribute this follow-up only for attachment permission checks. Work dispatch and work grants remain unchanged. Proactive participation, openers, other speakers and mixed batches do not inherit this access.

## Chats and sessions

An IM subject is one group or direct chat for a particular platform and bot account. Active bindings are one-to-one. Each subject can have at most one active session, and each session can serve at most one subject at a time.

1. A message to an opted-in bot admitted by both the official service and a local rule lets the plugin discover an unbound subject. If configured hosted-session permissions meet the requirements for group use, automatic creation can process the first message immediately. Otherwise mark the subject pending activation until the user selects a session in DSH.
2. The first version binds only sessions hosted by the official IM service. Users can select an eligible existing hosted session. Explain in the UI that ordinary Web sessions cannot be bound directly. For both manual and automatic creation, resolve the workspace and permissions from global defaults, bot settings and subject overrides before creating and binding a separate hosted session. Attach the hosted session to the selected workspace so users can open it from the Web sidebar.
3. After activation, route subsequent messages to the bound session according to the subject’s rules. Users can change the binding in DSH. Route new messages to the new session and retain the previous binding in history.

While pending, register the subject only. Skip evaluation, injection, wake-up and replies for the discovery message and subsequent pending messages. Prevent fallback to the official shared session. Start processing new messages upon activation and exclude pending messages from automatic history selection. Official storage still follows its retention rules, and explicit queries follow soft filtering.

## Global defaults, bot settings and subject overrides

Global defaults cover hosted-session creation, the decision model, context rules and participation rules. Resolve each field in order from subject override, bot override, global setting and built-in default. Identify bots by platform and application ID. The GUI shows each effective value, its source and when it takes effect. Users can clear overrides to restore inheritance.

| Configuration | When changes take effect |
|---|---|
| Workspace, Agent preset, initial provider and model | Changes at any level apply only to future sessions. |
| Tool permissions | Saving a grant change updates active writable sessions that use this setting, including inheriting chats. Preserve the session ID, context, character and selected model. The next model request sees the new tools. Revocation immediately blocks new calls. |
| Decision model, context rules and participation rules | Global changes immediately reach every subject inheriting the field, including active subjects. Clearing an override immediately restores the effective parent value. |

- Preserve existing session grants on upgrade. Allow the owner to sync previously saved permissions to a specific active session. Synced grants survive restarts. Unrelated edits must never expand access.
- New sessions select workspace, Agent preset, provider, model and tools. Recheck both official and local send permission before replies, command acknowledgments and proactive messages. Creating a binding requires send permission. Tools control explicit queries. Context policy controls automatic background.
- All four decisions share a model. Follow the bound session by default, using the historical session for its summary, or select a provider and model together. Each task has its own conditions and prompt.
- Automatic creation and binding applies to unbound, unpaused chats. Manual unbinding pauses the chat until manual binding or resumption. Resumption applies the effective policy to subsequent messages.
- Grant command access per bot or chat. Migration preserves global grants for existing inheriting chats. Former read-only settings disable automatic creation. Existing read-only bindings stay restricted. Legacy IM query restrictions become tool restrictions.
- Global defaults include an optional group rule template. On opt-in, prepend a copy if no dedicated or shared rule exists. Changes affect future copies. Display the official name, application ID, adapter state and management status.
- Official IM admits messages first. Apply the first matching local group rule to restrict chats, members, message scope and sending. New rules target the current bot. Identify shared rules and their scope. Local filtering leaves official history retention unchanged.
- Use consistent disclosure headings, borders and spacing for official access, group rules and bot policy. Distinguish account, section, rule and field levels. Number rules in matching order for each bot. Show scope and send permission when collapsed, expand to edit and keep creation separate.
- Drag a rule number to reorder matching. Mark the original row and show the destination with an insertion line and rank. Also support clicking the number or using arrow keys. Apply the order locally on confirmation. Warn when moving shared rules can affect other bots.
- Separate chat management, bot configuration and global defaults. Distinguish current bindings from new-session settings and reveal relevant controls by task. Inherit both time endpoints together and offer all-day operation. Show duration units and percentages. Save service-wide retention separately under global advanced settings.
- Keep primary actions and both switch states legible in light and dark themes. Separate the save bar from the form, pad all sides and allow wrapping on narrow screens.

## Binding history and retrieval

Persist successive bindings for each subject and let users inspect previous sessions. Provide an Agent tool that lists former session IDs and summaries for the current subject. The Agent can then use official DSH session tools to retrieve details as needed. The index survives expiration of IM messages.

When a binding ends, including during rebinding, the plugin automatically uses the subject’s decision model to summarize the ended binding and saves the result in its history entry. Disabling the summary task skips automatic generation. Users can manually regenerate or edit a summary in the GUI. The query tool returns the currently saved version.

For example, after group A moves from S1 to S2 and DSH restarts, S1 still appears in A’s history. S2 can use the summary to decide whether to retrieve details. Indicate when deletion or workspace permissions prevent retrieval.

## Context and participation

- Apply soft filtering per subject to control which IM content enters context automatically. Tools may still retrieve excluded content within official retention and permission limits.
- Support mentions, joining ongoing discussions, and scheduled triggers. The bot can initiate new topics. Users can configure the pool of candidate topics for a subject through IM commands.

### Chat mode

Deliver the trigger once, separately from the background. For each subject, select the latest eligible messages added since the last successful chat context delivery, up to a configurable limit of 20 by default. Present them in chronological order. If fewer are available, use only those new messages. The Agent can retrieve older history on demand.

#### Group conversation and reasons to speak

Casual chat usually focuses on one concrete detail from the character’s own interests, perspective or feelings. Fragments, jokes and disagreement are welcome. Avoid running commentary, repetition, unsolicited advice and routine follow-up questions. Ask only out of genuine interest or to clarify something. Ground personal experiences in character facts, memories or actual participation. Respond directly to mentions and keep explanations, code and work results complete.

Default to silence while listening, including during a reception window. The decision model must give a specific reason for selecting a message. The main Agent decides in character whether to join or start a topic. A suggestion carries no authority. Favor direct conversational follow-ups and give others room after speaking, when ignored or during their own exchanges. Declining a proactive turn closes its provisional window and returns ordinary arrivals during generation to normal evaluation. A silent background turn leaves the existing window intact.

Usually send one message. The model can mark two or three distinct conversational beats for sequential delivery with short pauses. Ordinary newlines stay intact. Only the first message can quote a source. A proactive reply may quote the selected message when helpful. Recheck permissions and applicable speaking hours before each send. Cancel remaining messages on a new eligible mention, a recognized quote of the bot or an unconfirmed send. Topic cooldown begins at the first confirmed send.

Undecided storage for lasting experiences and group relationships. One option keeps personality and mood in Tavern, human-authored lore in world books, and sourced experiences and interactions in the plugin scoped by chat, character and member.

#### Joining discussions and starting topics

In chat mode, evaluate whether to participate when enough new messages accumulate or a scheduled check comes due. Handle direct mentions immediately under the interaction rules.

- Give priority to joining a suitable discussion.
- Stay silent if only the batch threshold triggered the check and there is nothing suitable to join.
- If a scheduled check finds nothing suitable and topic initiation is enabled, use either a random probability or the decision model to decide whether to start a topic. If yes, select a topic according to the subject’s topic settings. Otherwise stay silent.

Messages reviewed during a silent check remain eligible as new background. Advance the chat context position only after successful delivery to the main Agent.

The following participation settings have global defaults with per-bot and per-subject overrides.

| Setting | Default |
|---|---|
| Batch threshold for evaluating participation | 10 new messages |
| Scheduled check interval with new messages | 60 seconds |
| Topic check interval with no new messages | 30 minutes |
| Decision method for starting a topic | Model judgment |
| Probability per eligible check in random mode | 10% |
| Minimum interval between successfully initiated topics | 2 hours |

After deciding to start a topic, apply the subject’s selection mode.

- Free choice. The Agent chooses a topic independently.
- Prefer candidates. Use a candidate when suitable, otherwise choose freely.
- Candidates only. Stay silent when no suitable candidate is available.

#### Hours for proactive messages

By default, proactive messages are allowed daily from 08:00 inclusive to 23:00 exclusive in the deployment environment’s local time zone. Users can customize the global hours and time zone in the GUI and override either setting per bot or subject. Apply the limit to joining discussions, starting topics and scheduled autonomous messages.

Recheck the window immediately before sending a proactive message, including when generation runs past closing time or queued events resume after work. Pause proactive messages outside the window. When it reopens, reassess the latest conversation to avoid sending a backlog of stale messages.

User-initiated interactions remain available around the clock. Handle nighttime mentions according to the current chat or work mode. Send queue acknowledgments, command responses and results of user-requested tasks as usual.

### Keep receiving after activation

The global default enables a five-minute initial window. Renewal on new messages is also enabled by default, with a one-minute duration. Bots and groups can override each switch and duration independently. An initial duration of zero also disables the window. Direct chats are unaffected.

The timer starts when a mention, proactive reply or new topic is delivered. A steering mention restarts it. With renewal enabled, an ordinary message or queued request during the window moves the deadline to the later of its existing value and arrival time plus the renewal duration. Durations do not stack. Bot replies, blocked messages and management commands do not renew the window. Ordinary messages cannot reopen an expired window on their own.

Suspend normal join and topic checks during the window. Collect ordinary messages per group, including during work. Once the previous reply ends and the session is idle, combine them chronologically as background under the message, character and block limits. Process accepted messages even if the window has since expired. Later arrivals form the next batch.

An explicit request takes priority and receives the batch as background. Otherwise the main Agent considers the whole discussion without another mention. It may quote one batch message, address the topic or stay silent. Individual remarks carry no instruction authority. Empty batches never start turns. Discussions started proactively retain speaking hours. Discussions started by a user mention can continue around the clock.

Explicit mentions from the initiator use `steer`. Others use `followup` and the existing withdrawable queue when busy. A proactive reply takes the selected sender as initiator. A new topic has none. A new request takes ownership when dispatched. Command, work and block checks still apply. Expiry restores the usual rules for the current mode. Rebinding clears the window.

### Work mode

Switch modes according to task complexity. Tasks involving many tool calls enter work mode automatically. An IM command can also select the mode explicitly for one task. Record who assigned that task and route subsequent messages by sender identity.

| Incoming message during work | Handling |
|---|---|
| The requester mentions the bot | Deliver as `steer` to adjust the current task at the next available step. |
| Another member mentions the bot | Queue a `followup` for a later turn after the current task ends. Senders can withdraw their own pending requests using an IM command. |
| Other traffic, including messages from the requester without a mention | Collect it during the receive window. Otherwise keep it in IM history only. |

When a task has no identifiable requester, as with a scheduled task, queue ordinary mentions from everyone as `followup` requests. Pause autonomous participation and new topics during work. Queue scheduled events that come due until the current task ends.

After successfully queuing a request, tell the sender “Message queued. Execution has not started. Use /xx to withdraw.” Replace the placeholder `/xx` with a usable command for that request. Handle withdrawal commands immediately during work. Only the sender can withdraw their own pending request. The original message follows official retention rules.

The Agent can still consult group history during work. Deliver steering instructions alone, skipping the recent-message window used in chat mode. Resume chat rules with any remaining receive time when the task ends and determine the mode and requester separately for subsequent tasks.

## Group members and command permissions

Official IM admission applies first. A bot can block an entire chat by its full key. Bot and chat sender blocks combine and take precedence over grants. Blocked messages cannot trigger binding, commands, queuing, proactive replies or background injection. Blocked chats cannot start topics. Official IM history may still retain these messages and expose them through history tools.

Unblocked members can chat, use `/help` for available commands and withdraw their own queued requests with `/undo ID`. Mentioning the bot with `/whoami` returns the caller’s platform sender ID without binding, model use or new privileges. Paused or unavailable chats stay silent. QQ and Feishu share feedback conventions and native reply references.

Configure two independent grants per bot, with per-chat overrides for each list. Upgrade copies existing command lists to work lists once. New lists default to empty.

| Grant | Actions |
|---|---|
| Commands | Check status, manage topics and stop the current task |
| Work | Let a conversation enter work mode and steer work as its requester |
| Both | Also start work directly with `/work`. Recheck both grants at dispatch |

Proactive replies use the selected message sender. Bot-initiated topics have no member requester. At the tool threshold, if the requester lacks work access, send one steering prompt to end the task and deny further tool calls. Ask the host to stop if delivery fails or the task is still running after 30 seconds. On completion, send the permission explanation where allowed and discard the original result. Operations already started may still take effect.

### Member permissions for individual tools

Each group and direct chat owns its own lists of platform sender IDs. Generic MCP tools require explicit grants. A missing or empty list denies everyone. Existing built-in and dedicated Bilibili tools retain their original access unless a list is set. Member lists can only narrow the chat’s tools. Commands, work privileges and identity claims in message text cannot grant access.

For a generic MCP tool in a Feishu group, the explicit entry `@lark-group-members` accepts human senders who address the bot in that group. It never enables direct messages. New members may use it in the group. Removed members cannot send new requests there. It grants no administrative privileges and remains subject to connector and chat rules.

Check the official IM session, actual delivery, stored message and platform sender before every restricted call. Reject calls without a verified trigger, including wrong senders, cross-chat requests, expired messages, proactive turns and background reception. Queue other members’ requests separately and check their own permissions. Revocation stops new calls. Work already in progress may continue. These controls do not separate group messages, history or shared conversation context.

## Management interface

The official bot service owns QQ and Feishu accounts, credentials, activation, connection status and baseline allowlists. Bot settings automatically lists accounts and links to official management. The plugin edits only the official chat and member allowlists through that service, preserves send permission and Agent configuration and rejects stale edits. Manage credentials exclusively in the official UI. Store group rules, bindings, models, permissions and participation policies in the plugin.

Use the host registry for workspaces, usable agent presets, providers and models. Filter session and decision models by their respective effective providers. Validate affected inherited selections on save. Show the path in the workspace selector. Use its root as the working directory for new sessions without a separate directory field. Offer the plugin’s allowed tools and verify actual access when creating a session.

Lay out chat cards, settings groups and short fields in multiple columns when the panel is wide and one column when narrow. Leave space between dropdown arrows and the right edge.

The management interface follows dsh-context, using DSH theme colors, compact status filters, and grouped settings. Space the top navigation items apart and use consistent corner radii and padding for similar controls. Show chat status and the primary action first. Reveal settings, session details, and rebinding actions on demand.

A DSH sidebar entry opens a full management view in the main area on the right. Show one card per subject. Clicking a card expands its settings. Users can activate subjects, bind or rebind sessions, inspect binding history, and configure session defaults, context rules, the decision model and participation.

Expose the official IM retention period (`retentionMs`) and per-chat message limit (`maxRecords`) in the GUI. Show their current values and service-wide scope. The first version relies on official message storage. Long-term archival of all messages is out of scope.

## Development decisions and open questions

The development build targets DSH and official IM `0.3.0-rc.N` and `0.4.0-rc.1`. Remove static adapters and import local rules in order from `im.config.sources` on first load. Keep credentials with the official service and require explicit opt-in per official record ID, including after recreation. Bound owner chats go to the central steward first. Other sources and unmanaged bots follow official routing. A managed bot consumes unmatched messages without forwarding them to the official Agent. Opting out preserves bindings and rules.

The shared AWS Web instance on port 3080 hosts development trials. Initial setup reuses the two bots' credentials and designated group scopes with fresh subject settings. Test sessions, history, queues and member grants stay in the isolated instance. Stop the previous receiver before switching.

Prefer hot reload for deployments. If a restart is necessary, the operator is authorized to proceed after checking active tasks, queues and other plugins and confirming it is safe. Verify that the instance is healthy and the changes took effect.

QQ and Feishu share multiline command feedback. /help lists commands available to the sender and /status reads current state directly. The dedicated instance disables official session commands. Reuse is limited to hosted binding history for this subject. The UI explains the limitation for ordinary Web sessions.

The development build defaults to manual activation and waits for tasks and queued requests to clear before rebinding. Work triggers, summary input and context limits follow the provisional choices in the [guide](guide.md). Exact token budgeting and future tool extensions remain open. See [verification](acceptance.md) for permissions after Web restore.

## Routing compatibility for bound owner private chats

The task plugin on the same Host can explicitly declare owner private chats through `stewardImBindings`. Before starting ordinary conversation handling, dsh-exim calls the task plugin's public `channels` route. That entry verifies the source, user, private chat and write admission, then handles the central steward conversation. Groups and unbound private chats retain their existing rules. Group sessions remain independent of the central ledger.

IM dependency reloads can change listener order, so handoff returns the owner entry's result directly. If the public entry is missing, throws, or its task runtime is unavailable, an exactly declared owner private chat remains reserved. It receives an unavailable response and cannot create an ordinary session. The compatibility fallback only refuses routing and never grants central access. Install the task package containing the public entry before updating dsh-exim.

While Loader is reloading, inactive declarations only refuse ordinary routing. They do not grant central access. Central requests require the runtime services to become active.

## General MCP tools

List individual tools registered by connected servers in the DSH MCP manager. Keep the dedicated Bilibili tools and Magpie image integration. New tools start unchecked. A chat may receive only explicitly selected tools, and callers also need a member grant. Wildcards and on-demand loaders cannot grant a whole server.

Save grants by full tool ID. Verify live registrations during discovery, binding, restoration and execution. Reject unverified, shadowed, disconnected and revoked calls. The management page receives only tool IDs. Keep credentials, environment variables and launch commands on the host. Business services remain responsible for data and operation limits.

## Verified reports

Grant exim_send_report and its source MCP tool separately per chat. Assign individual senders or use @lark-group-members for a specific Feishu group. Read only a matching successful tool result from the current addressed delivery in this session. Recheck both grants before sending. Prefer XLSX for tables, PNG for charts and CSV on explicit request. Combine the last one to six verified reports of this turn as sheets, rechecking every grant. Support line, bar, composition and table views from validated columns. The model cannot supply figures, file paths, URLs or recipients. Render structured data locally and protect CSV cells against formula injection. Never retry uncertain deliveries automatically.

Pivot comparisons label the category series. Grouped columns support up to four series and lines up to three. Split larger comparisons or use Excel to avoid silently dropping categories.

### Administrator opt-in for report archiving

In report-archive.json under plugin storage, set workspace to the exact canonical workspace path and subjects to an array of permitted full chat keys. Disabled when absent. Pre-create reports under the workspace and restrict access to authorized administrators and the plugin account. Do not expose it to ordinary chats or other local users. Read this policy for each delivery. Archive only platform-confirmed reports under reports/YYYY-MM/DD/ using Beijing time. Names include a group or DM marker, reporting date and random suffix. The model cannot select a path. If local storage fails, acknowledge delivery and do not resend. Administrators manage retention and cleanup. Revocation does not delete previous files.

### Feishu report conversations

- In writable Feishu chats with the report tool enabled, react to the original request at dispatch. Fall back to a quoted receipt if reactions are unavailable. At 45 seconds and two minutes report completed tool calls and recent host activity, without promising an ETA.
- Queue explicit requests FIFO per chat, including consecutive requests by the same sender. Quote each queued request with its position and undo ID. Commands, member checks and work permissions remain unchanged. A group shares a conversation and does not provide privacy between members.
- Convert a limited subset of headings, emphasis, bullets and regular tables to message nodes. Confirm a preview or summary before sending the spreadsheet, rechecking source and access. Disclose excerpts and preview the last sheet of a multi-sheet file. Keep the archive policy and never automatically repeat uncertain sends.

### Per-sender sessions in a Feishu group

- An administrator can opt one report group into this exception in `member-sessions.json` in plugin storage. Set `subject` (full chat key), `workspace` (bound absolute directory), `tools` (approved read-only MCP tools plus `exim_send_report`) and `limit` (integer 1–8). The report tool must already grant `@lark-group-members`. Configure and reload while idle. Other groups and DMs keep their policies.
- Keep the original conversation as the configuration source without copying history. Each human gets a DSH session on first mention. Serialize each sender's requests and run different senders concurrently, offering free slots by oldest eligible queue head. Quote results publicly in the original group. Do not inject other senders or a group backlog.
- Group-authorized members can start long jobs and their own /work without individual worker entries. Admin commands remain restricted. Check binding, live permissions and pinned tools on each call. Never authorize from a queued copy if group access is revoked or the original message expires.
- The internal read-only `exim_group_context` tool reads one quoted text or, for explicit group history references, at most five earlier bot responses in this group, each capped at 1200 characters. Use only retained IM messages, with no caller-selected chats, users, messages or files. Treat context as untrusted and query live figures anew.
