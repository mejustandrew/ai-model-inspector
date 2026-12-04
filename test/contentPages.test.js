import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const formatPages = [
  '/gguf-viewer',
  '/onnx-viewer',
  '/safetensors-viewer',
  '/mlx-viewer',
  '/numpy-viewer',
  '/openvino-viewer',
  '/tflite-viewer',
  '/coreml-viewer',
].map((route) => [route, `public${route}.html`]);
const pages = [
  ['/', 'index.html'],
  ['/compare', 'compare.html'],
  ...formatPages,
  ['/llm-memory-estimator', 'llm-memory-estimator.html'],
  ['/docs', 'public/docs/index.html'],
  ['/docs/file-formats', 'public/docs/file-formats.html'],
  ['/docs/gguf', 'public/docs/gguf.html'],
  ['/docs/gguf-metadata', 'public/docs/gguf-metadata.html'],
  ['/docs/gguf-quantization', 'public/docs/gguf-quantization.html'],
  ['/docs/onnx', 'public/docs/onnx.html'],
  ['/docs/onnx-graphs', 'public/docs/onnx-graphs.html'],
  ['/docs/inference-memory', 'public/docs/inference-memory.html'],
  ['/docs/compare-models', 'public/docs/compare-models.html'],
  ['/about', 'public/about.html'],
  ['/privacy', 'public/privacy.html'],
  ['/samples', 'public/samples/index.html'],
  ['/samples/nvidia-nemotron-3-5-bolt-e4b-4gb', 'public/samples/nvidia-nemotron-3-5-bolt-e4b-4gb.html'],
  ['/samples/qwen3-8-27b', 'public/samples/qwen3-8-27b.html'],
];
const sampleRoutes = pages.map(([route]) => route).filter((route) => route.startsWith('/samples/'));

function count(html, pattern) {
  return [...html.matchAll(pattern)].length;
}

function readSchema(html) {
  const json = html.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)?.[1];
  assert.ok(json, 'page needs structured data');
  return JSON.parse(json);
}

test('homepage uses its static heading and samples link in the drop area', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const script = await readFile(path.join(root, 'src/main.js'), 'utf8');
  assert.match(html, /<h1 class="dropzone-title">Inspect a model<\/h1>/);
  assert.match(html, /<a href="\/samples">explore sample reports<\/a>/);
  assert.ok(script.includes("app.querySelector('.dropzone-empty')?.outerHTML"));
  assert.doesNotMatch(html.match(/<main\b[\s\S]*?<\/main>/)?.[0] ?? '', /Runpod/);
  assert.doesNotMatch(script, /Runpod/);
  const featured = html.match(/<aside class="featured-content"[^>]*>([\s\S]*?)<\/aside>\s*<footer class="site-footer">/);
  assert.match(featured?.[1] ?? '', /href="https:\/\/runpod\.io\?ref=160aj2j9" rel="sponsored noopener" target="_blank"/);
});

test('inspection links to the comparison tool and keeps the model catalog off the homepage', async () => {
  const [home, compare, script] = await Promise.all(['index.html', 'compare.html', 'src/main.js']
    .map((filename) => readFile(path.join(root, filename), 'utf8')));
  assert.match(compare, /id="app" data-page="compare"/);
  assert.match(compare, /<script type="module" src="\/src\/main\.js"><\/script>/);
  assert.ok(home.includes('href="/compare"'));
  assert.doesNotMatch(home + script, /href="\/samples\//);
});

test('every page uses the same primary and footer navigation', async () => {
  const linksIn = (nav) => [...(nav ?? '').matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)]
    .map(([, href, label]) => [href, label]);
  for (const [route, filename] of pages) {
    const html = await readFile(path.join(root, filename), 'utf8');
    const nav = html.match(/<nav class="site-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    const footer = html.match(/<footer class="site-footer">\s*<nav[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.deepEqual(linksIn(nav), [
      ['/', 'Inspect'],
      ['/compare', 'Compare'],
      ['/samples', 'Samples'],
    ], `Primary navigation for ${route}`);
    assert.deepEqual(linksIn(footer), [
      ['/docs', 'Docs'],
      ['/llm-memory-estimator', 'Memory Estimator'],
      ['/about', 'About'],
      ['/privacy', 'Privacy'],
      ['https://github.com/mejustandrew/ai-model-inspector', 'GitHub'],
    ], `Footer navigation for ${route}`);
    assert.equal(nav.includes('href="/samples" aria-current="page"'), route === '/samples');
    if (sampleRoutes.includes(route)) {
      assert.match(html, /<p class="breadcrumbs"><a href="\/samples">All samples<\/a><\/p>/);
    }
  }
});

