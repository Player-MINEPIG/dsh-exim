# Development verification and Agent preset evaluation

[中文](acceptance.zh.md) · [Reproduction](guide.md)

## Gemini attachment reading, 2026-12-19

Synthetic files with no chat content verified the trial gateway’s native Gemini endpoint. It identified the PDF code, the color and number in the WAV speech, and both the red-to-blue sequence and the soundtrack in the MP4. An isolated DSH Web smoke test used the official QQ decoder, real IM storage and a loopback Gemini fixture. A regular voice message followed by a mention triggered the reader with the preferred WAV rendition. This test does not cover download links delivered by mobile QQ.

The trial group confirmed that a mobile QQ voice message was readable. The same caller then confirmed an offer to read an earlier video during the reception window. Missing caller attribution rejected the read before download. An independent check later found the original video link had expired. The isolated regression replayed another member’s video, the caller’s voice and mention, and their short confirmation without another mention. The official IM service retrieved the earlier video and the loopback gateway received its bytes.

A simulated QQ download verified that a prefetched original remained readable after link expiry. The isolated DSH test checked that video and voice were on disk before a mention and removed after revocation. Additional tests covered chat isolation, missing messages, quota eviction, expiry and reopening. Live prefetch of a new mobile QQ video remains unverified.

## Official bot integration, 2026-12-13

This section supersedes the earlier RC1 static account setup below. On Node 24.23.0 with DSH and official IM 0.3.0-rc.1, all 65 tests passed without skips and the client built successfully. An isolated Web profile used QQ loopback and a disabled Feishu test account. No live chats were connected.

Official renames, allowlist updates, stale edit rejection, one-time rule import, opt-in, reordering and restart recovery passed. Either layer could block replies. Revoking official send permission during a task prevented its result from being sent. Recreating a bot with the same application ID preserved rules and required fresh opt-in. Browser checks covered editing allowlists in the plugin, verifying the chat count in the official panel and switching management on and off.

## DSH 0.3.0-rc.1, 2026-12-13

Node 24.23.0 with DSH and official IM 0.3.0-rc.1 passed all 64 tests including official adapters and the task package's owner route. The client built successfully. Isolated Web profiles passed the smoke suite with both the source tree and the development package installed through the official CLI. QQ HTTP and model calls used loopback fixtures. This run used no live chats.

Both adapters started disabled on a fresh install and the first credential save registered a default rule. Existing profiles retained expressions and order. Rule reordering, hot reload, external source routing and restart recovery passed. The browser opened the management panel from the sidebar. When Web claimed a blank hosted session with the default preset, the plugin restored the saved preset before applying its tool allowlist. Tool visibility and denied calls passed again after restart.

A separate upgrade test created hosted sessions with DSH and official IM 0.2.3-alpha.3 and plugin commit `3ee392f`. After shutdown, RC1 reused the same test directory. The active session ID, history summary, admission rules and retention settings survived. Tool permission checks, commands and subsequent loopback messages passed.

## Group member preset, 2026-12-06

Mobile QQ allowed all group messages and the admission rule stored them. With proactive replies off, a structured mention matching the configured group alias woke the bot and it recalled details from an earlier ordinary message. With proactive replies restored, an unmentioned message led to a note lookup, search, a NASA page read and a reply in QQ.

The complete prompt override had discarded Tavern sections. With composed prompts, Tavern verified the first live request and each of four character excerpts appeared once. The request listed only the 13 tools granted to this group.

Image generation, delivery and visual questions worked in QQ. The old Magpie adapter omitted image size limits. Upgrading to Player-MINEPIG development commit be74eaa restored vision in the same session. The shared instance uses Magpie for search. Text files were listed, written, read and delivered. The official QQ adapter omits the filename on byte uploads. QQ may display an unnamed attachment. Save it using the name in the reply.

All 38 local tests and the isolated DSH smoke test passed. Coverage includes spoofed mentions, command authorization, denied tools, rebinding and restart. Web video is deferred.

## Baseline, 2026-12-05

