import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { createRouter, createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { routeTree } from '@/routeTree.gen';
import { openDb, resetDbForTests } from '@/db';
import { useUi } from '@/store/ui';
import { routeMetadata } from '@/lib/routeMetadata';

// Landing renders a live example chart via echarts, which needs a real
// canvas/DOM environment it doesn't get in jsdom — same stub used by the
// other route-mounting tests (index-route.test.tsx, MyCharts).
vi.mock('@/chart/echarts', async (orig) => {
  const real = await orig<typeof import('@/chart/echarts')>();
  const init = (el: unknown, ...rest: unknown[]) =>
    el == null ? (real.echarts.init as (...a: unknown[]) => unknown)(el, ...rest) : { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn(), getOption: vi.fn(), convertToPixel: vi.fn() };
  return { ...real, echarts: { ...real.echarts, init } };
});

beforeEach(async () => {
  await resetDbForTests();
  await openDb();
  useUi.setState({ storage: 'ok', narrow: false });
});

function mount(path: string) {
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });
  return render(<RouterProvider router={router} />);
}

describe('Related tools and blog links', () => {
  const tools = [
    '/pie-chart-maker', '/bar-graph-maker', '/line-graph-maker', '/convert-excel-to-chart',
    '/chart-for-linkedin-post', '/export-chart-as-svg', '/chart-maker-no-signup',
  ];

  it.each(tools)('%s links to all other tools and to the blog', async (path) => {
    mount(path);
    const nav = await screen.findByRole('navigation', { name: /other chart tools/i }, { timeout: 3000 });
    const hrefs = within(nav).getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs.sort()).toEqual(tools.filter((tool) => tool !== path).sort());
    expect(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Blog' })).toHaveAttribute('href', '/blog');
  });

  it('links to the blog from the home footer', async () => {
    mount('/');
    expect(await screen.findByRole('link', { name: 'Blog' })).toHaveAttribute('href', '/blog');
  });

  it('clicking a cross-link actually navigates to that tool page', async () => {
    mount('/pie-chart-maker');
    const nav = await screen.findByRole('navigation', { name: /other chart tools/i }, { timeout: 3000 });
    within(nav).getByRole('link', { name: new RegExp(routeMetadata['/bar-graph-maker'].heading) }).click();
    expect(await screen.findByRole('heading', { name: routeMetadata['/bar-graph-maker'].heading }, { timeout: 3000 })).toBeInTheDocument();
  });

  it('the page still has exactly one H1 matching its own heading (unchanged by the new nav)', async () => {
    mount('/convert-excel-to-chart');
    expect(await screen.findByRole('heading', { level: 1, name: routeMetadata['/convert-excel-to-chart'].heading }, { timeout: 3000 })).toBeInTheDocument();
  });
});

describe('Landing renders the same Q&A that the FAQ markup describes', () => {
  it('shows every question for the line page as a heading', async () => {
    const { searchContent } = await import('../lib/searchContent');
    mount('/line-graph-maker');
    for (const { question } of searchContent['/line-graph-maker'].questions) {
      expect(await screen.findByRole('heading', { level: 2, name: question }, { timeout: 3000 })).toBeInTheDocument();
    }
  });
});