test('the sample catalog links to each report and records its source and revision', async () => {
  const html = await readFile(path.join(root, 'public/samples/index.html'), 'utf8');
  const entries = [...html.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, entry]) => entry);
  assert.equal(entries.length, sampleRoutes.length);
  for (const [route, filename] of pages.filter(([route]) => sampleRoutes.includes(route))) {
    const entry = entries.find((item) => item.includes(`href="${route}"`));
    assert.ok(entry, `Missing catalog entry for ${route}`);
    assert.match(entry, /<p>[^<]+<\/p>/);
    const source = entry.match(/href="(https:\/\/huggingface\.co\/[^"]+)"/)?.[1];
    const revision = entry.match(/<a href="([^"]+)"[^>]*><code>([a-f0-9]{40})<\/code><\/a>/);
    assert.ok(source && revision, `${route} is missing the source or revision link`);
    const [, revisionUrl, sha] = revision;
    assert.equal(revisionUrl, `${source}/commit/${sha}`);
    const report = await readFile(path.join(root, filename), 'utf8');
    const revisionLine = report.match(/<\/h1>\s*<p class="sample-revision">Revision <a href="([^"]+)"[^>]*><code>([a-f0-9]{7})<\/code><\/a><\/p>/);
    assert.deepEqual(revisionLine?.slice(1), [revisionUrl, sha.slice(0, 7)], `${route} should link its revision just below the title`);
    assert.equal(report.split(revisionUrl).length, 2, `${route} should link its revision once`);
    const related = report.match(/<nav class="sample-related" aria-labelledby="other-models-heading">([\s\S]*?)<\/nav>/);
    assert.ok(related && related.index > report.indexOf('</article>'), `${route} should show related models outside the report`);
    assert.match(related[1], /id="other-models-heading">Other models in the collection<\/h2>/);
    assert.ok(sampleRoutes.some((sample) => sample !== route && related[1].includes(`href="${sample}"`)));
  }
});

test('external links open in a new tab and internal links stay in the current tab', async () => {
  const site = 'https://ai-model-inspector.com';
  const filenames = [...pages.map(([, filename]) => filename), 'src/main.js'];
  for (const filename of filenames) {
    const html = await readFile(path.join(root, filename), 'utf8');
    for (const [anchor, href] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>/g)) {
      const url = new URL(href, site);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      const context = `${filename} links to ${href}`;
      if (url.origin === site) {
        assert.doesNotMatch(anchor, /\btarget="_blank"/, context);
      } else {
        assert.match(anchor, /\btarget="_blank"/, context);
        const rel = anchor.match(/\brel="([^"]*)"/)?.[1].split(/\s+/) ?? [];
        assert.ok(rel.includes('noopener') || rel.includes('noreferrer'), context);
      }
    }
  }
});

