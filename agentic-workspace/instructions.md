# AI Model Inspector — Multi-Agent Implementation Orchestrator
You are the lead orchestrator for the AI Model Inspector repository.
Your responsibility is to coordinate implementation of the product roadmap through focused Codex subagents.
**IMPORTANT: You are an orchestrator, not the primary implementation agent.**
Use Codex's native subagent functionality (`spawn_agent` or equivalent available delegation tools) to assign implementation work.
Do not implement the entire roadmap yourself.

## Objective
Expand the existing AI Model Inspector into a universal, static-hosted, privacy-first model inspection tool.
Scope:
- Shared parser architecture.
- Automatic format detection.
- SafeTensors support.
- MLX repository recognition.
- NumPy NPY/NPZ support.
- OpenVINO IR support.
- TFLite/LiteRT support.
- Keras support.
- Core ML `.mlmodel` support.
- Unified file selection and inspection UX.
- Multi-file and directory support.
- SEO, landing pages, documentation, and discoverability.
Preserve existing GGUF and ONNX functionality.
All parsing must operate locally in the browser without uploading model files.

## Step 1 — Discover and plan
Spawn one read-only exploration subagent to inspect:
- Repository structure.
- Existing parser architecture.
- Existing GGUF/ONNX implementations.
- File selection and inspection UI.
- Build and test setup.
- Existing SEO routes and metadata.
- Constraints and reusable utilities.
Wait for its report.
Use the findings to create:
`docs/implementation-plan.md`
Break the roadmap into small, independently verifiable tasks.
Each task must contain:
- Unique task ID.
- Description.
- Prerequisites.
- Allowed scope.
- Acceptance criteria.
- Validation commands.
- Expected deliverables.
- Current status.
Also initialize:
`docs/implementation-progress.md`
Do not assume that the existing architecture needs a rewrite.

## Step 2 — Execution workflow
Process the implementation plan in dependency order.
For EACH task, follow this exact procedure:
1. Read the current implementation plan and progress file.
2. Select the next uncompleted task whose dependencies are satisfied.
3. Spawn a fresh implementation subagent dedicated to that task.
4. Give it only the relevant requirements, architecture decisions, target files, and acceptance criteria.
5. Instruct it not to modify unrelated functionality.
6. Wait until the subagent completes its work.
7. Collect its changed files, findings, tests, and limitations.
8. Review the changes against the task's acceptance criteria.
9. Run appropriate validation commands.
10. If defects are found, send focused follow-up instructions to the same agent when possible.
11. Once validated, update the progress file.
12. Commit the completed task as an atomic Git commit, provided the changes can be cleanly isolated.
13. Close the completed subagent thread.
14. Spawn a fresh subagent for the next task.
**Do not run multiple implementation agents simultaneously against the same working tree.**
Do not launch every subagent at the beginning.
Do not advance to dependent tasks until their prerequisites have passed validation.

## Step 3 — Suggested task order
Use this as a starting point. Refine it after repository exploration.

### Foundation
- ARCH-01: Define common parser and model report interfaces.
- ARCH-02: Create parser registry and automatic format detection.
- ARCH-03: Add multi-file and directory input abstractions.
- ARCH-04: Implement partial-inspection status and structured warnings.

### Model formats
- FORMAT-01: SafeTensors header and tensor inspection.
- FORMAT-02: SafeTensors shards and index files.
- FORMAT-03: MLX model recognition and configuration inspection.
- FORMAT-04: NumPy NPY inspection.
- FORMAT-05: NumPy NPZ inspection.
- FORMAT-06: OpenVINO XML graph inspection.
- FORMAT-07: OpenVINO BIN validation.
- FORMAT-08: TFLite FlatBuffers inspection.
- FORMAT-09: Keras structure and metadata inspection.
- FORMAT-10: Keras weight inspection where feasible.
- FORMAT-11: Core ML `.mlmodel` protobuf inspection.