On 2026-12-05 the development build was 0.1.0-dev.0, source 672f72d, merged into dev at ba6d19c. Local Node was 22.23.1 and AWS Node was 24.22.0. Both used DSH and official IM 0.2.3-alpha.3.

## Normal entry points

- The local Web sidebar opened the full management panel on the right. The UI saved workspace, preset and model, activated a QQ subject and opened a workspace-hosted conversation showing the loopback model response. Official IM derives IDs from key and generation and rejects a collision with an ordinary session. Workspace attachment requires identical resolved paths.
- All ten tests passed with official Feishu decoding enabled. The isolated Web smoke test passed authentication, official QQ decoding, silent discovery, command authorization, sender withdrawal, rejection of another member's withdrawal, replies, rebinding, summary editing, retention and restart. Model and HTTP transport used loopback fixtures.
- The QQ source on the isolated AWS instance admitted only the designated test group and used Magpie group/gpt-ds-eco. Live checks covered silent discovery, manual activation, queue receipts, model replies, multiline help, status during execution, automatic summary and exim_history in the replacement session. Proactive participation stayed off. Cross-member withdrawal, quiet-hour boundaries and probability policy were exercised in isolation.
- QQ paragraph wrapping caused the official parser to miss /status. The model received the initial request and returned the test working directory to the group. After adding plugin parsing the command returned status directly. Inbound to outbound times were about 28 seconds and 2.3 seconds respectively, with second-resolution inbound timestamps. The fixed command left the hosted delivery count unchanged. This is one incident retest.
- The Feishu fixture used official decoding for ordinary context, mentions, help and unauthorized commands. The internal test app is owner-only with external sharing disabled and subscribes to `im.message.receive_v1` over a persistent connection. Ordinary message permission covers groups the bot joins. AWS restricts each official IM source to the designated bot and test group. Both connections were online together with proactive replies and topic starts disabled.
- In the live Feishu group, an ordinary message without a mention registered a pending subject silently. After manual binding with exim-chat and a member grant scoped to that group, three mentions requested /help, /status and a specific phrase. Both official storage and the Feishu client showed multiline help, idle status and the requested model reply.
- Platform quotas, tasks exceeding the QQ passive window, interruption during publication and concurrent processes have no live coverage.

## Permission comparison

The baseline QQ restricted-network preset 1.3.0 targets DSH 0.2.1-rc.2. Its isolated AWS copy passed verify-mount, verify-identity and verify-files. The identity and file scripts referenced a removed third-party IM path. The test copy used archived 5.9.1 and a copy of the original image fixture. The baseline offers eleven tools including web access, tasks, identity-scoped files and images. This evaluation reran the mount, identity and file cases. Full legacy integration and external image generation remain unverified.

The built-in minimal preset still includes shell and image capabilities. An early Web-first restore exposed a wider tool list, while execution guards denied file reads and direct sends. Official IM shares an already open Agent. Creation-time restrictions alone cannot guarantee the restored declaration list.

Use exim-chat as the group baseline. It mounts chat instructions, compaction and official session queries, with inherited restrictions, creation and restore checks, and execution guards. Query targets are checked against the subject even within a shared workspace. The smoke test saw exactly five tools before and after restart.

| Task | Result |
|---|---|
| Read this chat and binding summaries | im_history and exim_history succeeded |
| Search an earlier session of this subject | session_event_search succeeded. session_event_read is also exposed for raw events |
| Specify another chat or unrelated session | Execution denied |
| Send directly or use general file reads | Execution denied. The plugin publishes according to subject and time policy |

## Migration and open decisions

Create and rebind per chat, retain the previous session and summary, check actual tools, model and workspace, then repeat after restart. To roll back, select the prior session in history. Legacy third-party sessions require separate migration because official IM cannot adopt them directly. The new baseline omits the former web, file, image and task capabilities.

For future extensions, start with subject-authorized read queries, then evaluate directory-scoped files and images. Resolve identity and scope from the calling session and reject arguments targeting other identities or directories. Authorize writes and publication separately. Retest scope violations, revocation and restore for each extension. Official raw queries can reveal complete events in authorized sessions, so keep private material out of group workspaces. The extension inventory remains undecided.
