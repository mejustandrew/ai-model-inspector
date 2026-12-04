import './style.css';
import { readDroppedFiles, resolveModelSelection } from './modelSelection.js';
import {
  comparableValuesEqual, getComparisonRecords, getOverviewFields, getReportTables,
  hasSharedComparisonEntries,
} from './reportPresentation.js';
import {
  estimateInferenceResources,
  getDefaultInferenceSettings,
  getGgufQuantizationRequirements,
  getInferenceContextOptions,
} from './resourceEstimator.js';

const app = document.querySelector('#app');
const isComparePage = app.dataset.page === 'compare';

app.innerHTML = `
  <canvas class="graph-background" id="graph-background" aria-hidden="true"></canvas>
  <header class="site-header">
    <a class="site-brand" href="/" aria-label="AI Model Inspector home">AI Model Inspector</a>
    <nav class="site-nav" aria-label="Primary navigation">
      <a href="/"${isComparePage ? '' : ' aria-current="page"'}>Inspect</a>
      <a href="/compare"${isComparePage ? ' aria-current="page"' : ''}>Compare</a>
      <a href="/docs">Docs</a>
      <a href="/about">About</a>
      <a href="https://github.com/mejustandrew/ai-model-inspector" rel="noreferrer" target="_blank">GitHub</a>
    </nav>
  </header>
  <div class="app-controls">
    <button
      class="theme-toggle"
      id="theme-toggle"
      type="button"
      aria-pressed="false"
      aria-label="Switch to light theme"
      title="Switch to light theme"
    >
      <span class="theme-toggle-icon" aria-hidden="true">&#9681;</span>
    </button>
    <button
      class="motion-toggle"
      id="motion-toggle"
      type="button"
      aria-pressed="true"
      aria-label="Enable background motion"
      title="Enable background motion"
    >
      <span class="motion-toggle-icon" aria-hidden="true">&#10043;</span>
    </button>
  </div>
  <main class="shell">
    <section class="hero">
      <p class="eyebrow">Local model file analysis</p>
      ${isComparePage ? '<h1>Compare AI models</h1>' : '<h1>Inspect AI model files in your browser</h1>'}
      ${isComparePage ? '<p class="source-link">Compare two models of the same format.</p>' : `
      <p class="affiliate-message"><a href="https://runpod.io?ref=160aj2j9" rel="sponsored noopener" target="_blank">Run the model you want and more with Runpod. Get free credits to start using this link.</a></p>
      <div id="hero-description">
        <p class="source-link">
          The project is
          <a href="https://github.com/mejustandrew/ai-model-inspector" rel="noreferrer" target="_blank">
            public on GitHub.
          </a>
        </p>
      </div>`}
    </section>


    <section class="panel upload-panel" id="upload-panel">
      <div class="upload-dropzones${isComparePage ? ' has-compare-dropzone' : ''}">
        <div class="upload-slot">
        <label class="dropzone" for="file-input" id="dropzone">
          <input id="file-input" type="file" aria-label="${isComparePage ? 'Choose Model A files' : 'Choose model files'}" multiple />
          <button class="dropzone-remove hidden" id="dropzone-remove" type="button" aria-label="Remove first model">
            X
          </button>
          <span class="dropzone-title">${isComparePage ? 'Model A' : 'Drop model files here'}</span>
          <span class="dropzone-guidance">Drop one model and its companion files or a model folder.</span>
          <span class="dropzone-button" aria-hidden="true">Choose files</span>
          <div class="dropzone-selection hidden" id="dropzone-selection">
            <span class="dropzone-file mono" id="dropzone-file"></span>
          </div>
          <span class="dropzone-copy">The files never leave your device.</span>
        </label>
        <button class="folder-button hidden" id="choose-folder" type="button">Choose folder${isComparePage ? ' for Model A' : ''}</button>
        <input id="folder-input" type="file" webkitdirectory multiple hidden />
        <div id="selection-choices"></div>
        </div>
        ${isComparePage ? `<div class="upload-slot">
        <label class="dropzone compare-dropzone" for="compare-file-input" id="compare-dropzone">
          <input id="compare-file-input" type="file" aria-label="Choose Model B files" multiple />
          <button class="dropzone-remove hidden" id="compare-dropzone-remove" type="button" aria-label="Remove second model">
            X
          </button>
          <span class="dropzone-title">Model B</span>
          <span class="dropzone-guidance">Drop one model and its companion files or a model folder.</span>
          <span class="dropzone-button" aria-hidden="true">Choose files</span>
          <div class="dropzone-selection hidden" id="compare-dropzone-selection">
            <span class="dropzone-file mono" id="compare-dropzone-file"></span>
          </div>
          <span class="dropzone-copy">Choose another model of the same format and any companion files.</span>
        </label>
        <button class="folder-button hidden" id="compare-choose-folder" type="button">Choose folder for Model B</button>
        <input id="compare-folder-input" type="file" webkitdirectory multiple hidden />
        <div id="compare-selection-choices"></div>
        </div>` : ''}
      </div>
      <div class="upload-feedback">
        <div class="status" id="status" role="status">Waiting for model files.</div>
        <div class="hash-status hidden mono" id="dropzone-hash">
          <span class="hash-label">SHA-256:</span>
          <span class="hash-value" id="dropzone-hash-value"></span>
          <button class="hash-cancel hidden" id="hash-cancel" type="button" aria-label="Cancel SHA-256 calculation">
            Cancel
          </button>
        </div>
      </div>
    </section>

    <div class="results-layout" id="results-layout">
      <section
        class="panel results-navigation hidden"
        id="results-navigation"
        aria-labelledby="results-navigation-title"
      >
        <button
          class="results-navigation-toggle"
          id="results-navigation-toggle"
          type="button"
          aria-expanded="false"
          aria-controls="results-navigation-menu"
          aria-label="Open page navigation"
        >
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
          <span aria-hidden="true"></span>
        </button>
        <div class="results-navigation-menu" id="results-navigation-menu">
        <div class="results-navigation-copy">
          <h2 id="results-navigation-title">On this page</h2>
          <p id="results-navigation-summary"></p>
        </div>
        <nav
          class="results-navigation-links"
          id="results-navigation-links"
          aria-label="Model result sections"
        ></nav>
        </div>
      </section>

      <div class="results-content">


    <section class="panel hidden collapsible-panel" id="summary-panel" data-collapsed="false">
      <div class="panel-head">
        <div>
          <h2>Overview</h2>
        </div>
        <div class="panel-actions">
          <button
            class="panel-toggle"
            type="button"
            data-panel-toggle
            aria-expanded="true"
            aria-label="Collapse section"
          ></button>
        </div>
      </div>
      <div class="panel-body">
        <div class="summary-grid" id="summary-grid"></div>
        <div id="report-inputs" class="summary-list hidden">
          <h3>Selected model files</h3>
          <ul id="report-input-paths"></ul>
        </div>
        <div id="report-warnings" class="summary-list hidden">
          <h3>Inspection warnings</h3>
          <ul id="report-warning-list"></ul>
        </div>
      </div>
        </section>

    <section class="panel hidden collapsible-panel" id="resource-panel" data-collapsed="false">
      <div class="panel-head">
        <div>
          <h2>Inference RAM Estimate</h2>
          <p>Estimated CPU memory for one loaded model. Adjust the workload assumptions below.</p>
        </div>
        <div class="panel-actions resource-controls">
          <label>
            Context tokens
            <select id="resource-context"></select>
          </label>
          <label>
            Parallel sequences
            <select id="resource-batch">
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
              <option value="4">4</option>
              <option value="5">5</option>
              <option value="6">6</option>
              <option value="7">7</option>
              <option value="8">8</option>
              <option value="9">9</option>
              <option value="10">10</option>
            </select>
          </label>
          <button
            class="panel-toggle"
            type="button"
            data-panel-toggle
            aria-expanded="true"
            aria-label="Collapse section"
          ></button>
        </div>
      </div>
      <div class="panel-body">
        <div class="summary-grid" id="resource-summary-grid"></div>
        <div class="resource-notes" id="resource-notes"></div>
        <section class="quantization-requirements hidden" id="quantization-requirements">
          <div class="quantization-requirements-head">
            <div>
              <h3>Alternative GGUF Quantizations</h3>
              <p id="quantization-requirements-summary"></p>
            </div>
          </div>
          <div class="metadata-table-wrap quantization-table-wrap">
            <table class="metadata-table quantization-table">
              <thead>
                <tr>
                  <th>Quantization</th>
                  <th>Trade-off</th>
                  <th>Projected file size</th>
                  <th>Estimated total RAM</th>
                </tr>
              </thead>
              <tbody id="quantization-requirements-body"></tbody>
            </table>
          </div>
          <div class="resource-notes quantization-notes" id="quantization-requirements-notes"></div>
        </section>
      </div>
    </section>

    <section class="panel hidden collapsible-panel" id="compare-panel" data-collapsed="false">
      <div class="panel-head">
        <div>
          <h2>Comparison</h2>
          <p id="compare-subtitle">Common data first, then entries that differ or exist in only one model.</p>
        </div>
        <div class="panel-actions">
          <input id="compare-filter" type="search" placeholder="Filter by path or status" aria-label="Filter comparison entries" />
          <button
            class="panel-toggle"
            type="button"
            data-panel-toggle
            aria-expanded="true"
            aria-label="Collapse section"
          ></button>
        </div>
      </div>
      <div class="panel-body">
        <div class="summary-grid" id="compare-summary-grid"></div>
        <div id="compare-warnings" class="summary-list hidden">
          <h3>Inspection warnings</h3>
          <ul id="compare-warning-list"></ul>
        </div>
        <div class="metadata-table-wrap report-table-scroll" tabindex="0" role="region" aria-label="Comparison entries">
          <table class="metadata-table compare-table">
            <thead>
              <tr>
                <th>Data path</th>
                <th id="compare-left-title">Model A</th>
                <th id="compare-right-title">Model B</th>
              </tr>
            </thead>
            <tbody id="compare-body"></tbody>
          </table>
        </div>
        <div id="compare-pager"></div>
      </div>
    </section>

    <section class="panel hidden collapsible-panel" id="metadata-panel" data-collapsed="false">
      <div class="panel-head">
        <div>
          <h2 id="metadata-title">Metadata</h2>
          <p id="metadata-subtitle">Search extracted key-value pairs.</p>
        </div>
        <div class="panel-actions">
          <input id="metadata-filter" type="search" placeholder="Filter by key or value" aria-label="Filter metadata entries" />
          <button id="download-json" type="button">Download JSON</button>
          <button
            class="panel-toggle"
            type="button"
            data-panel-toggle
            aria-expanded="true"
            aria-label="Collapse section"
          ></button>
        </div>
      </div>
      <div class="panel-body">
        <div class="metadata-table-wrap">
          <table class="metadata-table">
            <thead>
              <tr>
                <th>Key</th>
                <th>Type</th>
                <th>Value</th>
              </tr>
            </thead>
            <tbody id="metadata-body"></tbody>
          </table>
        </div>
      </div>
    </section>

    <div id="structured-reports"></div>

    <template id="report-table-template">
      <section class="panel collapsible-panel" data-collapsed="false">
        <div class="panel-head">
          <div>
            <h2></h2>
            <p></p>
          </div>
          <div class="panel-actions">
            <input type="search" />
            <button class="panel-toggle" type="button" data-panel-toggle aria-expanded="true" aria-label="Collapse section"></button>
          </div>
        </div>
        <div class="panel-body">
          <div class="metadata-table-wrap report-table-scroll" tabindex="0" role="region">
            <table class="metadata-table report-table">
              <thead><tr></tr></thead>
              <tbody></tbody>
            </table>
          </div>
          <div class="report-paging"></div>
        </div>
      </section>
    </template>

    <template id="report-pager-template">
      <div class="report-pager hidden">
        <button type="button" data-previous>Previous</button>
        <p role="status"></p>
        <button type="button" data-next>Next</button>
      </div>
    </template>

    <section class="panel hidden collapsible-panel" id="graph-io-panel" data-collapsed="false">
      <div class="panel-head">
        <div>
          <h2>Graph Inputs & Outputs</h2>
          <p>Model interface as declared by the graph.</p>
        </div>
        <div class="panel-actions">
          <input
            id="graph-io-filter"
            type="search"
            placeholder="Filter by key or value"
            aria-label="Filter graph inputs and outputs"
          />
          <button
            class="panel-toggle"
            type="button"
            data-panel-toggle
            aria-expanded="true"
            aria-label="Collapse section"
          ></button>
        </div>
      </div>
      <div class="panel-body">
        <div class="metadata-table-wrap">
          <table class="metadata-table">
            <thead>
              <tr>
                <th>Direction</th>
                <th>Name</th>
                <th>Type</th>
              </tr>
            </thead>
            <tbody id="graph-io-body"></tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="panel hidden collapsible-panel" id="dependency-trace-panel" data-collapsed="true">
      <div class="panel-head">
        <div>
          <h2>Dependency Trace</h2>
          <p id="dependency-trace-subtitle">Full ONNX tensor flow from inputs to outputs.</p>
        </div>
        <div class="panel-actions">
          <div class="trace-mode-control" role="group" aria-label="Dependency trace direction">
            <button class="trace-mode-button" id="trace-forward" type="button" data-active="true">
              Input Graph
            </button>
            <button class="trace-mode-button" id="trace-backward" type="button" data-active="false">
              Output Graph
            </button>
          </div>
          <button
            class="panel-toggle"
            type="button"
            data-panel-toggle
            aria-expanded="false"
            aria-label="Expand section"
          ></button>
        </div>
      </div>
      <div class="panel-body">
        <div class="trace-stats" id="dependency-trace-stats"></div>
        <div class="trace-canvas-wrap" id="dependency-trace-canvas"></div>
        <div class="metadata-table-wrap">
          <table class="metadata-table trace-summary-table">
            <thead id="dependency-trace-head"></thead>
            <tbody id="dependency-trace-body"></tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="panel hidden collapsible-panel" id="detail-panel" data-collapsed="false">
      <div class="panel-head">
        <div>
          <h2 id="detail-title">Graph Nodes</h2>
          <p id="detail-subtitle">First 50 nodes from the ONNX graph.</p>
        </div>
        <div class="panel-actions">
          <input
            class="hidden"
            id="detail-filter"
            type="search"
            placeholder="Filter by key or value"
            aria-label="Filter graph nodes"
          />
          <button
            class="panel-toggle"
            type="button"
            data-panel-toggle
            aria-expanded="true"
            aria-label="Collapse section"
          ></button>
        </div>
      </div>
      <div class="panel-body">
        <div class="metadata-table-wrap">
          <table class="metadata-table detail-table">
            <thead id="detail-head"></thead>
            <tbody id="detail-body"></tbody>
          </table>
        </div>
      </div>
    </section>

        <p class="app-disclaimer">
          Work in progress. Results may contain mistakes.
        </p>
      </div>
    </div>
    ${isComparePage ? '' : `<div class="home-support" id="home-support">
        <section class="intro-copy" aria-label="About AI Model Inspector">
          <p class="intro-note">Sample inspections for <a href="/samples/nvidia-nemotron-3-5-bolt-e4b-4gb">NVIDIA Nemotron 3.5 Bolt E4B</a> and <a href="/samples/qwen3-8-27b">Qwen3.8-27B</a>.</p>
          <p class="intro-note">
            Format guides for <a href="/gguf-viewer">GGUF</a>,
            <a href="/onnx-viewer">ONNX</a>,
            <a href="/safetensors-viewer">SafeTensors</a>,
            <a href="/mlx-viewer">MLX</a>,
            <a href="/numpy-viewer">NumPy (NPY and NPZ)</a>,
            <a href="/openvino-viewer">OpenVINO IR</a>,
            <a href="/tflite-viewer">TFLite / LiteRT</a>, and
            <a href="/coreml-viewer">Core ML (.mlmodel)</a>.
          </p>
          <div class="feature-grid">
            <article class="feature-card">
              <h2>Inspect locally</h2>
              <p>Read available metadata, tensor descriptors, and graph declarations without uploading your files.</p>
            </article>
            <article class="feature-card">
              <h2>Plan inference</h2>
              <p>Estimate inference RAM for GGUF and ONNX. Explore file size and RAM for alternative GGUF quantizations.</p>
            </article>
            <article class="feature-card">
              <h2><a href="/compare">Compare models</a></h2>
              <p>Compare inspected fields across two models of the same format to find shared and changed entries.</p>
            </article>
          </div>
          <p class="intro-note">
            Download parsed reports as JSON. Calculate a SHA-256 fingerprint for a GGUF or ONNX file.
            Everything runs in a recent browser. Found an issue?
            <a href="https://github.com/mejustandrew/ai-model-inspector/issues" rel="noreferrer" target="_blank">
              Report it on GitHub.
            </a>
          </p>
          <p class="intro-note">No account or installation required.</p>
          <p class="intro-note">AI Model Inspector is an open-source browser tool. Part of the <a href="https://pragmaones.com/">Pragmaones suite</a>.</p>
        </section>
    </div>`}
  </main>
<footer class="site-footer">
    <nav aria-label="Footer navigation"><a href="/gguf-viewer">GGUF viewer</a><a href="/onnx-viewer">ONNX viewer</a><a href="/llm-memory-estimator">Memory Estimator</a><a href="/docs">Documentation</a><a href="/about">About</a><a href="/privacy">Privacy</a><a href="https://github.com/mejustandrew/ai-model-inspector">GitHub</a></nav>
  </footer>
`;

