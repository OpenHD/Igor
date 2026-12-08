import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // The mockup keeps its state in the browser
  { path: 'test', renderMode: RenderMode.Client },
  { path: 'test/**', renderMode: RenderMode.Client },
  // The login is only known in the browser: rendered on the server, these always redirect to /login
  ...['', 'images', 'categories', 'lists', 'users', 'releases', 'stats'].map((path): ServerRoute => ({ path, renderMode: RenderMode.Client })),
  {
    path: '**',
    renderMode: RenderMode.Server
  }
];
