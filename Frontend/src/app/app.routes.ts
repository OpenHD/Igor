// src/app/app.routes.ts
import { Routes } from '@angular/router';
import { ImageManagementComponent } from './image-management/image-management.component';
import { OsCategoryManagementComponent } from './os-category-management/os-category-management.component';
import { ListManagementComponent } from './list-management/list-management.component';
import { UserManagementComponent } from './user-management/user-management.component';
import { LoginComponent } from './login/login.component';
import { SnakeGameComponent } from './snake-game/snake-game.component';
import { GraphqlGuard } from './guards/graphql.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent },
  // For testers and the team. On a development server with example data, see tester-live.ts
  { path: 'test', loadChildren: () => import('./tester/tester.routes').then(m => m.testerRoutes) },
  {
    path: '',
    canActivate: [GraphqlGuard],
    children: [
      { path: '', redirectTo: '/images', pathMatch: 'full' },
      { path: 'images', component: ImageManagementComponent },
      { path: 'categories', component: OsCategoryManagementComponent },
      { path: 'lists', component: ListManagementComponent },
      { path: 'users', component: UserManagementComponent },
      { path: 'stats', loadComponent: () => import('./stats/stats.component').then(m => m.StatsComponent) },
      { path: 'releases', loadComponent: () => import('./release-management/release-management.component').then(m => m.ReleaseManagementComponent) },
      // Weitere geschützte Routen hier …
    ]
  },
  // 404 Snake Game - muss am Ende stehen
  { path: '**', component: SnakeGameComponent }
];
