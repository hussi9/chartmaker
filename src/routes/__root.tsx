import { createRootRoute, Link, Outlet, redirect, useLocation } from '@tanstack/react-router';
import { legacyHashRedirect } from '../lib/legacyLink';
import { Shell } from '../components/shell/Shell';
import { boot } from '../lib/boot';
import { isPublishedRoute, routeMetadata, type PublishedRoute } from '../lib/routeMetadata';

const toolRoutes = (Object.keys(routeMetadata) as PublishedRoute[]).filter((path) => path !== '/');

function SiteFooter() {
  const path = useLocation({ select: (location) => location.pathname.replace(/\/$/, '') });
  return (
    <footer className="cg-page">
      {isPublishedRoute(path) && path !== '/' && (
        <nav className="cg-landing-related" aria-label="Other chart tools">
          <span className="cg-lbl">Related tools</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {toolRoutes.filter((tool) => tool !== path).map((tool) => (
              <Link key={tool} to={tool} className="cg-linkbtn">{routeMetadata[tool].heading} →</Link>
            ))}
          </div>
        </nav>
      )}
      <a href="/blog" className="cg-linkbtn">Blog</a>
    </footer>
  );
}

export const Route = createRootRoute({
  beforeLoad: ({ location }) => {
    const legacy = legacyHashRedirect(location);
    if (legacy) throw redirect(legacy as never);
    return boot();
  },
  component: () => (
    <Shell>
      <Outlet />
      <SiteFooter />
    </Shell>
  ),
});
