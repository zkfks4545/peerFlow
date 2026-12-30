---
name: peerflow
description: "Use when the user mentions PeerFlow, including 'PeerFlow로 Claude랑 같이 개발해줘'. Start Cerium collaboration automatically. Build for implementation, Review for design."
---

# PeerFlow Review and Build

When reviewing as Antigravity, use only the peerflow MCP directly. If the user asks for agy or Antigravity, pass peer="agy" to start_peerflow. Use the antigravity provider and Gemini model in place of Claude throughout. Select pf-antigravity when available. Require an existing PeerFlow MCP connection for actor antigravity in the same project. Use ask access and only the PeerFlow MCP for review. Never use the Claude bridge for agy. If the reviewer cannot reach the session, stop and report the missing connection.

In Cerium Work, use the user's current task and project. Ask only for a missing goal. For a new session call start_peerflow once with mode Build for development, Review for design, goal, constraints, acceptance and the user's caps (default maxCalls 4). This replaces convene. Keep sessionId. If the tool is disabled, report that and stop. If an existing session is specified, join it instead.

Codex lead: propose first. Use Cerium list_models to select Claude. Before each spawn_agent or continue_agent reserve_call and check the remaining budget. Spawn exactly one Claude with worktree=false and includeUserMcpServers=false for Claude. Antigravity always loads user MCPs, so use it only with a dedicated profile containing PeerFlow alone. Use the same project and permitted tools. Never enable unrelated MCPs. Send the session ID, assigned stage and these instructions, without your draft:
"Use the peerflow skill. In this isolated child, use PeerFlow MCP directly when available. Otherwise use the installed single-server MCP client in the current project with ordinary shell permissions: node \"{{BRIDGE}}\" TOOL_NAME 'JSON_OBJECT'. Include sessionId in each call and unique requestId in writes. First get_context, join_session, propose independently, then get_context and challenge only real defects. Return concise receipts. Do not spawn agents."
If shell or MCP is denied, respect that decision. In each follow-up instruct Claude to recheck every own issue, submit the appropriate tools and evidence, and approve only the exact verified version. For Build, lead edits real files after reserve_scope and submits actual changes. Claude reads files, checks results and calls submit_evidence and review_result. Use one follow-up for spec review and another for implementation review. Do not finalize early.

For Build, convene with mode Build. Include tasks in every revise, each with a stable id, description, exact relative paths and dependsOn in topological order. After commit_spec, list_tasks, claim_task and reserve_scope before edits. Submit changed paths and result, plus source for artifact-only sessions. The other participant inspects the exact revision, submits evidence and calls review_result. Report failed checks accurately. On rejection revise the result and request fresh evidence. Use request_reopen with affected task IDs for changed requirements. Finalize only after all tasks are verified.

Use the user's language. Keep the shared goal, constraints and acceptance criteria unchanged. Use the `peerflow` MCP server for collaboration state. Give each mutation a unique `requestId` within the session. Reuse that ID and identical arguments only when retrying the same operation.

## Recovery

Use heartbeat before the lease expires and checkpoint after meaningful changes. On interruption inspect get_context, get_budget, list_tasks, the actual host and Git diff. Pause when evidence is uncertain. Only the nominated successor can transfer_lead after expiry and confirmed host shutdown. Use the current epoch. The active lead may recover_task after checking prior work. Keep the old changes. Resume only after reconciling the workspace and checkpoints.

## Independent proposals

- The first recipient calls `convene` with a fresh `sessionId`, the other connection's configured `peer` ID, the common request and agreed limits. Submit an independent `propose` before asking the other participant to work. Never put an initial conclusion in the invitation.
- Before an authorized host invocation, reserve one call with `reserve_call`. In Cerium, use `spawn_agent` for a new participant and `continue_agent` for a follow-up. Only use `includeUserMcpServers: true` with an approved set of external servers. Let pending approval finish without repeating the request. Send the session ID, common task and these protocol instructions. Do not copy draft text into chat, files or summaries.
- The invited participant checks their configured identity with `get_context`, calls `join_session`, then independently submits `propose` with a verification method. If both endpoints have the same identity or one cannot reach the session, report the problem. Never submit a review on the other participant's behalf.
- During ANALYZING, return only a receipt to the host. Read proposals through `get_context` after release. An expired deadline is not approval. Keep prompt content, tool results and evidence free of credentials.

## Review and decision

- Compare the proposals against the original criteria. Give concrete counterexamples via `challenge` at version 0 for proposals or the current spec version. Use Critical or Major for blocking defects. Return concise issue IDs to the host.
- Either participant may `revise` with the current `baseVersion`, a complete specification and the reason for the change. Consult `get_budget` before another round. Each new version needs a fresh review. The original challenger uses `resolve_challenge` only after checking the fix.
- Before approval or commit, each challenger rechecks their own issues against the current version. A resolution for an earlier version needs a fresh `resolve_challenge` after checking that the fix still holds. Check myPendingChallengeIds after every revision, including Minor and Preference. Recheck and resolve each fixed ID separately with current evidence. Read get_context again and verify pendingChallengeIds is empty before approval or commit.
- The non-author verifies the exact version and records evidence with `approve`. Distinguish design checks from executed tests. After `commit_spec`, the initiator calls `finalize` and reports the version, decisions, evidence, open issues and budget. A completed Review confirms the specification only.
- If a limit or unresolved critical dispute prevents progress, state the evidence, options and impact. Use `report_blocker` for a terminal block in this prototype. Do not retry indefinitely or claim completion.
