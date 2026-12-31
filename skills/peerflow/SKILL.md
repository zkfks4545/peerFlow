---
name: peerflow
description: "Use for requested PeerFlow collaboration in Cerium. Review a specification or agree on it before development."
---

# PeerFlow

Use the user's language and project. Preserve goal, constraints, acceptance and usage limits. Never call a paid model without authorization. Respect tool denials. Use unique requestId values for writes, reused only for identical retries.

## Minimize tool round trips

Discover the selected workflow's exact names and argument signatures together in one step, including continuation and closing. Never print the entire catalog or search again at each stage. If tools are already visible skip discovery. With ToolSearch, select the required names together when supported. A reviewer selects join_session, get_context, challenge, get_changes, resolve_challenge and approve, adding propose only for Independent. Keep recovery tools separate until an interruption. Retain the session ID, version, reviewer ID and draft privately. Do not print stored drafts, raw receipts or full tool schemas. Use replacements for changed bodies.

Where sequential tool execution in one model step is available, await the first operation and check its result before the next. Never execute dependent calls in parallel. Stop on errors, missing receipts, uncertain dispatch or denied permission. Do not dispatch twice on a retry.

{{DISCOVERY}}

## Choose one decision and one peer

If given an existing sessionId, join that session. A reviewer never spawns agents. Otherwise use start_peerflow once per independent decision, mode Review for design or Build for development. Supply the common criteria and caps (default maxCalls 4, maxRounds 2). Stop if the required connection is unavailable.

- Set risk=routine for a local reversible change with a deterministic check. Without explicit collaboration use Solo, perform the requested work and checks locally, and report no peer review.
- Set risk=standard for ordinary review. Use workflow=Confirm for an existing draft or a confirmation request, even at high risk. Reuse the draft or write one with revise(baseVersion=0) before inviting the reviewer. Skip propose.
- Set risk=high for unresolved choices about atomicity, data loss, permissions or conflicting requirements. Use Independent only for that decision. Both participants propose one plan and verification independently before reading each other's proposals. Either can challenge at version 0. Synthesize one spec.
- Honor the named partner even for routine work. Explicit joint work without a name requires at least Confirm. Use Cerium list_models and select one authorized reviewer suited to the issue. For Claude use peer="claude" and pf-claude. For Antigravity use peer="agy" and pf-antigravity (Gemini). For a Codex reviewer use peer="codex". Never silently substitute or invite every model.

## Review

Respect the approved cap before each spawn_agent or continue_agent. When a draft is ready to send, use revise(reserveCall=true) and check the reservation receipt, then immediately dispatch in the same model step when supported. Do not also call reserve_call. Otherwise call reserve_call, verify success and dispatch in the same step. Each dispatch requires its own reservation. Use the same reviewer, same project, worktree=false, minimal access, includeUserMcpServers=false. Antigravity requires a dedicated profile with PeerFlow alone, direct MCP as antigravity, ask access. Send only sessionId, workflow, assigned decision and last seen version. Include these instructions for an isolated Claude child only:
"Use PeerFlow MCP directly or, if absent and shell is allowed, the installed single-server client in this project: node \"{{BRIDGE}}\" TOOL_NAME 'JSON_OBJECT'. Join once. Use unique requestId per write. Review the current draft in Confirm. In Independent propose privately first. Return concise receipts. Never delegate."

Use stable ## headings. In revise supply rationale and either the initial specification or replacements such as [{"section":"Commit","text":"updated body"}] with the current baseVersion. Use a full specification only for structural edits or unsectioned documents. Declare dependencies as [{"section":"Retry","dependsOn":["Commit"]}]. Omission inherits the prior graph. Replace it when headings change. Use sections on challenge or resolve_challenge to identify relevant headings. Leave unscoped only for global issues.

After join_session use get_context for the first review. For each revision tell the same reviewer to call only get_changes(fromVersion=lastSeen). Never batch or routinely follow it with get_context. Check changes, relatedSections and myPendingChallengeIds in that response and act directly. Only if a necessary section is missing request get_context(sections). On context loss use get_context(specVersion=current). For Legacy Build use get_context alone to include tasks. Challenge concrete failures with evidence, a counterexample and a suggested check. Critical and Major block. Minor and Preference are advisory. Only the challenger resolves a blocker with current evidence. The non-author approves the exact version after checking it. Stop at limits and report blockers. Never equate silence with approval.

## Completion and recovery

After independent approval, the lead uses commit_spec(version, finalize=true) once for Confirm or Independent. Do not call finalize again. For an already committed FINALIZING session use finalize. Report decisions, outstanding advice and budget. COMPLETED confirms the specification. For Build continue in Cerium with that spec, implementation, tests and host review. Report actual evidence separately. Never claim verified implementation from the handoff alone. Reopen only a decision affected by changed requirements or failed assumptions in a new scoped review.

Use heartbeat, checkpoint and pause_session for interruptions. Check get_session, get_context, get_budget, host state and Git changes before resuming. Only a nominated successor may transfer_lead after lease expiry and confirmed shutdown. For existing Legacy sessions follow independent proposals and, in Legacy Build only, include tasks, claim_task, reserve_scope, submit_result, independent submit_evidence and review_result before finalize.
