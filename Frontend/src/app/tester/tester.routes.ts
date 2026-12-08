import { Routes } from '@angular/router';
import { TesterShell } from './tester-shell';
import { TesterJoin } from './tester-join';
import { TesterSetups } from './tester-setups';
import { TesterSetupEdit } from './tester-setup-edit';
import { TesterHome } from './tester-home';
import { TesterProblem } from './tester-problem';
import { TesterProblems } from './tester-problems';
import { TesterThread } from './tester-thread';
import { TesterMeasure } from './tester-measure';
import { TeamProblems } from './team/team-problems';
import { TeamProblemEdit } from './team/team-problem-edit';
import { AdminCategories } from './admin/admin-categories';
import { AdminImageEdit } from './admin/admin-image-edit';
import { AdminImages } from './admin/admin-images';
import { AdminLists } from './admin/admin-lists';
import { AdminLogin } from './admin/admin-login';
import { adminGuard, usersGuard } from './admin/admin-store';
import { AdminUsers } from './admin/admin-users';
import { TeamRelease } from './team/team-release';
import { TeamTasks } from './team/team-tasks';
import { TeamValues } from './team/team-values';
import { joinedGuard, namedGuard, newGuestGuard } from './tester-store';

export const testerRoutes: Routes = [{
  path: '', title: 'OpenHD Test', component: TesterShell, children: [
    { path: '', pathMatch: 'full', component: TesterHome, canActivate: [joinedGuard] },
    { path: 'join', component: TesterJoin, canActivate: [newGuestGuard] },
    { path: 'join/:code', component: TesterJoin, canActivate: [newGuestGuard] },
    { path: 'setups', component: TesterSetups, canActivate: [joinedGuard] },
    { path: 'setups/:id', component: TesterSetupEdit, canActivate: [namedGuard] },
    { path: 'problems', component: TesterProblems, canActivate: [joinedGuard] },
    { path: 'problems/new', component: TesterProblem, canActivate: [joinedGuard] },
    { path: 'problems/:id/edit', component: TesterProblem, canActivate: [joinedGuard] },
    { path: 'problems/:id', component: TesterThread, canActivate: [joinedGuard] },
    { path: 'measure', component: TesterMeasure, canActivate: [joinedGuard] },
    // For developers. In the real thing only for people with that role.
    { path: 'team', pathMatch: 'full', redirectTo: 'team/problems' },
    { path: 'team/problems', component: TeamProblems },
    { path: 'team/problems/new', component: TeamProblemEdit },
    { path: 'team/problems/:id/edit', component: TeamProblemEdit },
    { path: 'team/problems/:id', component: TeamProblems },
    { path: 'team/tasks', component: TeamTasks },
    { path: 'team/release', component: TeamRelease },
    { path: 'team/values', component: TeamValues },
    // What Igor can do today: images, categories, lists, users.
    { path: 'admin', pathMatch: 'full', redirectTo: 'admin/images' },
    { path: 'admin/login', component: AdminLogin },
    { path: 'admin/images', component: AdminImages, canActivate: [adminGuard] },
    { path: 'admin/images/new', component: AdminImageEdit, canActivate: [adminGuard] },
    { path: 'admin/images/:id', component: AdminImageEdit, canActivate: [adminGuard] },
    { path: 'admin/categories', component: AdminCategories, canActivate: [adminGuard] },
    { path: 'admin/lists', component: AdminLists, canActivate: [adminGuard] },
    { path: 'admin/users', component: AdminUsers, canActivate: [adminGuard, usersGuard] },
    { path: '**', redirectTo: '' },
  ],
}];