const graphBackground = document.querySelector('#graph-background');
const themeToggle = document.querySelector('#theme-toggle');
const motionToggle = document.querySelector('#motion-toggle');
const fileInput = document.querySelector('#file-input');
const compareFileInput = document.querySelector('#compare-file-input');
const chooseFolderButton = document.querySelector('#choose-folder');
const folderInput = document.querySelector('#folder-input');
const dropzone = document.querySelector('#dropzone');
const compareDropzone = document.querySelector('#compare-dropzone');
const dropzoneSelection = document.querySelector('#dropzone-selection');
const dropzoneFile = document.querySelector('#dropzone-file');
const compareDropzoneSelection = document.querySelector('#compare-dropzone-selection');
const compareDropzoneFile = document.querySelector('#compare-dropzone-file');
const dropzoneRemoveButton = document.querySelector('#dropzone-remove');
const compareDropzoneRemoveButton = document.querySelector('#compare-dropzone-remove');
const selectionChoices = [
  document.querySelector('#selection-choices'),
  document.querySelector('#compare-selection-choices'),
];
const dropzoneHash = document.querySelector('#dropzone-hash');
const dropzoneHashValue = document.querySelector('#dropzone-hash-value');
const hashCancelButton = document.querySelector('#hash-cancel');
const status = document.querySelector('#status');
const uploadPanel = document.querySelector('#upload-panel');
const resultsLayout = document.querySelector('#results-layout');
const resultsNavigation = document.querySelector('#results-navigation');
const resultsNavigationToggle = document.querySelector('#results-navigation-toggle');
const resultsNavigationSummary = document.querySelector('#results-navigation-summary');
const resultsNavigationLinks = document.querySelector('#results-navigation-links');
const summaryPanel = document.querySelector('#summary-panel');
const summaryGrid = document.querySelector('#summary-grid');
const reportInputs = document.querySelector('#report-inputs');
const reportInputPaths = document.querySelector('#report-input-paths');
const reportWarnings = document.querySelector('#report-warnings');
const reportWarningList = document.querySelector('#report-warning-list');
const resourcePanel = document.querySelector('#resource-panel');
const resourceContextInput = document.querySelector('#resource-context');
const resourceBatchInput = document.querySelector('#resource-batch');
const resourceSummaryGrid = document.querySelector('#resource-summary-grid');
const resourceNotes = document.querySelector('#resource-notes');
const quantizationRequirements = document.querySelector('#quantization-requirements');
const quantizationRequirementsSummary = document.querySelector(
  '#quantization-requirements-summary'
);
const quantizationRequirementsBody = document.querySelector(
  '#quantization-requirements-body'
);
const quantizationRequirementsNotes = document.querySelector(
  '#quantization-requirements-notes'
);
const comparePanel = document.querySelector('#compare-panel');
const compareSubtitle = document.querySelector('#compare-subtitle');
const compareSummaryGrid = document.querySelector('#compare-summary-grid');
const compareLeftTitle = document.querySelector('#compare-left-title');
const compareRightTitle = document.querySelector('#compare-right-title');
const compareBody = document.querySelector('#compare-body');
const compareFilter = document.querySelector('#compare-filter');
const comparePager = document.querySelector('#compare-pager');
const compareWarnings = document.querySelector('#compare-warnings');
const compareWarningList = document.querySelector('#compare-warning-list');
const metadataPanel = document.querySelector('#metadata-panel');
const metadataTitle = document.querySelector('#metadata-title');
const metadataSubtitle = document.querySelector('#metadata-subtitle');
const metadataBody = document.querySelector('#metadata-body');
const metadataFilter = document.querySelector('#metadata-filter');
const graphIoPanel = document.querySelector('#graph-io-panel');
const graphIoBody = document.querySelector('#graph-io-body');
const graphIoFilter = document.querySelector('#graph-io-filter');
const dependencyTracePanel = document.querySelector('#dependency-trace-panel');
const dependencyTraceSubtitle = document.querySelector('#dependency-trace-subtitle');
const dependencyTraceStats = document.querySelector('#dependency-trace-stats');
const dependencyTraceCanvas = document.querySelector('#dependency-trace-canvas');
const dependencyTraceHead = document.querySelector('#dependency-trace-head');
const dependencyTraceBody = document.querySelector('#dependency-trace-body');
const traceForwardButton = document.querySelector('#trace-forward');
const traceBackwardButton = document.querySelector('#trace-backward');
const detailPanel = document.querySelector('#detail-panel');
const detailTitle = document.querySelector('#detail-title');
const detailSubtitle = document.querySelector('#detail-subtitle');
const detailFilter = document.querySelector('#detail-filter');
const detailHead = document.querySelector('#detail-head');
const detailBody = document.querySelector('#detail-body');
const downloadJsonButton = document.querySelector('#download-json');
const collapsiblePanels = document.querySelectorAll('.collapsible-panel');
const structuredReports = document.querySelector('#structured-reports');
const reportTableTemplate = document.querySelector('#report-table-template');
const reportPagerTemplate = document.querySelector('#report-pager-template');

