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

### FORMAT-01

- Added SafeTensors header and shard index inspection. Tensor descriptors are validated against the payload size without reading tensor data. Missing, invalid, or inconsistent shard references produce partial reports containing the verified tensors.
- Registry probes share small prefix reads and pass parsed metadata to the selected parser. Selection should detect named indexes before their candidate shards and suppress paths claimed by a detected bundle.
- Header reads respect the reference reader's 100 MB format limit, also used for JSON indexes. A renamed metadata-only file requires a filename hint. Browser integration is pending.
- All 33 tests passed. Architecture commit `f5628be`. Commit subject is `FORMAT-01 Inspect SafeTensors models and shards`.

### FORMAT-02

- MLX classification uses the exporter marker in a validated tensor header, then groups a same-directory `config.json`, canonical index, and referenced weights. A config selected by itself can show metadata as uncertain. Generic configs do not compete with ordinary SafeTensors in folder selections.
- SafeTensors and MLX share a probe and parsed descriptors. The registry allows that adapter to refine the detected format. Within one selection an MLX repository lookup is reused by its artifacts.
- All 38 tests passed for commit `0a0a5bd`, including the conflicting-shard metadata check. SafeTensors commit `e6a7c88`.

### FORMAT-03

- NPY reads versioned headers for array shape, dtype and ordering. Structured and object dtype metadata can be inspected without evaluating Python literals or reading pickled objects.
- NPZ reads ZIP directory records and supports stored and deflated NPY members. Pinned `fflate` enables incremental inflation because the native stream read ahead through a full test member. Renamed archives can be detected by their NPY member names. Full ZIP64 directories and payload CRC validation are outside header inspection.
- All 47 tests and the production build passed. Commit subject is `FORMAT-03 Inspect NumPy NPY and NPZ metadata`.

### FORMAT-04

- Native DOMParser recognizes OpenVINO IR XML and reports top-level layers, edges, interface ports and declared weight ranges. Only the matching BIN size is read. Legacy IR versions and nested graphs are flagged as partial.
- All 47 Node tests and six Chrome tests passed. Run `npm.cmd run dev -- --host 127.0.0.1` and open `/test/openvinoParser.html` to reproduce the parser checks. NumPy commit `d8de586`. Commit subject is `FORMAT-04 Inspect OpenVINO IR graphs and weights`.

### FORMAT-05

- TFLite detection uses the TFL3 signature. The v3 reader follows graph metadata through a small page cache and skips tensor data buffers. Graph data contains subgraphs, operator codes and local tensor indices. Unsupported optional structures produce partial warnings.
- All 51 tests passed. An official TensorFlow Lite Micro sample yielded one subgraph, 10 tensor descriptors and three operators. OpenVINO commit `c6f002a`. Commit subject is `FORMAT-05 Inspect TensorFlow Lite graph metadata`.

### FORMAT-06

- Standalone `.mlmodel` files use an extension hint and protobuf envelope validation. The inspector reports model type, declared interfaces and metadata through bounded reads that skip the model payload. Core ML packages and payload interpretation are outside this scope.
- All 57 tests passed. Apple sample download was unavailable, so Core ML was verified with generated protobuf inputs. TFLite commit `0e97b5b`. Commit subject is `FORMAT-06 Inspect Core ML model metadata`.

### UX-01

- Homepage resolves standalone models and local bundles, retains exact relative paths, and rejects conflicting companion claims. Folder picker and folder drag support depend on browser APIs. Selection tokens cover traversals and parser awaits. Legacy comparison, replacement, file hashing, and JSON remain available.
- Generic single reports expose format, status, warnings and metadata. All 62 tests, production build, and five Chrome selection tests passed (`/test/modelSelection.html` through Vite dev). Core ML commit `6490339`. Commit subject is `UX-01 Connect local files and folders to the parser registry`.

### UX-02

- Shared reports show format-aware Overview, metadata, paged tensor/array descriptors, supported graph structure, and declared Core ML interfaces. Same-format comparisons use common observable sections, exclude source paths from structural equality, and show partial coverage warnings. Legacy GGUF estimates and ONNX graph/trace remain available.
- All 62 tests, ten Chrome smoke tests (including keyboard/focus and narrow table overflow), and production build passed. Selection commit `b767468`. Commit subject is `UX-02 Present unified format-aware model reports`.

### SEO-01

- Added static guides for SafeTensors, MLX, NumPy, OpenVINO, TFLite/LiteRT and Core ML. Refreshed GGUF/ONNX guides and linked all eight from the homepage and docs. Updated metadata, sitemap, README, About and Privacy. Moved the shared favicon into the static output.
- Final `npm.cmd test` passed all 63 checks and `npm.cmd run build` passed. Chrome passed ten model-selection/report checks and six OpenVINO parser checks. Production preview served all 20 canonical routes and the app bundle, CSS, favicon, robots and sitemap. Verified a generated SafeTensors report at desktop and mobile widths.
- UX report commit `cc610b2`. Commit subject is `SEO-01 Document and link all verified model formats`.

## Remaining scope

Keras remains deferred. A project-wide memory policy and a real-model regression corpus were not selected. Format-specific parser limits are documented in the README and the corresponding guides. No deployment was performed.
