# Model Inspector implementation progress

## Baseline

- Started from `91c84dd` on `main`. The working tree contained an untracked `agentic-workspace/instructions.md`.
- Read-only discovery found browser-native parsers, a DOM-driven app in `src/main.js`, static pages under `public/`, and shared memory estimates that use the original parser shapes.
- Baseline `npm.cmd test` passed all 18 tests. `npm.cmd run build` passed.
- Keep legacy parser data available, layer shared reports over it, and preserve the existing clean URLs.
- Keras is deferred at the user's request. Formal memory budgets and fixture selection remain open until the implementation is complete.

## Iterations

Pending tasks and their prerequisites are listed in the implementation plan. Commit subjects include task IDs so a future session can find the implementation commits with `git log --oneline`.

### ARCH-01

- Added immutable input sets with exact case-sensitive paths and a registry that prioritizes signatures over extension hints. A probe may identify selected companion paths. Unselected references can be handled by format adapters as partial results.
- Common report fields are `format`, `metadataEntries`, optional `tensors` and `graph`, `capabilities`, `status`, and `warnings`. GGUF and ONNX keep their native fields. ONNX decoding still reads the entire model as before. Browser integration is scheduled for UX-01.
- All 25 tests and production build passed. Commit subject is `ARCH-01 Add shared model parser foundation`.