let latestResult = null;
const modelSlots = [null, null];
const selectionTokens = [0, 0];
const pendingSelections = new Set();
let hashWorker = null;
let resultsNavigationPanels = [];
let resultsNavigationFrame = 0;
const COLLAPSIBLE_VALUE_LENGTH = 2000;
const COLLAPSIBLE_ARRAY_LENGTH = 40;
const COLLAPSIBLE_COMPARE_VALUE_LENGTH = 120;
const COPY_RESET_DELAY_MS = 1500;
const GRAPH_CONNECTION_DISTANCE = 140;
const GRAPH_CONNECTION_DISTANCE_SQUARED = GRAPH_CONNECTION_DISTANCE ** 2;
const GRAPH_PARTICLE_AREA = 18000;
const GRAPH_MIN_PARTICLES = 36;
const GRAPH_MAX_PARTICLES = 110;
const GRAPH_MIN_PARTICLE_SPEED = 0.08;
const GRAPH_MAX_PARTICLE_SPEED = 0.24;
const GRAPH_FRAME_INTERVAL = 1000 / 45;
const THEME_STORAGE_KEY = 'ami-theme';
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const FORMAT_NAMES = {
  gguf: 'GGUF',
  onnx: 'ONNX',
  safetensors: 'SafeTensors',
  mlx: 'MLX',
  npy: 'NumPy NPY',
  npz: 'NumPy NPZ',
  openvino: 'OpenVINO IR',
  tflite: 'TensorFlow Lite',
  coreml: 'Core ML',
};
const INSPECTION_STATUSES = {
  complete: 'Complete',
  partial: 'Partial',
  unsupported: 'Unsupported',
};
let activeTraceMode = 'forward';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function applyTheme(theme, graphController) {
  document.documentElement.dataset.theme = theme;
  graphController?.syncPalette();
}

function updateThemeToggle(button, theme) {
  if (!button) {
    return;
  }

  const isLight = theme === 'light';
  button.setAttribute('aria-pressed', isLight ? 'true' : 'false');
  button.setAttribute('aria-label', isLight ? 'Switch to dark theme' : 'Switch to light theme');
  button.title = isLight ? 'Switch to dark theme' : 'Switch to light theme';
}

function setupThemeToggle(button) {
  const systemLightQuery = window.matchMedia('(prefers-color-scheme: light)');
  const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
  let activeTheme = savedTheme || (systemLightQuery.matches ? 'light' : 'dark');

  applyTheme(activeTheme, graphBackgroundController);
  updateThemeToggle(button, activeTheme);

  if (!savedTheme) {
    systemLightQuery.addEventListener('change', (event) => {
      activeTheme = event.matches ? 'light' : 'dark';
      applyTheme(activeTheme, graphBackgroundController);
      updateThemeToggle(button, activeTheme);
    });
  }

  if (!button) {
    return;
  }

  button.addEventListener('click', () => {
    activeTheme = activeTheme === 'light' ? 'dark' : 'light';
    window.localStorage.setItem(THEME_STORAGE_KEY, activeTheme);
    applyTheme(activeTheme, graphBackgroundController);
    updateThemeToggle(button, activeTheme);
  });
}

function setupDynamicGraphBackground(canvas) {
  if (!canvas) {
    return null;
  }

  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }

  const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const smallScreenQuery = window.matchMedia('(max-width: 720px)');
  const particles = [];
  let width = 0;
  let height = 0;
  let animationFrameId = 0;
  let lastFrameTime = 0;
  let isFrozen = true;
  let particleFillStyle = 'rgba(148, 193, 255, 0.8)';
  let lineColor = '111, 170, 255';

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function createParticle() {
    const speed = randomBetween(GRAPH_MIN_PARTICLE_SPEED, GRAPH_MAX_PARTICLE_SPEED);
    const direction = randomBetween(0, Math.PI * 2);

    return {
      x: Math.random() * width,
      y: Math.random() * height,
      vx: Math.cos(direction) * speed,
      vy: Math.sin(direction) * speed,
      radius: randomBetween(1.2, 2.8),
    };
  }

  function syncGraphPalette() {
    const isLightTheme = document.documentElement.dataset.theme === 'light';
    particleFillStyle = isLightTheme ? 'rgba(134, 143, 153, 0.62)' : 'rgba(148, 193, 255, 0.8)';
    lineColor = isLightTheme ? '148, 156, 166' : '111, 170, 255';
  }

  function resizeCanvas() {
    width = window.innerWidth;
    height = window.innerHeight;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const particleCount = clamp(
      Math.round((width * height) / GRAPH_PARTICLE_AREA),
      GRAPH_MIN_PARTICLES,
      GRAPH_MAX_PARTICLES
    );

    canvas.width = Math.floor(width * pixelRatio);
    canvas.height = Math.floor(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    while (particles.length < particleCount) {
      particles.push(createParticle());
    }

    if (particles.length > particleCount) {
      particles.length = particleCount;
    }
  }

  function updateParticles() {
    for (const particle of particles) {
      particle.x += particle.vx;
      particle.y += particle.vy;

      if (particle.x <= 0 || particle.x >= width) {
        particle.vx *= -1;
        particle.x = clamp(particle.x, 0, width);
      }

      if (particle.y <= 0 || particle.y >= height) {
        particle.vy *= -1;
        particle.y = clamp(particle.y, 0, height);
      }
    }
  }

  function drawGraph() {
    context.clearRect(0, 0, width, height);

    for (let index = 0; index < particles.length; index += 1) {
      const particle = particles[index];

      context.beginPath();
      context.fillStyle = particleFillStyle;
      context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      context.fill();

      for (let otherIndex = index + 1; otherIndex < particles.length; otherIndex += 1) {
        const other = particles[otherIndex];
        const dx = particle.x - other.x;
        const dy = particle.y - other.y;
        const distanceSquared = dx * dx + dy * dy;

        if (distanceSquared > GRAPH_CONNECTION_DISTANCE_SQUARED) {
          continue;
        }

        const distance = Math.sqrt(distanceSquared);
        const opacity = 1 - distance / GRAPH_CONNECTION_DISTANCE;
        context.beginPath();
        context.strokeStyle = `rgba(${lineColor}, ${opacity * 0.45})`;
        context.lineWidth = opacity * 1.3;
        context.moveTo(particle.x, particle.y);
        context.lineTo(other.x, other.y);
        context.stroke();
      }
    }
  }

  function renderFrame() {
    if (smallScreenQuery.matches) {
      context.clearRect(0, 0, width, height);
      return;
    }

    drawGraph();
  }

  function animate(timestamp = 0) {
    if (document.hidden || mediaQuery.matches || smallScreenQuery.matches || isFrozen) {
      renderFrame();
      animationFrameId = 0;
      lastFrameTime = 0;
      return;
    }

    if (lastFrameTime && timestamp - lastFrameTime < GRAPH_FRAME_INTERVAL) {
      animationFrameId = window.requestAnimationFrame(animate);
      return;
    }

    lastFrameTime = timestamp;
    updateParticles();
    drawGraph();
    animationFrameId = window.requestAnimationFrame(animate);
  }

  function startAnimation() {
    if (animationFrameId || isFrozen) {
      return;
    }

    animationFrameId = window.requestAnimationFrame(animate);
  }

  function handleVisibilityChange() {
    if (document.hidden || mediaQuery.matches || smallScreenQuery.matches || isFrozen) {
      if (animationFrameId) {
        window.cancelAnimationFrame(animationFrameId);
        animationFrameId = 0;
      }
      lastFrameTime = 0;
      renderFrame();
      return;
    }

    startAnimation();
  }

  resizeCanvas();
  syncGraphPalette();
  renderFrame();
  startAnimation();

  window.addEventListener('resize', resizeCanvas);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  mediaQuery.addEventListener('change', handleVisibilityChange);
  smallScreenQuery.addEventListener('change', handleVisibilityChange);

  return {
    isFrozen() {
      return isFrozen;
    },
    toggleFrozen() {
      isFrozen = !isFrozen;
      handleVisibilityChange();
      return isFrozen;
    },
    syncPalette() {
      syncGraphPalette();
      renderFrame();
    },
  };
}

function setPanelCollapsed(panel, collapsed) {
  panel.dataset.collapsed = collapsed ? 'true' : 'false';
  const toggleButton = panel.querySelector('[data-panel-toggle]');
  if (toggleButton) {
    toggleButton.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggleButton.setAttribute('aria-label', collapsed ? 'Expand section' : 'Collapse section');
  }
}

function setResultsNavigationOpen(open) {
  resultsNavigation.dataset.open = open ? 'true' : 'false';
  resultsNavigationToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  resultsNavigationToggle.setAttribute(
    'aria-label',
    open ? 'Close page navigation' : 'Open page navigation'
  );
}

function setCurrentResultsNavigationLink(panelId) {
  resultsNavigationLinks.querySelectorAll('a').forEach((link) => {
    if (link.dataset.panelId === panelId) {
      link.setAttribute('aria-current', 'location');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

function syncResultsNavigationCurrent() {
  resultsNavigationFrame = 0;
  if (resultsNavigation.classList.contains('hidden') || resultsNavigationPanels.length === 0) {
    return;
  }

  let currentPanel = resultsNavigationPanels[0];
  for (const panel of resultsNavigationPanels) {
    if (panel.getBoundingClientRect().top <= 160) {
      currentPanel = panel;
    } else {
      break;
    }
  }

  setCurrentResultsNavigationLink(currentPanel.id);
}

function requestResultsNavigationSync() {
  if (!resultsNavigationFrame) {
    resultsNavigationFrame = window.requestAnimationFrame(syncResultsNavigationCurrent);
  }
}

function setReportFocus(active) {
  if (isComparePage) return;
  const description = document.querySelector('#hero-description');
  if (active) {
    document.querySelector('#home-support').prepend(description);
  } else {
    document.querySelector('.hero').append(description);
  }
}

function renderResultsNavigation(summaryText) {
  setReportFocus(true);
  const navigationItems = [
    { panel: uploadPanel, label: 'Files' },
    { panel: summaryPanel, label: 'Overview' },
    {
      panel: resourcePanel,
      label: latestResult?.kind === 'gguf' ? 'RAM & quantizations' : 'RAM estimate',
    },
    { panel: comparePanel, label: 'Comparison' },
    { panel: metadataPanel, label: metadataTitle.textContent },
    ...Array.from(structuredReports.children, (panel) => ({ panel, label: panel.querySelector('h2').textContent })),
    { panel: graphIoPanel, label: 'Inputs & outputs' },
    { panel: dependencyTracePanel, label: 'Dependency trace' },
    { panel: detailPanel, label: detailTitle.textContent },
  ].filter(({ panel }) => panel && !panel.classList.contains('hidden'));

  resultsNavigationSummary.textContent = summaryText;
  resultsNavigationLinks.innerHTML = '';
  resultsNavigationPanels = navigationItems.map(({ panel }) => panel);

  navigationItems.forEach(({ panel, label }) => {
    const link = document.createElement('a');
    link.href = `#${panel.id}`;
    link.dataset.panelId = panel.id;
    link.textContent = label;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      setResultsNavigationOpen(false);
      setCurrentResultsNavigationLink(panel.id);

      if (panel.classList.contains('collapsible-panel')) {
        setPanelCollapsed(panel, false);
      }

      panel.tabIndex = -1;
      panel.focus({ preventScroll: true });
      panel.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'auto'
          : 'smooth',
        block: 'start',
      });
    });
    resultsNavigationLinks.append(link);
  });

  resultsNavigation.classList.remove('hidden');
  resultsLayout.classList.add('has-navigation');
  setResultsNavigationOpen(false);
  requestResultsNavigationSync();
}

