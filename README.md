# AI Model Inspector

A lightweight Vite app for viewing model metadata, tensor descriptors, and graph declarations directly in the browser. Inspect GGUF, ONNX, SafeTensors, MLX, NumPy, OpenVINO IR, TFLite or LiteRT, and standalone Core ML files.

## Usage

Open the [browser inspector](https://ai-model-inspector.com/#upload-panel) and choose or drop one model with its companion files. Use **Choose folder** where available to preserve relative paths for sharded models and repositories. Review any inspection warnings before interpreting the results.

## Supported formats

| Format | Select | Available in the report |
| --- | --- | --- |
| [GGUF](https://ai-model-inspector.com/gguf-viewer) | `.gguf` v2 or v3 | Header, metadata, tensor descriptors, inference RAM, and alternative quantization projections |
| [ONNX](https://ai-model-inspector.com/onnx-viewer) | `.onnx` | Model properties, graph interfaces, nodes, initializers, tensor relationships, and an inference RAM estimate. External weight files are outside the report. |
| [SafeTensors](https://ai-model-inspector.com/safetensors-viewer) | `.safetensors` or `.safetensors.index.json` with its shards | Tensor names, shapes, data types, offsets, metadata, and shard coverage checks |
| [MLX](https://ai-model-inspector.com/mlx-viewer) | `config.json`, MLX-marked SafeTensors, and the index if sharded | Configuration, available tensor descriptors, and warnings for incomplete or unconfirmed repositories |
| [NumPy](https://ai-model-inspector.com/numpy-viewer) | `.npy` or `.npz` | Shape, data type, memory order, and descriptors for readable archive entries. Pickled object data is never loaded. |
| [OpenVINO IR](https://ai-model-inspector.com/openvino-viewer) | IR 10 or 11 `.xml` and matching `.bin` | Top-level layers, connections, and interfaces. The BIN file size is used to check declared weight ranges. |
| [TFLite / LiteRT](https://ai-model-inspector.com/tflite-viewer) | Schema version 3 `.tflite` | Subgraphs, inputs and outputs, tensors, and operators. Signature aliases and embedded metadata buffers are outside the report. |
| [Core ML](https://ai-model-inspector.com/coreml-viewer) | Standalone `.mlmodel` | Specification version, model type, declared feature interfaces, and metadata. `.mlpackage` and `.mlmodelc` are unsupported. |

The inspector reads declarations and metadata. Weight and array values and model execution are outside the available reports. Only GGUF and ONNX have file-based RAM estimates. The [standalone LLM memory estimator](https://ai-model-inspector.com/llm-memory-estimator) estimates RAM or VRAM from architecture and workload settings without a model file.

On the [Compare page](https://ai-model-inspector.com/compare), add one model of the same format to each dropzone, including its companions. The [Nemotron sample report](https://ai-model-inspector.com/samples/nvidia-nemotron-3-5-bolt-e4b-4gb) shows a GGUF language model and its vision/audio projector. You can download individual inspections as JSON and hash a single GGUF or ONNX file locally with SHA-256.

## Privacy

Files are processed locally by the browser. The model parser does not upload model files to a server or call a model-inspection API, and the app does not require an account.

Ordinary requests for pages and assets are separate from local model-file processing. See the site's privacy page for details about hosting traffic and browser storage.

Because parsing happens on-device, very large or malformed files may be slow or may exhaust browser memory.

## Run Locally

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Run the tests before previewing the production build.

```sh
npm test
npm run build
npm run preview
```

Run `npm.cmd` in PowerShell if execution policy blocks the npm script shim. The production output is in `dist/`. Preview the homepage, the extensionless guide routes linked from `/docs`, `/sitemap.xml`, and `/robots.txt`.

## Development

The inspector UI lives in `src/main.js`, and `src/modelParserRegistry.js` connects the format-specific parsers. The runtime and static homepage both link to format guides.

For a parser issue, include the browser version, file format and version if known, selected file layout, steps to reproduce, and the observed report warning or error. A small, non-sensitive fixture is helpful when it reproduces the issue.

For GitHub discoverability, use a repository description that mentions local model inspection, set the project website to the hosted inspector, and add topics such as `model-inspection`, `gguf`, `onnx`, and `safetensors`.

### Standalone memory planning

`src/manualEstimator.js` connects the static estimator form to `estimateManualLlmResources` in `src/resourceEstimator.js`. Users supply total stored parameters, weight quantization, attention layers, KV heads, key/value head dimensions, cached context, parallel sequences, and cache precision. Missing architecture values are rejected rather than inferred from a model name or parameter count.

- Weights: parameters × effective bits per weight ÷ 8. GGUF selections reuse the existing mixed-quantization ranges; custom effective bits can include storage overhead.
- KV cache: layers × KV heads × (key dimension + value dimension) × bytes per element × context tokens × parallel sequences.
- Total: weights + cache + max(10% of weights, 256 MiB), reusing the file estimator's runtime allowance.

Results use GiB (2³⁰ bytes) and show alternative CPU-only RAM and fully GPU-resident VRAM scenarios. They are estimates, not measured peaks. The model assumes identical dense full-attention decoder layers; partial offload, multi-GPU placement, hybrid/sliding-window attention, compressed/quantized caches, prefill activation peaks, and host loading copies are not modeled. Detailed assumptions and formulas are readable directly in the estimator's HTML.

The format landing pages are static files in `public/`. The estimator is a second Vite HTML entry. Firebase serves extensionless URLs using `cleanUrls`. The Vite configuration mirrors those routes in development and preview, including `/docs` → `/docs/index.html`.

## Deploy

```bash
firebase deploy
```

running on windows may need 

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

Before the AI takes over the world, [you can buy me a coffee.](https://buymeacoffee.com/mejustandrew)
