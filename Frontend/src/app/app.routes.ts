// src/app/app.routes.ts
import { Routes } from '@angular/router';
import { SnakeGameComponent } from './snake-game/snake-game.component';

/** Addresses of the old admin pages, so that bookmarks keep working. */
const moved: Routes = Object.entries({ images: 'admin/images', categories: 'admin/categories', lists: 'admin/lists', users: 'admin/users',
  releases: 'team/releases', stats: 'team/stats', login: 'admin/login' }).map(([path, to]) => ({ path, redirectTo: `/test/${to}`, pathMatch: 'full' as const }));

export const routes: Routes = [
  // Testers, the team and the admins. On a development server with example data, see tester-live.ts
  { path: 'test', loadChildren: () => import('./tester/tester.routes').then(m => m.testerRoutes) },
  { path: '', redirectTo: '/test/team', pathMatch: 'full' },
  // Download page of an app; older ImageWriters open it when there is a new version
  { path: 'apps/:product', loadComponent: () => import('./apps/app-download').then(m => m.AppDownload) },
  // Diagnostic reports: their state for whoever sent one, and sending one by hand
  { path: 'report', loadComponent: () => import('./apps/report-page').then(m => m.ReportPage) },
  { path: 'report/:code', loadComponent: () => import('./apps/report-page').then(m => m.ReportPage) },
  ...moved,
  // 404 Snake Game - muss am Ende stehen
  { path: '**', component: SnakeGameComponent }
];