function expandAllPanels() {
  collapsiblePanels.forEach((panel) => {
    setPanelCollapsed(panel, false);
  });
}

function toUserFacingError(error, path) {
  const input = path ? `"${path}"` : 'one of the selected files';
  if (error && typeof error === 'object' && 'name' in error) {
    if (error.name === 'NotReadableError') {
      return new Error(
        `The browser could not read ${input}. If it is being updated by another app, copy it to a regular local folder and try again.`
      );
    }

    if (error.name === 'AbortError') {
      return new Error(`Reading ${input} was interrupted. Please try again.`);
    }
  }

  return error instanceof Error ? error : new Error('Failed to parse file.');
}

function formatValue(value) {
  if (Array.isArray(value)) {
    return JSON.stringify(value);
  }

  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value);
  }

  return String(value);
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textArea = document.createElement('textarea');
  textArea.value = text;
  textArea.setAttribute('readonly', '');
  textArea.style.position = 'fixed';
  textArea.style.opacity = '0';
  textArea.style.pointerEvents = 'none';
  document.body.append(textArea);
  textArea.select();

  const succeeded = document.execCommand('copy');
  textArea.remove();

  if (!succeeded) {
    throw new Error('Copy to clipboard is not available in this browser.');
  }
}

function createCopyButton(valueText) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'copy-value-button';
  button.textContent = 'Copy';
  button.setAttribute('aria-label', 'Copy value to clipboard');

  let resetTimerId = null;

  button.addEventListener('click', async () => {
    try {
      await copyText(valueText);
      button.textContent = 'Copied';
      button.dataset.state = 'success';
    } catch (error) {
      button.textContent = 'Failed';
      button.dataset.state = 'error';
    }

    window.clearTimeout(resetTimerId);
    resetTimerId = window.setTimeout(() => {
      button.textContent = 'Copy';
      delete button.dataset.state;
    }, COPY_RESET_DELAY_MS);
  });

  return button;
}