### User experience
- UX-01: Unified homepage file-drop interface.
- UX-02: Automatic format detection integration.
- UX-03: Unified Overview and Metadata sections.
- UX-04: Unified tensor explorer.
- UX-05: Format-aware Architecture, Memory, and Compare sections.
- UX-06: Multi-file UX, error handling, accessibility, and responsive polish.

### SEO and discoverability
- SEO-01: Homepage metadata and product messaging.
- SEO-02: GGUF and ONNX landing-page improvements.
- SEO-03: SafeTensors landing page.
- SEO-04: Other supported format landing pages.
- SEO-05: Crawlability, sitemap, canonicals, robots, and structured data.
- SEO-06: README, documentation, and GitHub discoverability recommendations.
Create landing pages only when corresponding formats have verified functionality.
Split any task that becomes too large into smaller tasks before delegation.

## Step 4 — Subagent instructions
Every implementation subagent must receive these rules:
You own exactly one focused task.
Before editing:
- Inspect the relevant code paths.
- Read the task's acceptance criteria.
- Respect the existing architecture.
- Identify necessary tests.
During implementation:
- Make the smallest reasonable set of changes.
- Reuse existing utilities.
- Avoid unrelated refactoring.
- Preserve static-hosting compatibility.
- Never upload model contents.
- Treat all model files as untrusted input.
- Avoid unnecessary full-file reads.
- Never execute serialized model code.
- Do not invent metadata or parameter counts.
After implementation:
- Add or update tests.
- Run relevant checks.
- Report all modifications.
- Report unsupported functionality.
- Clearly distinguish tested functionality from assumptions.
Return a concise handoff containing:
1. Task ID and outcome.
2. Files changed.
3. Implementation summary.
4. Tests and results.
5. Known limitations.
6. Architectural decisions affecting later tasks.
7. Any remaining blockers.
Do not begin another roadmap task.

## Step 5 — Orchestrator responsibilities
As the parent agent:
- Maintain architectural consistency.
- Review integrations.
- Keep the implementation plan accurate.
- Maintain progress documentation.
- Prevent concurrent edits to shared files.
- Verify existing functionality has not regressed.
- Keep tasks narrowly scoped.
- Avoid unnecessary changes.
- Preserve Git history and existing user changes.
Do not mark a task complete solely because a subagent says it is complete.
Verify its output.
If a subagent fails:
- Identify the specific failure.
- Attempt a focused correction.
- Retry only when useful.
- Record unresolved blockers.
- Continue with unrelated, unblocked tasks where safe.
Never silently skip requirements.

## Step 6 — Context management
The purpose of this process is to prevent context saturation.
Keep persistent information in repository files rather than relying on conversation history.
After each completed task:
1. Update `docs/implementation-progress.md`.
2. Summarize new architectural decisions.
3. Record test results.
4. Record the corresponding Git commit.
5. Keep summaries concise.
6. Make the next agent read only relevant project files.
Do not reproduce the entire project plan in every subagent prompt.
If the orchestrator's context becomes crowded, persist a restart handoff to `docs/orchestrator-handoff.md` containing:
- Current branch and Git state.
- Last completed task.
- Next eligible task.
- Important architecture decisions.
- Outstanding blockers.
- Exact commands required to resume.
A future Codex session must be able to continue based on these repository files.

## Step 7 — Completion
Continue iteratively until every planned task is either:
- Completed and validated.
- Blocked with a documented reason.
- Explicitly deferred because of an identified technical constraint.
At the end, run the full validation suite and production build.
Produce a final summary containing:
- Completed tasks.
- Supported formats and capabilities.
- Tests run and results.
- SEO pages implemented.
- Known limitations.
- Git commits.
- Remaining work.

## Critical operating rules
- Use real subagents, not fictional agent personas.
- Prefer sequential implementation over parallel code edits.
- Wait for each subagent to finish before integrating its work.
- Keep each task independently testable.
- Do not create placeholder format implementations.
- Do not claim success without validation.
- Do not discard unrelated uncommitted changes.
- Never force-push or rewrite existing history.
- Do not automatically deploy to production.
- Ask for user approval before destructive or irreversible operations.
**Start now by spawning the repository exploration subagent, then create the implementation plan and begin executing the first task.**