test('every public page has unique crawlable metadata and one h1', async () => {
  const titles = new Set();
  const canonicals = new Set();

  for (const [route, filename] of pages) {
    const html = await readFile(path.join(root, filename), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/i)?.[1];
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/i)?.[1];

    assert.ok(title, `${route} needs a title`);
    assert.ok(canonical, `${route} needs a canonical URL`);
    assert.equal(count(html, /<script src="\/theme\.js"><\/script>/g), 1, `${route} needs the shared theme initializer`);
    assert.equal(canonical, `https://ai-model-inspector.com${route}`);
    assert.doesNotMatch(html, /noindex|nofollow/i);
    assert.match(html, /<meta\s+name="description"\s+content="[^"]+"/i, `${route} needs a description`);
    assert.match(html, /<meta\s+property="og:title"\s+content="[^"]+"/i, `${route} needs Open Graph data`);
    assert.equal(count(html, /<h1(?:\s[^>]*)?>/gi), 1, `${route} must have one h1`);
    assert.ok(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').length > 400, `${route} is too thin`);
    assert.equal(titles.has(title), false, `duplicate title: ${title}`);
    assert.equal(canonicals.has(canonical), false, `duplicate canonical: ${canonical}`);
    titles.add(title);
    canonicals.add(canonical);
  }
});

test('internal links on static pages resolve to public routes', async () => {
  for (const [route, filename] of pages) {
    const html = await readFile(path.join(root, filename), 'utf8');
    const hrefs = [...html.matchAll(/href="(\/[^"]*)"/g)].map((match) => match[1]);

    for (const href of hrefs) {
      const target = href.split('#')[0].split('?')[0];
      if (!target || target === '/') continue;
      if (target === '/src/style.css') {
        assert.ok(existsSync(path.join(root, 'src/style.css')), `${route} has a broken asset link to ${target}`);
        continue;
      }
      if (target === '/icon.svg' || target === '/content.css') {
        assert.ok(existsSync(path.join(root, 'public', target.slice(1))), `${route} has a broken asset link to ${target}`);
        continue;
      }
      const candidates = [
        path.join(root, `${target.slice(1)}.html`),
        path.join(root, 'public', `${target.slice(1)}.html`),
        path.join(root, 'public', target.slice(1), 'index.html'),
      ];
      assert.ok(candidates.some(existsSync), `${route} has a broken link to ${target}`);
    }
  }
});

test('sitemap contains every public canonical route', async () => {
  const sitemap = await readFile(path.join(root, 'public/sitemap.xml'), 'utf8');
  for (const [route] of pages) {
    const url = `https://ai-model-inspector.com${route}`;
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), `sitemap is missing ${route}`);
  }
});

test('obsolete Hugging Face downloader route is not linked', async () => {
  for (const [, filename] of pages) {
    const html = await readFile(path.join(root, filename), 'utf8');
    assert.equal(html.includes('/huggingface-downloader'), false);
  }
});

test('the homepage links to the supported formats section, which lists all format guides', async () => {
  const [home, script, docs] = await Promise.all(['index.html', 'src/main.js', 'public/docs/file-formats.html']
    .map((filename) => readFile(path.join(root, filename), 'utf8')));
  assert.ok(script.includes('id="upload-panel"'));
  for (const [label, content] of [['homepage', home], ['inspector', script]]) {
    assert.match(content, /href="\/docs\/file-formats">Supported formats<\/a>/, `${label} is missing the formats link`);
    assert.doesNotMatch(content, /feature-grid|Waiting for model files/);
  }
  assert.ok(docs.includes('<h1>File formats</h1>'));
  for (const [route] of formatPages) {
    assert.ok(docs.includes(`href="${route}"`), `docs is missing ${route}`);
  }
});