function createSummaryCard(label, value) {
  const card = document.createElement('article');
  card.className = 'summary-card';

  const labelNode = document.createElement('p');
  labelNode.className = 'summary-label';
  labelNode.textContent = label;

  const valueNode = document.createElement('p');
  valueNode.className = 'summary-value';
  valueNode.textContent = value;

  card.append(labelNode, valueNode);
  return card;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return 'Unknown';
  }

  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const precision = value >= 100 || unitIndex === 0 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(precision)} ${units[unitIndex]}`;
}

function formatByteRange(minimumBytes, maximumBytes) {
  if (Math.abs(maximumBytes - minimumBytes) < 1024) {
    return formatBytes(minimumBytes);
  }

  return `${formatBytes(minimumBytes)} - ${formatBytes(maximumBytes)}`;
}

function formatParameterCount(value) {
  const units = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
  ];
  const unit = units.find(([threshold]) => value >= threshold);

  if (!unit) {
    return value.toLocaleString();
  }

  const [threshold, suffix] = unit;
  const scaled = value / threshold;
  const precision = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  return `${scaled.toFixed(precision)}${suffix}`;
}

function createSvgElement(tagName, attributes = {}) {
  const element = document.createElementNS(SVG_NAMESPACE, tagName);

  Object.entries(attributes).forEach(([key, value]) => {
    element.setAttribute(key, String(value));
  });

  return element;
}

function setTraceMode(mode) {
  activeTraceMode = mode;
  traceForwardButton.dataset.active = mode === 'forward' ? 'true' : 'false';
  traceBackwardButton.dataset.active = mode === 'backward' ? 'true' : 'false';

  if (latestResult?.kind === 'onnx') {
    renderDependencyTrace(latestResult.graph.dependencyTrace);
  }
}

function isLegacyFormat(format) {
  return format === 'gguf' || format === 'onnx';
}

function renderSlotSelections() {
  const displays = [
    [dropzoneFile, dropzoneSelection, dropzoneRemoveButton],
    [compareDropzoneFile, compareDropzoneSelection, compareDropzoneRemoveButton],
  ];
  modelSlots.forEach((slot, index) => {
    const [fileLabel, selection, remove] = displays[index];
    if (!fileLabel) return;
    const count = slot?.group.entries.length;
    fileLabel.textContent = slot ? slot.group.primary.path + (count > 1 ? ` (${count} files)` : '') : '';
    selection.classList.toggle('hidden', !slot);
    remove.classList.toggle('hidden', !slot);
  });
}

function renderHashState(phase, text = '') {
  const canCalculate = phase === 'ready' || phase === 'error';
  dropzoneHash.classList.toggle('hidden', !phase);
  hashCancelButton.classList.toggle('hidden', phase !== 'hashing');
  dropzoneHashValue.textContent = phase === 'ready' ? 'Click to calculate' : text;
  dropzoneHashValue.classList.toggle('hash-action-text', canCalculate);
  if (canCalculate) {
    dropzoneHashValue.setAttribute('role', 'button');
    dropzoneHashValue.tabIndex = 0;
  } else {
    dropzoneHashValue.removeAttribute('role');
    dropzoneHashValue.removeAttribute('tabindex');
  }
}

function terminateHashWorker() {
  if (!hashWorker) {
    return;
  }

  hashWorker.terminate();
  hashWorker = null;
}

function formatHashProgress(processedBytes, totalBytes) {
  if (!totalBytes) {
    return '0%';
  }

  const percent = Math.max(0, Math.min(100, (processedBytes / totalBytes) * 100));
  return `${percent.toFixed(percent >= 10 || percent === 0 ? 0 : 1)}%`;
}

function startHashing(file, result) {
  terminateHashWorker();
  hashWorker = new Worker(new URL('./hashWorker.js', import.meta.url), { type: 'module' });
  const worker = hashWorker;

  hashWorker.onmessage = (event) => {
    if (hashWorker !== worker) {
      return;
    }

    const message = event.data ?? {};

    if (message.type === 'progress') {
      renderHashState('hashing', `calculating... ${formatHashProgress(message.processedBytes, message.totalBytes)}`);
      return;
    }

    if (message.type === 'complete') {
      result.fileHash = {
        algorithm: message.algorithm,
        value: message.value,
      };
      renderHashState('complete', message.value);
      terminateHashWorker();
      return;
    }

    if (message.type === 'error') {
      renderHashState('error', `Unavailable: ${message.message}`);
      terminateHashWorker();
    }
  };

  hashWorker.onerror = () => {
    if (hashWorker !== worker) {
      return;
    }

    renderHashState('error', 'Unavailable: the browser could not start the hashing worker.');
    terminateHashWorker();
  };

  renderHashState('hashing', 'calculating... 0%');
  hashWorker.postMessage({ type: 'hash', file });
}

function renderSummary(result, { file, path }) {
  summaryGrid.innerHTML = '';

  const cards =
    result.kind === 'gguf'
      ? [
          ['Format', 'GGUF'],
          [result.projector ? 'Language model' : 'File', path],
          ['Version', String(result.header.version)],
          ['Metadata entries', String(result.header.metadataCount)],
          ['Tensor count', String(result.header.tensorCount)],
          ['Parsed bytes', result.header.bytesRead.toLocaleString()],
          ['File size', file.size.toLocaleString()],
        ]
      : [
          ['Format', 'ONNX'],
          ['File', path],
          ['IR version', result.header.irVersion],
          ['Opsets', String(result.header.opsetCount)],
          ['Metadata entries', String(result.header.metadataCount)],
          ['Inputs', String(result.header.inputCount)],
          ['Outputs', String(result.header.outputCount)],
          ['Nodes', String(result.header.nodeCount)],
          ['Initializers', String(result.header.initializerCount)],
          ['File size', file.size.toLocaleString()],
        ];

  cards.push(['Inspection', INSPECTION_STATUSES[result.status]]);
  cards.forEach(([label, value]) => {
    summaryGrid.append(createSummaryCard(label, value));
  });

  summaryPanel.classList.remove('hidden');
}

function formatTokenCount(value) {
  if (value >= 1024 && value % 1024 === 0) {
    return `${value / 1024}K`;
  }

  return value.toLocaleString();
}

function renderResourceEstimate(result, resetSettings = false) {
  let contextSource;

  if (resetSettings) {
    const defaults = getDefaultInferenceSettings(result);
    resourceContextInput.innerHTML = '';

    getInferenceContextOptions(result).forEach(({ value, isModelMaximum }) => {
      const option = document.createElement('option');
      option.value = String(value);
      option.textContent = `${formatTokenCount(value)} tokens${
        isModelMaximum ? ' (model maximum)' : ''
      }`;
      resourceContextInput.append(option);
    });

    resourceContextInput.value = String(defaults.contextLength);
    resourceBatchInput.value = String(defaults.parallelSequences);
    contextSource = defaults.contextSource;
  }

  const estimate = estimateInferenceResources(result, {
    contextLength: Number(resourceContextInput.value),
    parallelSequences: Number(resourceBatchInput.value),
    contextSource,
  });

  resourceSummaryGrid.innerHTML = '';
  [
    ['Model weights', formatBytes(estimate.weightsBytes)],
    ['KV cache', formatBytes(estimate.kvCacheBytes)],
    ['Weights + cache', formatBytes(estimate.coreBytes)],
    ['Estimated total', formatBytes(estimate.estimatedTotalBytes)],
    ['Runtime allowance', formatBytes(estimate.runtimeOverheadBytes)],
    ['Confidence', estimate.confidence],
  ].forEach(([label, value]) => {
    resourceSummaryGrid.append(createSummaryCard(label, value));
  });

  resourceNotes.innerHTML = '';
  const assumption = document.createElement('p');
  assumption.className = 'resource-assumption';
  assumption.textContent =
    `${estimate.contextSource}: ${estimate.contextLength.toLocaleString()} tokens, ` +
    `${estimate.parallelSequences.toLocaleString()} parallel sequence${
      estimate.parallelSequences === 1 ? '' : 's'
    }.`;
  resourceNotes.append(assumption);

  if (result.projector) {
    const scope = document.createElement('p');
    scope.textContent = 'This estimate covers the language model. The vision/audio projector and its runtime memory are excluded.';
    resourceNotes.append(scope);
  }

  const noteList = document.createElement('ul');
  estimate.notes.forEach((note) => {
    const item = document.createElement('li');
    item.textContent = note;
    noteList.append(item);
  });
  resourceNotes.append(noteList);
  renderQuantizationRequirements(result, estimate);
  resourcePanel.classList.remove('hidden');
}

function renderQuantizationRequirements(result, estimate) {
  quantizationRequirementsBody.innerHTML = '';
  quantizationRequirementsNotes.innerHTML = '';

  const requirements = getGgufQuantizationRequirements(result, {
    contextLength: estimate.contextLength,
    parallelSequences: estimate.parallelSequences,
    contextSource: estimate.contextSource,
  });

  if (!requirements) {
    quantizationRequirements.classList.add('hidden');
    return;
  }

  quantizationRequirementsSummary.textContent =
    `${formatParameterCount(requirements.parameterCount)} parameters. ` +
    `The uploaded file uses approximately ${requirements.currentBitsPerWeight.toFixed(2)} ` +
    `effective bits per weight and needs about ${formatBytes(requirements.currentTotalBytes)} ` +
    `at the selected workload.`;

  requirements.rows.forEach((requirement) => {
    const row = document.createElement('tr');
    if (requirement.isClosestToUploaded) {
      row.dataset.closestToUploaded = 'true';
    }

    const quantizationCell = document.createElement('td');
    const quantizationName = document.createElement('strong');
    quantizationName.textContent = requirement.name;
    quantizationCell.append(quantizationName);

    if (requirement.isClosestToUploaded) {
      const marker = document.createElement('span');
      marker.className = 'quantization-current-marker';
      marker.textContent = 'Closest to uploaded size';
      quantizationCell.append(marker);
    }

    const guidanceCell = document.createElement('td');
    guidanceCell.textContent = requirement.guidance;

    const fileSizeCell = document.createElement('td');
    fileSizeCell.className = 'mono';
    fileSizeCell.textContent = formatByteRange(
      requirement.minimumFileBytes,
      requirement.maximumFileBytes
    );

    const memoryCell = document.createElement('td');
    memoryCell.className = 'mono';
    memoryCell.textContent = formatByteRange(
      requirement.minimumTotalBytes,
      requirement.maximumTotalBytes
    );

    row.append(quantizationCell, guidanceCell, fileSizeCell, memoryCell);
    quantizationRequirementsBody.append(row);
  });

  const noteList = document.createElement('ul');
  requirements.notes.forEach((note) => {
    const item = document.createElement('li');
    item.textContent = note;
    noteList.append(item);
  });
  quantizationRequirementsNotes.append(noteList);
  quantizationRequirements.classList.remove('hidden');
}

function renderMetadata(entries) {
  const filter = metadataFilter.value.trim().toLowerCase();
  metadataBody.innerHTML = '';

  const visibleEntries = entries.filter((entry) => {
    return !filter || entry.key.toLowerCase().includes(filter)
      || formatValue(entry.value).toLowerCase().includes(filter);
  });

  for (const entry of visibleEntries) {
    const row = document.createElement('tr');

    const keyCell = document.createElement('td');
    keyCell.className = 'mono';
    keyCell.textContent = entry.key;

    const typeCell = document.createElement('td');
    typeCell.textContent = entry.arrayElementTypeName
      ? `${entry.valueTypeName}<${entry.arrayElementTypeName}>`
      : entry.valueTypeName ?? (Array.isArray(entry.value) ? 'array' : typeof entry.value);

    const valueCell = document.createElement('td');
    valueCell.className = 'value-cell';
    const valueText = formatValue(entry.value);
    const shouldCollapse =
      valueText.length >= COLLAPSIBLE_VALUE_LENGTH ||
      (Array.isArray(entry.value) && entry.value.length >= COLLAPSIBLE_ARRAY_LENGTH);
    const valueContent = document.createElement('div');
    valueContent.className = 'value-content';
    const copyButton = createCopyButton(valueText);

    if (shouldCollapse) {
      const details = document.createElement('details');
      details.className = 'value-details';

      const summary = document.createElement('summary');
      summary.className = 'value-summary';
      summary.textContent = `Show value (${valueText.length.toLocaleString()} chars)`;

      const pre = document.createElement('pre');
      details.addEventListener('toggle', () => {
        if (details.open && !pre.hasChildNodes()) pre.textContent = valueText;
      });

      details.append(summary, pre);
      valueContent.append(details);
    } else {
      const pre = document.createElement('pre');
      pre.textContent = valueText;
      valueContent.append(pre);
    }

    valueCell.append(valueContent, copyButton);
    row.append(keyCell, typeCell, valueCell);
    metadataBody.append(row);
  }

  if (!visibleEntries.length) {
    const row = metadataBody.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 3;
    cell.textContent = entries.length ? 'No matching metadata.' : 'No metadata available.';
  }

  metadataPanel.classList.remove('hidden');
}

function renderGraphIo(items) {
  const filter = graphIoFilter.value.trim().toLowerCase();
  graphIoBody.innerHTML = '';

  const visibleItems = items.filter((item) => {
    if (!filter) {
      return true;
    }

    return [item.direction, item.name, item.typeDescription || 'unknown'].some((value) =>
      value.toLowerCase().includes(filter)
    );
  });

  for (const item of visibleItems) {
    const row = document.createElement('tr');

    const directionCell = document.createElement('td');
    directionCell.textContent = item.direction;

    const nameCell = document.createElement('td');
    nameCell.className = 'mono';
    nameCell.textContent = item.name;

    const typeCell = document.createElement('td');
    const pre = document.createElement('pre');
    pre.textContent = item.typeDescription || 'unknown';
    typeCell.append(pre);

    row.append(directionCell, nameCell, typeCell);
    graphIoBody.append(row);
  }

  if (!visibleItems.length) {
    appendEmptyRow(graphIoBody, 3, items.length ? 'No matching entries.' : 'No graph inputs or outputs were declared.');
  }
  graphIoPanel.classList.remove('hidden');
}

function getTraceNodeLabel(node) {
  return node.domain ? `${node.domain}::${node.opType}` : node.opType;
}

function getTensorKindClass(kind) {
  return String(kind || 'Intermediate').toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function appendTraceText(parent, text, x, y, className) {
  const textNode = createSvgElement('text', { x, y, class: className });
  textNode.textContent = text;
  parent.append(textNode);
  return textNode;
}

function renderDependencyTraceGraph(traceData, mode) {
  dependencyTraceCanvas.innerHTML = '';

  if (!traceData) {
    return;
  }

  const trace = mode === 'forward' ? traceData.forward : traceData.backward;
  const nodeById = new Map(traceData.nodes.map((node) => [node.id, node]));
  const tensorByName = new Map(traceData.tensors.map((tensor) => [tensor.name, tensor]));
  const graphItems = [];

  for (const tensorName of trace.tensorNames) {
    graphItems.push({
      id: `tensor:${tensorName}`,
      kind: 'tensor',
      name: tensorName,
      depth: trace.tensorDepths[tensorName] ?? 0,
      tensor: tensorByName.get(tensorName),
    });
  }

  for (const nodeId of trace.nodeIds) {
    graphItems.push({
      id: `node:${nodeId}`,
      kind: 'node',
      nodeId,
      depth: trace.nodeDepths[String(nodeId)] ?? 0,
      node: nodeById.get(nodeId),
    });
  }

  if (graphItems.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'trace-empty';
    empty.textContent = 'No dependency trace was found in this ONNX graph.';
    dependencyTraceCanvas.append(empty);
    return;
  }

  const layers = new Map();
  for (const item of graphItems) {
    if (!layers.has(item.depth)) {
      layers.set(item.depth, []);
    }
    layers.get(item.depth).push(item);
  }

  const sortedDepths = Array.from(layers.keys()).sort((left, right) => left - right);
  const positions = new Map();
  const columnWidth = 260;
  const rowHeight = 86;
  const nodeWidth = 190;
  const nodeHeight = 54;
  let maxLayerSize = 1;

  for (const depth of sortedDepths) {
    const layer = layers.get(depth).sort((left, right) => {
      const leftLabel = left.kind === 'node' ? left.node?.label || '' : left.name;
      const rightLabel = right.kind === 'node' ? right.node?.label || '' : right.name;
      return leftLabel.localeCompare(rightLabel);
    });
    maxLayerSize = Math.max(maxLayerSize, layer.length);

    layer.forEach((item, index) => {
      positions.set(item.id, {
        x: 40 + sortedDepths.indexOf(depth) * columnWidth,
        y: 36 + index * rowHeight,
      });
    });
  }

  const width = Math.max(720, 80 + sortedDepths.length * columnWidth);
  const height = Math.max(280, 76 + maxLayerSize * rowHeight);
  const svg = createSvgElement('svg', {
    class: 'trace-svg',
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: 'img',
    'aria-label': mode === 'forward' ? 'Input dependency graph' : 'Output dependency graph',
  });

  const defs = createSvgElement('defs');
  const marker = createSvgElement('marker', {
    id: `trace-arrow-${mode}`,
    markerWidth: 10,
    markerHeight: 10,
    refX: 8,
    refY: 3,
    orient: 'auto',
    markerUnits: 'strokeWidth',
  });
  marker.append(createSvgElement('path', { d: 'M0,0 L0,6 L9,3 z', class: 'trace-arrow' }));
  defs.append(marker);
  svg.append(defs);

  const edgeLayer = createSvgElement('g', { class: 'trace-edges' });
  const itemLayer = createSvgElement('g', { class: 'trace-items' });
  svg.append(edgeLayer, itemLayer);

  for (const edge of trace.edges) {
    const fromId = `${edge.fromType}:${edge.from}`;
    const toId = `${edge.toType}:${edge.to}`;
    const from = positions.get(fromId);
    const to = positions.get(toId);

    if (!from || !to) {
      continue;
    }

    const fromX = from.x + nodeWidth;
    const fromY = from.y + nodeHeight / 2;
    const toX = to.x;
    const toY = to.y + nodeHeight / 2;
    const midX = fromX + Math.max(36, (toX - fromX) / 2);
    const path = createSvgElement('path', {
      d: `M${fromX},${fromY} C${midX},${fromY} ${midX},${toY} ${toX},${toY}`,
      class: 'trace-edge',
      'marker-end': `url(#trace-arrow-${mode})`,
    });
    edgeLayer.append(path);
  }

  for (const item of graphItems) {
    const position = positions.get(item.id);
    if (!position) {
      continue;
    }

    const group = createSvgElement('g', {
      class:
        item.kind === 'node'
          ? 'trace-item trace-item-node'
          : `trace-item trace-item-tensor trace-item-${getTensorKindClass(item.tensor?.kind)}`,
      transform: `translate(${position.x}, ${position.y})`,
    });
    group.append(createSvgElement('rect', { width: nodeWidth, height: nodeHeight, rx: 8 }));

    if (item.kind === 'node') {
      appendTraceText(group, getTraceNodeLabel(item.node || {}), 12, 22, 'trace-item-title');
      appendTraceText(group, item.node?.label || `Node #${item.nodeId + 1}`, 12, 40, 'trace-item-subtitle');
    } else {
      appendTraceText(group, item.tensor?.kind || 'Tensor', 12, 20, 'trace-item-title');
      appendTraceText(group, item.name, 12, 39, 'trace-item-subtitle');
    }

    itemLayer.append(group);
  }

  dependencyTraceCanvas.append(svg);
}

function appendCollapsibleListCell(row, values, itemLabel, maxTextLength = 500) {
  const cell = document.createElement('td');
  const items = values.filter(Boolean);

  if (items.length === 0) {
    const pre = document.createElement('pre');
    pre.textContent = '(none)';
    cell.append(pre);
    row.append(cell);
    return;
  }

  const valueText = items.join('\n');
  if (items.length > 8 || valueText.length > maxTextLength) {
    const details = document.createElement('details');
    details.className = 'value-details trace-value-details';

    const summary = document.createElement('summary');
    summary.className = 'value-summary';
    summary.textContent = `Show ${items.length.toLocaleString()} ${itemLabel}`;

    const pre = document.createElement('pre');
    pre.textContent = valueText;

    details.append(summary, pre);
    cell.append(details);
    row.append(cell);
    return;
  }

  const pre = document.createElement('pre');
  pre.textContent = valueText;
  cell.append(pre);
  row.append(cell);
}

