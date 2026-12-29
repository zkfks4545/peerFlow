---
name: peerflow
description: Run a two-agent PeerFlow Review through the peerflow MCP server in Cerium. Use when asked for independent proposals, mutual challenge and a jointly reviewed specification. Use Build for implementation and independent verification.
---

# PeerFlow Review and Build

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