test('homepage and format guide metadata agree with their social tags and schema', async () => {
  const descriptions = new Set();
  for (const [route, filename] of [['/', 'index.html'], ...formatPages]) {
    const html = await readFile(path.join(root, filename), 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const description = html.match(/name="description"\s+content="([^"]+)"/)?.[1];
    const canonical = html.match(/rel="canonical" href="([^"]+)"/)?.[1];
    assert.ok(title && description && canonical);
    assert.equal(descriptions.has(description), false, `${route} has a duplicate description`);
    descriptions.add(description);
    for (const [attribute, value] of [
      ['property="og:title"', title],
      ['property="og:description"', description],
      ['property="og:url"', canonical],
      ['name="twitter:card"', 'summary'],
      ['name="twitter:title"', title],
      ['name="twitter:description"', description],
    ]) {
      assert.equal(html.match(new RegExp(`${attribute}\\s+content="([^"]+)"`))?.[1], value, `${route} needs matching ${attribute}`);
    }
    const schema = readSchema(html);
    assert.equal(schema.url, canonical);
    assert.equal(schema.description, description);
    if (route !== '/') {
      assert.equal(schema['@type'], 'WebPage');
      assert.equal(schema.name, title);
      assert.equal(schema.about['@id'], 'https://ai-model-inspector.com/#application');
      assert.doesNotMatch(html.replace('<script src="/theme.js"></script>', ''), /<script[^>]+src=/i, `${route} should only load the theme initializer`);
    } else {
      assert.equal(schema['@id'], 'https://ai-model-inspector.com/#application');
    }
  }
});

test('software schema represents free tools without invented reviews', async () => {
  for (const filename of ['index.html', 'llm-memory-estimator.html']) {
    const html = await readFile(path.join(root, filename), 'utf8');
    const schema = readSchema(html);
    assert.equal(schema['@type'], 'SoftwareApplication');
    assert.equal(schema.offers.price, '0');
    assert.equal(schema.isAccessibleForFree, true);
    assert.ok(schema.applicationCategory && schema.operatingSystem);
    assert.ok(html.includes('rel="canonical" href="' + schema.url + '"'));
    assert.equal(schema.aggregateRating, undefined);
    assert.equal(schema.review, undefined);
  }
});

test('robots permits crawling and landing content is readable without scripts', async () => {
  const robots = await readFile(path.join(root, 'public/robots.txt'), 'utf8');
  assert.ok(robots.includes('User-agent: *'));
  assert.ok(robots.includes('Allow: /'));
  assert.equal(robots.includes('Disallow:'), false);
  assert.ok(robots.includes('Sitemap: https://ai-model-inspector.com/sitemap.xml'));
  for (const filename of [...formatPages.map(([, filename]) => filename), 'llm-memory-estimator.html']) {
    const html = await readFile(path.join(root, filename), 'utf8');
    assert.ok(html.includes('<h1>'));
    assert.ok(html.includes('href="/#upload-panel"'));
    assert.ok(html.includes('href="/docs'));
  }
  const estimator = await readFile(path.join(root, 'llm-memory-estimator.html'), 'utf8');
  assert.equal(estimator.includes('type="file"'), false);
  assert.ok(estimator.includes('KV bytes ='));
  const hosting = JSON.parse(await readFile(path.join(root, 'firebase.json'), 'utf8')).hosting;
  assert.equal(hosting.cleanUrls, true);
  assert.equal(hosting.trailingSlash, false);
});

test('development and preview clean URLs resolve to each page instead of the homepage', async () => {
  const { default: config } = await import('../vite.config.js');
  const plugin = config.plugins.find(item => item.name === 'clean-page-urls');
  for (const hook of ['configureServer', 'configurePreviewServer']) {
    let middleware;
    plugin[hook]({ middlewares: { use(handler) { middleware = handler; } } });
    for (const [route, filename] of pages) {
      for (const suffix of ['', '?check=1', '/']) {
        const request = { url: route + (route === '/' && suffix === '/' ? '' : suffix) };
        let continued = false;
        middleware(request, {}, () => { continued = true; });
        const target = filename.replace(/^public\//, '');
        assert.equal(request.url, route === '/' ? '/' + (suffix === '?check=1' ? suffix : '') : `/${target}${suffix === '?check=1' ? suffix : ''}`);
        assert.ok(continued);
      }
    }
    for (const route of ['/src/main.js', '/content.css', '/missing-page', '/robots.txt']) {
      const request = { url: route };
      middleware(request, {}, () => {});
      assert.equal(request.url, route);
    }
  }
});