function renderDependencyTraceTable(traceData, mode) {
  dependencyTraceHead.innerHTML = '';
  dependencyTraceBody.innerHTML = '';

  const headRow = document.createElement('tr');
  const headers =
    mode === 'forward'
      ? ['Output', 'Upstream inputs', 'Initializers', 'Nodes', 'Ops']
      : ['Input', 'Downstream outputs', 'Initializers', 'Nodes', 'Ops'];

  for (const label of headers) {
    const th = document.createElement('th');
    th.textContent = label;
    headRow.append(th);
  }
  dependencyTraceHead.append(headRow);

  const summaries = mode === 'forward' ? traceData.outputSummaries : traceData.inputSummaries;

  for (const summary of summaries) {
    const row = document.createElement('tr');
    const nameCell = document.createElement('td');
    nameCell.className = 'mono';
    nameCell.textContent = summary.name;

    const nodesCell = document.createElement('td');
    nodesCell.textContent = `${summary.nodeCount.toLocaleString()} nodes, depth ${summary.maxDepth}`;

    row.append(nameCell);
    appendCollapsibleListCell(row, summary.connectedStarts, 'connections');
    appendCollapsibleListCell(row, summary.initializerNames, 'initializers');
    row.append(nodesCell);
    appendCollapsibleListCell(row, summary.opTypes, 'operations');
    dependencyTraceBody.append(row);
  }
}

function renderDependencyTraceStats(traceData, mode) {
  const trace = mode === 'forward' ? traceData.forward : traceData.backward;
  const stats =
    mode === 'forward'
      ? [
          ['Mode', 'Input graph'],
          ['Starts', traceData.graphInputNames.length.toLocaleString()],
          ['Reached outputs', traceData.outputSummaries.filter((item) => item.isReachableInFullTrace).length.toLocaleString()],
          ['Nodes', trace.nodeIds.length.toLocaleString()],
          ['Tensors', trace.tensorNames.length.toLocaleString()],
          ['Edges', trace.edges.length.toLocaleString()],
        ]
      : [
          ['Mode', 'Output graph'],
          ['Starts', traceData.graphOutputNames.length.toLocaleString()],
          ['Reached inputs', traceData.inputSummaries.filter((item) => item.isReachableInFullTrace).length.toLocaleString()],
          ['Nodes', trace.nodeIds.length.toLocaleString()],
          ['Tensors', trace.tensorNames.length.toLocaleString()],
          ['Edges', trace.edges.length.toLocaleString()],
        ];

  dependencyTraceStats.innerHTML = '';
  for (const [label, value] of stats) {
    const item = document.createElement('div');
    item.className = 'trace-stat';
    const labelNode = document.createElement('span');
    labelNode.className = 'trace-stat-label';
    labelNode.textContent = label;
    const valueNode = document.createElement('strong');
    valueNode.textContent = value;
    item.append(labelNode, valueNode);
    dependencyTraceStats.append(item);
  }
}

function renderDependencyTrace(traceData) {
  if (!traceData) {
    dependencyTracePanel.classList.add('hidden');
    return;
  }

  dependencyTraceSubtitle.textContent =
    activeTraceMode === 'forward'
      ? 'Forward dependency trace from declared graph inputs toward model outputs.'
      : 'Backward dependency trace from declared graph outputs toward model inputs.';
  renderDependencyTraceStats(traceData, activeTraceMode);
  renderDependencyTraceGraph(traceData, activeTraceMode);
  renderDependencyTraceTable(traceData, activeTraceMode);
  dependencyTracePanel.classList.remove('hidden');
}

function setDetailTableHeaders(labels) {
  detailHead.innerHTML = '';
  const row = document.createElement('tr');

  labels.forEach((label) => {
    const th = document.createElement('th');
    th.textContent = label;
    row.append(th);
  });

  detailHead.append(row);
}

function appendEmptyRow(body, columnCount, message) {
  const cell = body.insertRow().insertCell();
  cell.colSpan = columnCount;
  cell.textContent = message;
}

function connectReportPager(container, renderRows) {
  const pager = reportPagerTemplate.content.firstElementChild.cloneNode(true);
  const previous = pager.querySelector('[data-previous]');
  const next = pager.querySelector('[data-next]');
  const count = pager.querySelector('[role="status"]');
  const pageSize = 50;
  let rows = [];
  let page = 0;

  function render() {
    const start = page * pageSize;
    const end = Math.min(start + pageSize, rows.length);
    pager.classList.toggle('hidden', rows.length <= pageSize);
    previous.setAttribute('aria-disabled', String(page === 0));
    next.setAttribute('aria-disabled', String(end === rows.length));
    count.textContent = end ? `Rows ${start + 1}–${end} of ${rows.length.toLocaleString()}` : '';
    renderRows(rows.slice(start, end));
  }

  for (const [button, direction] of [[previous, -1], [next, 1]]) {
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') === 'true') return;
      page += direction;
      render();
    });
  }

  container.replaceChildren(pager);
  return (matches) => {
    rows = matches;
    page = 0;
    render();
  };
}

function renderStructuredReports(tables) {
  for (const { id, title, description, columns, rows, empty } of tables) {
    const panel = reportTableTemplate.content.firstElementChild.cloneNode(true);
    panel.id = `${id}-panel`;
    const heading = panel.querySelector('h2');
    heading.id = `${id}-heading`;
    heading.textContent = title;
    panel.setAttribute('aria-labelledby', heading.id);
    panel.querySelector('.panel-head p').textContent = description;
    const filter = panel.querySelector('input');
    filter.id = `${id}-filter`;
    filter.placeholder = 'Filter entries';
    filter.setAttribute('aria-label', `Filter ${title.toLowerCase()}`);
    const toggle = panel.querySelector('[data-panel-toggle]');
    toggle.addEventListener('click', () => setPanelCollapsed(panel, panel.dataset.collapsed !== 'true'));
    const scrollArea = panel.querySelector('.report-table-scroll');
    scrollArea.setAttribute('aria-label', `${title} table`);
    const header = panel.querySelector('thead tr');
    for (const label of columns) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = label;
      header.append(cell);
    }
    const body = panel.querySelector('tbody');
    body.id = `${id}-body`;
    const update = connectReportPager(panel.querySelector('.report-paging'), (pageRows) => {
      body.replaceChildren();
      for (const values of pageRows) {
        const row = body.insertRow();
        for (const value of values) row.insertCell().textContent = value;
      }
      if (!pageRows.length) appendEmptyRow(body, columns.length, rows.length ? 'No matching entries.' : empty);
    });
    filter.addEventListener('input', () => {
      const query = filter.value.trim().toLowerCase();
      update(query ? rows.filter((row) => row.some((value) => String(value).toLowerCase().includes(query))) : rows);
    });
    filter.disabled = rows.length === 0;
    update(rows);
    structuredReports.append(panel);
  }
}

function renderOnnxNodes(nodes) {
  const filter = detailFilter.value.trim().toLowerCase();
  detailBody.innerHTML = '';
  detailTitle.textContent = 'Graph Nodes';
  detailSubtitle.textContent = 'First 50 nodes from the ONNX graph.';
  detailFilter.classList.remove('hidden');
  detailFilter.setAttribute('aria-label', 'Filter graph nodes');
  setDetailTableHeaders(['Name', 'Op Type', 'Inputs', 'Outputs']);

  const visibleNodes = nodes.filter((node) => {
    if (!filter) {
      return true;
    }

    const opType = node.domain ? `${node.domain}::${node.opType}` : node.opType;
    return [
      node.name || '(unnamed)',
      opType,
      node.inputs.join('\n'),
      node.outputs.join('\n'),
    ].some((value) => value.toLowerCase().includes(filter));
  });
  const preview = visibleNodes.slice(0, 50);

  for (const node of preview) {
    const row = document.createElement('tr');

    const nameCell = document.createElement('td');
    nameCell.className = 'mono';
    nameCell.textContent = node.name || '(unnamed)';

    const opTypeCell = document.createElement('td');
    opTypeCell.textContent = node.domain ? `${node.domain}::${node.opType}` : node.opType;

    row.append(nameCell, opTypeCell);
    appendCollapsibleListCell(row, node.inputs, 'inputs', 240);
    appendCollapsibleListCell(row, node.outputs, 'outputs', 240);
    detailBody.append(row);
  }

  if (!preview.length) {
    appendEmptyRow(detailBody, 4, nodes.length ? 'No matching nodes.' : 'No graph nodes were declared.');
  }
  detailPanel.classList.remove('hidden');
}

function addComparableValue(entries, path, value) {
  entries.set(path, value);
}

function addComparableList(entries, path, values) {
  entries.set(path, values.length ? values.join('\n') : '(none)');
}

function flattenComparableData(result, file) {
  const entries = new Map();
  addComparableValue(entries, 'file.size', file.size);
  addComparableValue(entries, 'format', result.kind.toUpperCase());
  if (result.capabilities.memory) {
    const estimate = estimateInferenceResources(result);
    addComparableValue(entries, 'inference.context_tokens', estimate.contextLength);
    addComparableValue(entries, 'inference.estimated_weight_ram', estimate.weightsBytes);
    addComparableValue(entries, 'inference.estimated_kv_cache_ram', estimate.kvCacheBytes);
    addComparableValue(entries, 'inference.estimated_total_ram', estimate.estimatedTotalBytes);
  }

  Object.entries(result.header).forEach(([key, value]) => {
    addComparableValue(entries, `header.${key}`, value);
  });

  result.metadataEntries.forEach((entry) => {
    addComparableValue(entries, `metadata.${entry.key}`, entry.value);
  });

  if (result.kind === 'gguf') {
    result.tensors.forEach((tensor, index) => {
      const tensorPath = `tensors.${tensor.name || `#${index + 1}`}`;
      addComparableList(entries, `${tensorPath}.dimensions`, tensor.dimensions.map(String));
      addComparableValue(entries, `${tensorPath}.ggmlType`, tensor.ggmlType);
      addComparableValue(entries, `${tensorPath}.offset`, tensor.offset);
    });
    if (result.projector) {
      const { report } = result.projector;
      for (const [key, value] of flattenComparableData(report, { size: report.header.fileSize })) {
        entries.set(`projector.${key}`, value);
      }
    }
    return entries;
  }

  addComparableValue(entries, 'graph.name', result.graph.name || '(unnamed)');

  result.graph.interface.forEach((item) => {
    const direction = item.direction.toLowerCase();
    const itemPath = `graph.${direction}.${item.name}`;
    addComparableValue(entries, `${itemPath}.type`, item.typeDescription || 'unknown');
  });

  result.graph.nodes.forEach((node, index) => {
    const nodePath = `graph.nodes.${node.name || `#${index + 1}`}`;
    addComparableValue(entries, `${nodePath}.opType`, node.domain ? `${node.domain}::${node.opType}` : node.opType);
    addComparableList(entries, `${nodePath}.inputs`, node.inputs);
    addComparableList(entries, `${nodePath}.outputs`, node.outputs);
  });

  return entries;
}

