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
import { AdminCatalog } from './admin/admin-catalog';
import { AdminCategories } from './admin/admin-categories';
import { AdminDevices } from './admin/admin-devices';
import { AdminApps } from './admin/admin-apps';
import { AdminRules } from './admin/admin-rules';
import { AdminStorage } from './admin/admin-storage';
import { AdminGithub } from './admin/admin-github';
import { AdminImageEdit } from './admin/admin-image-edit';
import { AdminImages } from './admin/admin-images';
import { AdminLists } from './admin/admin-lists';
import { AdminLogin } from './admin/admin-login';
import { adminGuard, usersGuard } from './admin/admin-store';
import { AdminUsers } from './admin/admin-users';
import { AdminReleases } from './admin/admin-releases';
import { AdminRelease } from './admin/admin-release';
import { AdminCi } from './admin/admin-ci';
import { AdminLines } from './admin/admin-lines';
import { AdminStats } from './admin/admin-stats';
import { TeamRelease } from './team/team-release';
import { TeamTasks } from './team/team-tasks';
import { TeamValues } from './team/team-values';
import { joinedGuard, namedGuard, newGuestGuard, startGuard, teamGuard } from './tester-store';
import { TeamTesters } from './team/team-testers';

export const testerRoutes: Routes = [{
  path: '', title: 'OpenHD Test', component: TesterShell, canActivate: [startGuard], children: [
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
    // For developers, with a real Igor only for admins.
    { path: 'team', pathMatch: 'full', redirectTo: 'team/problems' },
    { path: 'team/testers', component: TeamTesters, canActivate: [teamGuard] },
    { path: 'team/problems', component: TeamProblems, canActivate: [teamGuard] },
    { path: 'team/problems/new', component: TeamProblemEdit, canActivate: [teamGuard] },
    { path: 'team/problems/:id/edit', component: TeamProblemEdit, canActivate: [teamGuard] },
    { path: 'team/problems/:id', component: TeamProblems, canActivate: [teamGuard] },
    { path: 'team/tasks', component: TeamTasks, canActivate: [teamGuard] },
    { path: 'team/release', component: TeamRelease, canActivate: [teamGuard] },
    { path: 'team/values', component: TeamValues, canActivate: [teamGuard] },
    // What Igor manages: the catalog with devices, storage and rules; releases, statistics, users; the older images, categories and lists.
    { path: 'admin', pathMatch: 'full', redirectTo: 'admin/catalog' },
    { path: 'admin/catalog', component: AdminCatalog, canActivate: [adminGuard] },
    { path: 'admin/devices', component: AdminDevices, canActivate: [adminGuard] },
    { path: 'admin/apps', component: AdminApps, canActivate: [adminGuard] },
    { path: 'admin/storage', component: AdminStorage, canActivate: [adminGuard] },
    { path: 'admin/rules', component: AdminRules, canActivate: [adminGuard] },
    { path: 'admin/github', component: AdminGithub, canActivate: [adminGuard] },
    { path: 'admin/login', component: AdminLogin },
    { path: 'admin/images', component: AdminImages, canActivate: [adminGuard] },
    { path: 'admin/images/new', component: AdminImageEdit, canActivate: [adminGuard] },
    { path: 'admin/images/:id', component: AdminImageEdit, canActivate: [adminGuard] },
    { path: 'admin/categories', component: AdminCategories, canActivate: [adminGuard] },
    { path: 'admin/lists', component: AdminLists, canActivate: [adminGuard] },
    { path: 'admin/users', component: AdminUsers, canActivate: [adminGuard, usersGuard] },
    { path: 'admin/releases', component: AdminReleases, canActivate: [adminGuard] },
    { path: 'admin/releases/:id', component: AdminRelease, canActivate: [adminGuard] },
    { path: 'admin/lines', component: AdminLines, canActivate: [adminGuard] },
    { path: 'admin/lines/:id', component: AdminLines, canActivate: [adminGuard] },
    { path: 'admin/ci', component: AdminCi, canActivate: [adminGuard] },
    { path: 'admin/stats', component: AdminStats, canActivate: [adminGuard] },
    { path: '**', redirectTo: '' },
  ],
}];
