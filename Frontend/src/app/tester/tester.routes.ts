import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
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
import { TeamOverview } from './team/team-overview';
import { TeamTests } from './team/team-tests';
import { TeamSettings, firstSetting } from './team/team-settings';
import { MOVED } from './tester-places';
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
    // The workspace of the team and the people who run Igor: by things, like GitHub; what is set up once is under settings.
    { path: 'team', pathMatch: 'full', component: TeamOverview, canActivate: [teamGuard] },
    { path: 'team/releases', component: AdminReleases, canActivate: [adminGuard] },
    { path: 'team/releases/:id', component: AdminRelease, canActivate: [adminGuard] },
    { path: 'team/lines', component: AdminLines, canActivate: [adminGuard] },
    { path: 'team/lines/:id', component: AdminLines, canActivate: [adminGuard] },
    { path: 'team/downloads', component: AdminCatalog, canActivate: [adminGuard] },
    { path: 'team/problems', component: TeamProblems, canActivate: [teamGuard] },
    { path: 'team/problems/new', component: TeamProblemEdit, canActivate: [teamGuard] },
    { path: 'team/problems/:id/edit', component: TeamProblemEdit, canActivate: [teamGuard] },
    { path: 'team/problems/:id', component: TeamProblems, canActivate: [teamGuard] },
    { path: 'team/tests', component: TeamTests, canActivate: [teamGuard], children: [
      { path: '', component: TeamTasks },
      { path: 'results', component: TeamValues },
    ] },
    { path: 'team/stats', component: AdminStats, canActivate: [adminGuard] },
    { path: 'team/settings', component: TeamSettings, canActivate: [teamGuard], children: [
      { path: '', pathMatch: 'full', canActivate: [firstSetting], children: [] },
      { path: 'devices', component: AdminDevices, canActivate: [adminGuard] },
      { path: 'apps', component: AdminApps, canActivate: [adminGuard] },
      { path: 'storage', component: AdminStorage, canActivate: [adminGuard] },
      { path: 'retention', component: AdminRules, canActivate: [adminGuard] },
      { path: 'ci', component: AdminCi, canActivate: [adminGuard] },
      { path: 'testers', component: TeamTesters },
      { path: 'users', component: AdminUsers, canActivate: [adminGuard, usersGuard] },
      { path: 'github', component: AdminGithub, canActivate: [adminGuard] },
      { path: 'images', component: AdminImages, canActivate: [adminGuard] },
      { path: 'images/new', component: AdminImageEdit, canActivate: [adminGuard] },
      { path: 'images/:id', component: AdminImageEdit, canActivate: [adminGuard] },
      { path: 'categories', component: AdminCategories, canActivate: [adminGuard] },
      { path: 'lists', component: AdminLists, canActivate: [adminGuard] },
    ] },
    { path: 'admin/login', component: AdminLogin },
    // Old addresses
    ...MOVED.map(([from, to]) => ({ path: from, pathMatch: 'full' as const,
      redirectTo: (r: { params: Record<string, string>; queryParams: Record<string, string> }) => inject(Router).createUrlTree(['/test/' + to.replace(':id', r.params['id'] ?? '')], { queryParams: r.queryParams }) })),
    { path: '**', redirectTo: '' },
  ],
}];