function buildComparisonRows(leftResult, leftFile, rightResult, rightFile) {
  const legacy = isLegacyFormat(leftResult.format);
  const [leftEntries, rightEntries] = legacy
    ? [flattenComparableData(leftResult, leftFile), flattenComparableData(rightResult, rightFile)]
    : getComparisonRecords(leftResult, rightResult);
  const paths = Array.from(new Set([...leftEntries.keys(), ...rightEntries.keys()]));

  return paths.map((path) => {
    const leftHasValue = leftEntries.has(path);
    const rightHasValue = rightEntries.has(path);
    const leftRecord = leftEntries.get(path);
    const rightRecord = rightEntries.get(path);
    const displayRecord = (record) => !legacy && record?.length === 1 ? record[0] : record;
    const leftValue = displayRecord(leftRecord);
    const rightValue = displayRecord(rightRecord);
    let statusKey = 'changed';
    let statusLabel = 'Different';

    if (leftHasValue && rightHasValue && comparableValuesEqual(leftRecord, rightRecord)) {
      statusKey = 'common';
      statusLabel = 'Common';
    } else if (leftHasValue && !rightHasValue) {
      statusKey = 'left-only';
      statusLabel = rightResult.status === 'complete' ? 'Only in A' : 'Observed only in A';
    } else if (!leftHasValue && rightHasValue) {
      statusKey = 'right-only';
      statusLabel = leftResult.status === 'complete' ? 'Only in B' : 'Observed only in B';
    }

    function display(value, present) {
      if (!present) return '—';
      if (path.startsWith('inference.estimated_')) return formatBytes(value);
      if (leftHasValue && rightHasValue && typeof leftValue !== typeof rightValue && typeof value === 'string') {
        return JSON.stringify(value);
      }
      return formatValue(value) || '(empty)';
    }

    return {
      path,
      values: () => [display(leftValue, leftHasValue), display(rightValue, rightHasValue)],
      statusKey,
      statusLabel,
    };
  }).sort((left, right) => {
    return (left.statusKey === 'common') - (right.statusKey === 'common') || left.path.localeCompare(right.path);
  });
}

function appendCompareValueCell(row, value, statusKey) {
  const cell = document.createElement('td');
  cell.className = `compare-value-cell compare-value-cell-${statusKey}`;
  const valueText = value;
  const lineCount = valueText.split('\n').length;
  const shouldCollapse = lineCount > 1 || valueText.length > COLLAPSIBLE_COMPARE_VALUE_LENGTH;

  if (shouldCollapse) {
    const details = document.createElement('details');
    details.className = 'value-details compare-value-details';

    const summary = document.createElement('summary');
    summary.className = 'value-summary';
    summary.textContent =
      lineCount > 1
        ? `Show value (${lineCount.toLocaleString()} lines)`
        : `Show value (${valueText.length.toLocaleString()} chars)`;

    const pre = document.createElement('pre');
    details.addEventListener('toggle', () => {
      if (details.open && !pre.hasChildNodes()) pre.textContent = valueText;
    });

    details.append(summary, pre);
    cell.append(details);
    row.append(cell);
    return;
  }

  const pre = document.createElement('pre');
  pre.textContent = valueText;
  cell.append(pre);
  row.append(cell);
}

function renderComparison(left, right) {
  const leftFile = left.group.primary.file;
  const rightFile = right.group.primary.file;
  const leftPath = left.group.primary.path;
  const rightPath = right.group.primary.path;
  const rows = buildComparisonRows(left.result, leftFile, right.result, rightFile);
  const commonCount = rows.filter((row) => row.statusKey === 'common').length;
  const changedCount = rows.filter((row) => row.statusKey === 'changed').length;
  const leftOnlyCount = rows.filter((row) => row.statusKey === 'left-only').length;
  const rightOnlyCount = rows.filter((row) => row.statusKey === 'right-only').length;

  compareSubtitle.textContent = `${FORMAT_NAMES[left.result.format]} entries inspected in ${leftPath} and ${rightPath}.`;
  compareLeftTitle.textContent = leftPath;
  compareRightTitle.textContent = rightPath;
  compareSummaryGrid.innerHTML = '';
  compareFilter.value = '';

  [
    ['Model A inspection', INSPECTION_STATUSES[left.result.status]],
    ['Model B inspection', INSPECTION_STATUSES[right.result.status]],
    ['Common entries', commonCount.toLocaleString()],
    ['Different values', changedCount.toLocaleString()],
    [right.result.status === 'complete' ? 'Only in A' : 'Observed only in A', leftOnlyCount.toLocaleString()],
    [left.result.status === 'complete' ? 'Only in B' : 'Observed only in B', rightOnlyCount.toLocaleString()],
  ].forEach(([label, value]) => {
    compareSummaryGrid.append(createSummaryCard(label, value));
  });

  renderReportList(compareWarnings, compareWarningList, [
    ...left.result.warnings.map((warning) => ({ ...warning, message: `Model A. ${warning.message}` })),
    ...right.result.warnings.map((warning) => ({ ...warning, message: `Model B. ${warning.message}` })),
  ]);
  const update = connectReportPager(comparePager, (pageRows) => {
    compareBody.replaceChildren();
    for (const item of pageRows) {
      const row = compareBody.insertRow();
      row.dataset.compareStatus = item.statusKey;
      const pathCell = row.insertCell();
      const path = document.createElement('span');
      path.className = 'mono';
      path.textContent = item.path;
      const label = document.createElement('span');
      label.className = 'compare-row-status';
      label.textContent = item.statusLabel;
      pathCell.append(path, label);
      for (const value of item.values()) appendCompareValueCell(row, value, item.statusKey);
    }
    if (!pageRows.length) appendEmptyRow(compareBody, 3, 'No matching comparison entries.');
  });
  compareFilter.oninput = () => {
    const query = compareFilter.value.trim().toLowerCase();
    update(query ? rows.filter(({ path, statusLabel }) =>
      path.toLowerCase().includes(query) || statusLabel.toLowerCase().includes(query)) : rows);
  };
  update(rows);

  comparePanel.classList.remove('hidden');
  renderResultsNavigation(`${leftPath} compared with ${rightPath}.`);
}

function resetPanels() {
  setReportFocus(false);
  expandAllPanels();
  setPanelCollapsed(dependencyTracePanel, true);
  setResultsNavigationOpen(false);
  resultsNavigation.classList.add('hidden');
  resultsLayout.classList.remove('has-navigation');
  resultsNavigationPanels = [];
  summaryPanel.classList.add('hidden');
  resourcePanel.classList.add('hidden');
  comparePanel.classList.add('hidden');
  metadataPanel.classList.add('hidden');
  graphIoPanel.classList.add('hidden');
  dependencyTracePanel.classList.add('hidden');
  detailPanel.classList.add('hidden');
  structuredReports.replaceChildren();
  compareFilter.oninput = null;
  compareBody.replaceChildren();
  comparePager.replaceChildren();
}

function renderReportList(section, list, values) {
  const content = document.createDocumentFragment();
  for (const value of values) {
    const item = document.createElement('li');
    if (typeof value === 'string') {
      item.textContent = value;
    } else {
      item.dataset.warningCode = value.code;
      item.textContent = value.path ? `${value.message} (${value.path})` : value.message;
    }
    content.append(item);
  }
  list.replaceChildren(content);
  section.classList.toggle('hidden', !values.length);
}

function renderResult({ result, group }) {
  const { primary, entries } = group;
  const { path } = primary;
  const { projector } = result;
  const inputPaths = projector
    ? [`Language model: ${path}`, `Vision/audio projector: ${projector.path}`]
    : entries.length > 1 ? entries.map((entry) => entry.path) : [];
  renderReportList(reportInputs, reportInputPaths, inputPaths);
  renderReportList(reportWarnings, reportWarningList, result.warnings);

  if (isLegacyFormat(result.format)) {
    renderSummary(result, primary);
    if (result.capabilities.memory) renderResourceEstimate(result, true);
    if (result.format === 'onnx' && result.capabilities.graph) {
      renderGraphIo(result.graph.interface);
      renderOnnxNodes(result.graph.nodes);
    }
    if (result.capabilities.trace) renderDependencyTrace(result.graph.dependencyTrace);
  } else {
    summaryGrid.replaceChildren(
      createSummaryCard('Format', FORMAT_NAMES[result.format]),
      createSummaryCard('File', path),
      createSummaryCard('File size (bytes)', primary.file.size.toLocaleString()),
      createSummaryCard('Inspection', INSPECTION_STATUSES[result.status]),
      ...getOverviewFields(result).map(([label, value]) =>
        createSummaryCard(label, typeof value === 'number' ? value.toLocaleString() : value)),
    );
    summaryPanel.classList.remove('hidden');
  }

  metadataTitle.textContent = projector ? 'Language model metadata'
    : result.format === 'onnx' ? 'Model Properties' : 'Metadata';
  metadataSubtitle.textContent = result.format === 'onnx'
    ? 'Search model properties and ONNX metadata.'
    : 'Search extracted key-value pairs.';
  renderMetadata(result.metadataEntries);
  const tables = getReportTables(result);
  if (projector) {
    const report = projector.report;
    tables.forEach((table) => { table.title = `Language model ${table.title.toLowerCase()}`; });
    tables.push({
      id: 'projector-metadata',
      title: 'Vision/audio projector metadata',
      description: projector.path,
      columns: ['Key', 'Type', 'Value'],
      rows: report.metadataEntries.map((entry) => [entry.key, entry.valueTypeName, formatValue(entry.value)]),
      empty: 'This file declares no metadata.',
    });
    for (const table of getReportTables(report)) {
      tables.push({ ...table, id: `projector-${table.id}`, title: `Projector ${table.title.toLowerCase()}` });
    }
  }
  renderStructuredReports(tables);
  renderResultsNavigation(`${path} model report.`);
}

function setStatus(message, isError = false) {
  status.textContent = message;
  status.dataset.state = isError ? 'error' : 'normal';
}

function getHashFile() {
  const slot = modelSlots[0] ?? modelSlots[1];
  if (!slot || !isLegacyFormat(latestResult?.format) || slot.group.entries.length !== 1) {
    return null;
  }
  return slot.group.primary.file;
}

function restoreHashState() {
  if (!getHashFile()) {
    renderHashState();
  } else if (latestResult.fileHash) {
    renderHashState('complete', latestResult.fileHash.value);
  } else {
    renderHashState('ready');
  }
}

function renderModelSlots() {
  const [left, right] = modelSlots;
  latestResult = isComparePage ? null : left?.result ?? null;
  resetPanels();
  renderSlotSelections();
  if (left && right) {
    renderComparison(left, right);
  } else if (latestResult) {
    renderResult(left);
  }
}

function removeUploadSlot(slotIndex) {
  const removed = modelSlots[slotIndex];
  selectionTokens[slotIndex] += 1;
  pendingSelections.delete(slotIndex);
  selectionChoices[slotIndex].replaceChildren();
  terminateHashWorker();
  modelSlots[slotIndex] = null;
  renderModelSlots();
  restoreHashState();
  if (removed) reportSelectionStatus();
}

function assertComparable(leftFormat, rightFormat) {
  if (leftFormat !== rightFormat) {
    throw new Error('Comparison requires two models of the same format.');
  }
}

