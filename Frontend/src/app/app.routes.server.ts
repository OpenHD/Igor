import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // Tester and admin pages keep their state in the browser
  { path: 'test', renderMode: RenderMode.Client },
  { path: 'test/**', renderMode: RenderMode.Client },
  { path: 'apps/**', renderMode: RenderMode.Client },
  { path: 'report', renderMode: RenderMode.Client },
  { path: 'report/**', renderMode: RenderMode.Client },
  {
    path: '**',
    renderMode: RenderMode.Server
  }
];
