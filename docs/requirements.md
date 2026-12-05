# dsh-exim first-version requirements

[中文](requirements.zh.md)

## Scope

The first version focuses on group bots for QQ and Feishu. The independent dsh-exim plugin uses the official DSH IM service and its adapters. All extensions live in this plugin. Personal assistants and a persistent identity shared across chats are planned for later versions.

## Chats and sessions

An IM subject is one group or direct chat for a particular platform and bot account. Active bindings are one-to-one. Each subject can have at most one active session, and each session can serve at most one subject at a time.

1. An admitted message lets the plugin discover an unbound subject. In manual mode, mark it pending activation until the user selects a session in DSH. Prevent fallback to the official shared session while pending.
2. Users can select an existing session. For a new session, determine its workspace and permission settings before creation. Users can preset a default workspace and creation parameters. With automatic creation enabled, create and bind a separate session for each new subject using those defaults.
3. After activation, route subsequent messages to the bound session according to the subject’s rules. Users can change the binding in DSH. Route new messages to the new session and retain the previous binding in history.

## Binding history and retrieval

Persist successive bindings for each subject and let users inspect previous sessions. Provide an Agent tool that lists former session IDs and summaries for the current subject. The Agent can then use official DSH session tools to retrieve details as needed. The index survives expiration of IM messages.

For example, after group A moves from S1 to S2 and DSH restarts, S1 still appears in A’s history. S2 can use the summary to decide whether to retrieve details. Indicate when deletion or workspace permissions prevent retrieval.

## Context and participation

- Apply soft filtering per subject to control which IM content enters context automatically. Tools may still retrieve excluded content within official retention and permission limits.
- Provide a configurable model for evaluating messages and deciding when to participate. Exact tasks and invocation conditions remain open.
- Support mentions, joining ongoing discussions, and scheduled triggers. The bot can initiate new topics. Users can configure the pool of candidate topics for a subject through IM commands.

## Management interface

A DSH sidebar entry opens a full management view in the main area on the right. Show one card per subject. Clicking a card expands its settings. Users can activate subjects, bind or rebind sessions, inspect binding history, and configure session defaults, context rules, the decision model and participation.

## Open decisions and verification

- Handling messages received before activation and tasks in progress during rebinding.
- Filter rules, context timing and budgets, model configuration scope and topic command permissions.
- How and when to obtain historical summaries and who can see them across workspaces.
- Which existing sessions the official APIs can bind, particularly ordinary Web sessions, and which tools each can use.
