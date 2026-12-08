import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // The mockup keeps its state in the browser
  { path: 'test', renderMode: RenderMode.Client },
  { path: 'test/**', renderMode: RenderMode.Client },
  {
    path: '**',
    renderMode: RenderMode.Server
  }
];