function assertComparableReports(left, right) {
  assertComparable(left.result.format, right.result.format);
  if (left.result.format === 'gguf' && left.result.ggufRole !== right.result.ggufRole) {
    throw new Error('Choose models with the same GGUF role for comparison.');
  }
  if (isLegacyFormat(left.result.format)) return;
  if (!hasSharedComparisonEntries(left.result, right.result)) {
    throw new Error('The two models have no shared inspection sections with observed entries.');
  }
}

async function inspectCandidate(candidate) {
  let result;
  try {
    result = await candidate.inspect();
  } catch (error) {
    const path = candidate.group.primary.path;
    throw new Error(`Could not inspect ${path}. ${toUserFacingError(error, path).message}`);
  }
  return { group: candidate.group, result };
}

function reportSelectionStatus() {
  const [left, right] = modelSlots;
  if (left && right) {
    setStatus(`Compared ${left.group.primary.path} with ${right.group.primary.path}.`);
    return;
  }
  const slot = left ?? right;
  if (!slot) {
    setStatus('Waiting for model files.');
    return;
  }
  const { result, group } = slot;
  const path = group.primary.path;
  const compareHint = isComparePage ? ` Choose files for Model ${left ? 'B' : 'A'} to compare.` : '';
  if (result.status === 'partial') {
    setStatus(`Partial inspection of ${path}. See inspection warnings.${compareHint}`);
  } else if (result.status === 'unsupported') {
    setStatus(`Unsupported model structure in ${path}. See inspection warnings.${compareHint}`);
  } else if (group.entries.length > 1) {
    setStatus(`Inspected ${group.entries.length} files as one model.${compareHint}`);
  } else if (result.format === 'gguf') {
    setStatus(`Parsed ${result.header.metadataCount} metadata entries from ${path}.${compareHint}`);
  } else if (result.format === 'onnx') {
    setStatus(`Parsed ${result.header.nodeCount} graph nodes and ${result.header.metadataCount} metadata entries from ${path}.${compareHint}`);
  } else {
    setStatus(`Inspected ${path} as ${FORMAT_NAMES[result.format]}.${compareHint}`);
  }
}

function showSelectionChoices(slotIndex, selectedFiles, candidates) {
  const form = document.createElement('form');
  form.className = 'selection-choices';
  const modelLabel = document.createElement('label');
  modelLabel.textContent = 'Choose a model or component';
  const modelChoice = document.createElement('select');
  modelChoice.required = true;
  modelChoice.append(new Option('Select one…', ''));
  candidates.forEach(({ group, ggufRole }, index) => {
    const role = ggufRole === 'projector' ? ' (projector)' : '';
    const count = group.entries.length > 1 ? ` (${group.entries.length} files)` : '';
    modelChoice.append(new Option(group.primary.path + role + count, String(index)));
  });
  modelLabel.append(modelChoice);
  const projectorLabel = document.createElement('label');
  projectorLabel.className = 'hidden';
  projectorLabel.textContent = 'Vision/audio projector';
  const projectorChoice = document.createElement('select');
  projectorChoice.append(new Option('No projector', ''));
  for (const { group, ggufRole } of candidates) {
    if (ggufRole === 'projector') projectorChoice.append(new Option(group.primary.path, group.primary.path));
  }
  projectorLabel.append(projectorChoice);
  modelChoice.addEventListener('change', () => {
    const candidate = candidates[modelChoice.value];
    projectorChoice.value = '';
    projectorLabel.classList.toggle('hidden',
      candidate?.ggufRole !== 'model' || candidate.group.entries.length !== 1 || projectorChoice.options.length === 1);
  });
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Inspect selection';
  form.append(modelLabel, projectorLabel, submit);
  if (!isComparePage) {
    const link = document.createElement('a');
    link.href = '/compare';
    link.textContent = 'Compare two models';
    form.append(link);
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const candidate = candidates[modelChoice.value];
    if (!candidate) return;
    const choice = projectorChoice.value
      ? { ggufPair: { modelPath: candidate.group.primary.path, projectorPath: projectorChoice.value } }
      : { candidate };
    handleFiles(() => selectedFiles, slotIndex, choice);
  });
  selectionChoices[slotIndex].replaceChildren(form);
}

async function handleFiles(readFiles, slotIndex, choice) {
  const fileToken = ++selectionTokens[slotIndex];
  const isCurrent = () => fileToken === selectionTokens[slotIndex];
  pendingSelections.add(slotIndex);
  if (!choice) selectionChoices[slotIndex].replaceChildren();
  terminateHashWorker();
  renderHashState();
  setStatus('Checking selected files…');

  try {
    const selectedFiles = await readFiles(isCurrent);
    if (!isCurrent()) return;
    if (!selectedFiles.length) throw new Error('No model files were selected.');
    const candidates = choice?.candidate ? [choice.candidate]
      : await resolveModelSelection(selectedFiles, { isCurrent, ggufPair: choice?.ggufPair });
    if (!isCurrent()) return;
    if (!candidates.length) throw new Error('No supported model file was found in this selection.');

    if (candidates.length > 1) {
      showSelectionChoices(slotIndex, selectedFiles, candidates);
      setStatus('Multiple models or unpaired components found. Choose what to inspect.');
      return;
    }

    const [candidate] = candidates;
    setStatus(`Reading ${candidate.group.primary.path}…`);
    const slot = await inspectCandidate(candidate);
    if (!isCurrent()) return;
    const other = modelSlots[1 - slotIndex];
    if (other) assertComparableReports(slot, other);
    modelSlots[slotIndex] = slot;
    selectionChoices[slotIndex].replaceChildren();
    renderModelSlots();
    reportSelectionStatus();
  } catch (error) {
    if (isCurrent()) {
      setStatus(toUserFacingError(error).message, true);
    }
  } finally {
    if (isCurrent()) {
      pendingSelections.delete(slotIndex);
      restoreHashState();
    }
  }
}

function handleFileInput(event, slotIndex) {
  const input = event.currentTarget;
  const files = Array.from(input.files);
  input.value = '';
  if (files.length) handleFiles(() => files, slotIndex);
}

fileInput.addEventListener('change', (event) => {
  handleFileInput(event, 0);
});

compareFileInput?.addEventListener('change', (event) => {
  handleFileInput(event, 1);
});

for (const [slotIndex, button, input] of [
  [0, chooseFolderButton, folderInput],
  [1, document.querySelector('#compare-choose-folder'), document.querySelector('#compare-folder-input')],
]) {
  if (!input || !('webkitdirectory' in input)) continue;
  button.classList.remove('hidden');
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', (event) => handleFileInput(event, slotIndex));
}

dropzoneRemoveButton.addEventListener('click', (event) => {
  event.preventDefault();
  event.stopPropagation();
  removeUploadSlot(0);
});

compareDropzoneRemoveButton?.addEventListener('click', (event) => {
  event.preventDefault();
  event.stopPropagation();
  removeUploadSlot(1);
});

metadataFilter.addEventListener('input', () => {
  if (latestResult) {
    renderMetadata(latestResult.metadataEntries);
  }
});

graphIoFilter.addEventListener('input', () => {
  if (latestResult?.kind === 'onnx') {
    renderGraphIo(latestResult.graph.interface);
  }
});

detailFilter.addEventListener('input', () => {
  if (latestResult?.kind === 'onnx') {
    renderOnnxNodes(latestResult.graph.nodes);
  }
});

[resourceContextInput, resourceBatchInput].forEach((input) => {
  input.addEventListener('change', () => {
    if (isLegacyFormat(latestResult?.format) && latestResult.capabilities.memory) {
      renderResourceEstimate(latestResult);
    }
  });
});

traceForwardButton.addEventListener('click', () => {
  setTraceMode('forward');
});

traceBackwardButton.addEventListener('click', () => {
  setTraceMode('backward');
});

function maybeStartHashCalculation() {
  const file = getHashFile();
  if (pendingSelections.size || !file || hashWorker || latestResult.fileHash) {
    return;
  }

  startHashing(file, latestResult);
}

dropzoneHashValue.addEventListener('click', (event) => {
  event.preventDefault();
  maybeStartHashCalculation();
});

dropzoneHashValue.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') {
    return;
  }

  event.preventDefault();
  maybeStartHashCalculation();
});

hashCancelButton.addEventListener('click', (event) => {
  event.preventDefault();
  event.stopPropagation();

  if (!hashWorker) {
    return;
  }

  terminateHashWorker();
  restoreHashState();
});

downloadJsonButton.addEventListener('click', () => {
  if (!latestResult) {
    return;
  }

  const preview = modelSlots[0] ?? modelSlots[1];
  const report = isLegacyFormat(latestResult.format) && preview.group.entries.length === 1 ? latestResult : {
    ...latestResult,
    inputs: preview.group.entries.map(({ path }) => path),
  };
  const blob = new Blob([JSON.stringify(report, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = isLegacyFormat(report.format)
    ? `${report.format}-metadata.json`
    : `${report.format}-report.json`;
  link.click();
  URL.revokeObjectURL(url);
});

['dragenter', 'dragover'].forEach((eventName) => {
  [dropzone, compareDropzone].filter(Boolean).forEach((zone) => {
    zone.addEventListener(eventName, (event) => {
      event.preventDefault();
      zone.classList.add('dragging');
    });
  });
});

['dragleave', 'drop'].forEach((eventName) => {
  [dropzone, compareDropzone].filter(Boolean).forEach((zone) => {
    zone.addEventListener(eventName, (event) => {
      event.preventDefault();
      zone.classList.remove('dragging');
    });
  });
});

dropzone.addEventListener('drop', (event) => {
  handleFiles((isCurrent) => readDroppedFiles(event.dataTransfer, isCurrent), 0);
});

compareDropzone?.addEventListener('drop', (event) => {
  handleFiles((isCurrent) => readDroppedFiles(event.dataTransfer, isCurrent), 1);
});

collapsiblePanels.forEach((panel) => {
  const toggleButton = panel.querySelector('[data-panel-toggle]');
  if (!toggleButton) {
    return;
  }

  toggleButton.addEventListener('click', () => {
    const collapsed = panel.dataset.collapsed === 'true';
    setPanelCollapsed(panel, !collapsed);
  });
});

resultsNavigationToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  setResultsNavigationOpen(resultsNavigation.dataset.open !== 'true');
});

document.addEventListener('click', (event) => {
  if (
    resultsNavigation.dataset.open === 'true' &&
    !resultsNavigation.contains(event.target)
  ) {
    setResultsNavigationOpen(false);
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && resultsNavigation.dataset.open === 'true') {
    setResultsNavigationOpen(false);
    resultsNavigationToggle.focus();
  }
});

window.addEventListener('scroll', requestResultsNavigationSync, { passive: true });
window.addEventListener('resize', requestResultsNavigationSync);

const graphBackgroundController = setupDynamicGraphBackground(graphBackground);
setupThemeToggle(themeToggle);

if (motionToggle && graphBackgroundController) {
  motionToggle.addEventListener('click', () => {
    const frozen = graphBackgroundController.toggleFrozen();
    motionToggle.setAttribute('aria-pressed', frozen ? 'true' : 'false');
    motionToggle.setAttribute(
      'aria-label',
      frozen ? 'Enable background motion' : 'Freeze background motion'
    );
    motionToggle.title = frozen ? 'Enable background motion' : 'Freeze background motion';
  });
}
