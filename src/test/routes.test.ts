import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { readFileSync } from 'node:fs';

let server: ViteDevServer;
let origin: string;

beforeAll(async () => {
  server = await createServer({ configFile: 'vite.config.ts', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('Vite server did not open a port');
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => { await server?.close(); });

describe('route HTTP contract', () => {
  for (const [path, titlePart] of [
    ['/', 'ChartGenie'],
    ['/pie-chart-maker', 'Pie Chart Maker'],
    ['/bar-graph-maker', 'Bar Graph Maker'],
    ['/convert-excel-to-chart', 'Excel'],
    ['/chart-for-linkedin-post', 'LinkedIn'],
    ['/export-chart-as-svg', 'SVG'],
    ['/chart-maker-no-signup', 'No Signup']
  ]) {
    it(`serves ${path} with its own canonical and title`, async () => {
      const response = await fetch(`${origin}${path}`, { headers: { accept: 'text/html' } });
      const html = await response.text();
      expect(response.status).toBe(200);
      expect(html).toContain(`<link rel="canonical" href="https://chartgenie.xyz${path}"`);
      expect(html).toMatch(new RegExp(`<title>[^<]*${titlePart}`));
    });
  }

  it('serves the blog index and article with visible content and its own metadata', async () => {
    const path = '/blog/choose-a-bar-or-line-chart';
    const index = await fetch(`${origin}/blog`);
    expect(index.status).toBe(200);
    const listing = await index.text();
    expect(listing).toContain(`<a href="${path}">Should you use a bar chart or a line chart?`);
    expect(listing).toContain('<time datetime="2026-12-31">2026-12-31</time>');
    expect(listing).toContain('compare categories or see a trend over time');
    const response = await fetch(`${origin}${path}`);
    expect(response.status).toBe(200);
    const article = await response.text();
    expect(article).toContain(`<link rel="canonical" href="https://chartgenie.xyz${path}">`);
    expect(article).toContain('<meta name="description" content="Pick the right chart');
    expect(article).toContain('<meta property="og:type" content="article">');
    expect(article).toContain('By Hussain Sehorewala · Published');
    expect(article).toContain('Updated <time');
    expect(article).toContain('<a href="/bar-graph-maker">bar graph maker</a>');
    const jsonLd = /<script type="application\/ld\+json">([^<]+)<\/script>/.exec(article);
    expect(JSON.parse(jsonLd?.[1] ?? 'null')).toMatchObject({
      '@type': 'Article', datePublished: '2026-12-31', dateModified: '2026-12-31',
      author: { '@type': 'Person', name: 'Hussain Sehorewala' },
    });
    expect(await (await fetch(`${origin}${path}/index.html`)).text()).toBe(article);
    const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
    for (const route of ['/', '/bar-graph-maker', '/chart-maker-no-signup', '/blog', path]) {
      expect(sitemap).toContain(`<loc>https://chartgenie.xyz${route}</loc>`);
    }
  });

  it('returns a true 404 for unknown pages and retired embeds', async () => {
    for (const path of ['/not-a-route', '/embed/test-chart', '/blog/missing-post']) {
      const response = await fetch(`${origin}${path}`);
      expect(response.status).toBe(404);
    }
  });

  it('only rewrites the published routes on Vercel', () => {
    const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
    expect(config.rewrites.some((rewrite: { source: string }) => rewrite.source === '/(.*)')).toBe(false);
    for (const path of ['/pie-chart-maker', '/bar-graph-maker', '/convert-excel-to-chart']) {
      expect(config.rewrites).toContainEqual({ source: path, destination: `${path}/index.html` });
    }
  });
});
