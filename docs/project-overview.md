# Project overview

AI Model Inspector is a static Vite application for inspecting model metadata, tensor descriptors, and graph declarations in the browser. It supports GGUF, ONNX, SafeTensors, MLX, NumPy, OpenVINO IR, TFLite, and standalone Core ML models.

## Repository layout

| Location | Role |
| --- | --- |
| `index.html`, `src/main.js`, `src/style.css` | Static homepage, interactive inspector, and inspector styles. The runtime renders its own homepage markup. |
| `compare.html` | Compare page with two model inputs. It uses the same inspector runtime and styles. |
| `src/modelInput.js`, `src/modelSelection.js`, `src/modelParserRegistry.js` | Normalize selected files and paths, detect formats, and group model files with their companions. |
| `src/*Parser.js`, `src/modelReport.js`, `src/reportPresentation.js` | Read format-specific metadata and build and present reports with capabilities and inspection warnings. |
| `llm-memory-estimator.html`, `src/manualEstimator.js`, `src/resourceEstimator.js` | Standalone memory planning form and calculation logic. The inspector also uses `resourceEstimator.js` for GGUF and ONNX estimates. |
| `src/hashWorker.js` | Computes SHA-256 fingerprints for individual GGUF and ONNX files in a browser worker. |
| `public/` | Static guides, site pages, shared content styles, and crawl files. `public/docs/` supplies the website's `/docs` routes and `public/samples/` contains public model reports. |
| `docs/` | Repository documentation, including the implementation plan and progress notes. |
| `test/` | Node test suites, fixtures, and browser test pages. |
| `vite.config.js`, `firebase.json` | Vite builds the Inspect, Compare, and memory estimator entry points into `dist/`. Firebase Hosting serves that directory. Vite mirrors Firebase's extensionless routes during development and preview. |

## Inspection flow

The inspector accepts files and folders through the file picker or drag and drop. The selection code preserves relative paths so the parser registry can detect formats and find companion files. Format-specific parsers produce reports that the UI uses for inspection, comparisons, and JSON export. Selected files stay in the browser throughout this flow.

## Local development

- `npm ci` installs the locked dependencies.
- `npm run dev` starts the Vite development server.
- `npm test` runs the automated Node test suites.
- `npm run build` creates the production site in `dist/`.
- `npm run preview` serves the production build locally.
