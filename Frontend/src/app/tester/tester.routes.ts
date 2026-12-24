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
import { AdminIntegrations } from './admin/admin-integrations';
import { AdminIntegrationRepo } from './admin/admin-integration-repo';
import { AdminLines } from './admin/admin-lines';
import { AdminStats } from './admin/admin-stats';
import { TeamOverview } from './team/team-overview';
import { TeamTests } from './team/team-tests';
import { MOVED } from './tester-places';
import { TeamTasks } from './team/team-tasks';
import { TeamValues } from './team/team-values';
import { joinedGuard, namedGuard, newGuestGuard, startGuard, teamGuard } from './tester-store';
import { TeamTesters } from './team/team-testers';
import { ModuleOffPage, moduleGuard } from './modules';
import { AdminModules } from './admin/admin-modules';
import { TeamReports } from './team/team-reports';
import { FlowReleases } from './flow/flow-releases';
import { FlowRelease } from './flow/flow-release';
import { FlowRuns } from './flow/flow-runs';
import { FlowRetention } from './flow/flow-retention';

export const testerRoutes: Routes = [{
  path: '', title: 'OpenHD Test', component: TesterShell, canActivate: [startGuard], children: [
    { path: '', pathMatch: 'full', component: TesterHome, canActivate: [moduleGuard('tester'), joinedGuard] },
    { path: 'join', component: TesterJoin, canActivate: [moduleGuard('tester'), newGuestGuard] },
    { path: 'join/:code', component: TesterJoin, canActivate: [moduleGuard('tester'), newGuestGuard] },
    { path: 'setups', component: TesterSetups, canActivate: [moduleGuard('tester'), joinedGuard] },
    { path: 'setups/:id', component: TesterSetupEdit, canActivate: [moduleGuard('tester'), namedGuard] },
    { path: 'problems', component: TesterProblems, canActivate: [moduleGuard('tester'), joinedGuard] },
    { path: 'problems/new', component: TesterProblem, canActivate: [moduleGuard('tester'), joinedGuard] },
    { path: 'problems/:id/edit', component: TesterProblem, canActivate: [moduleGuard('tester'), joinedGuard] },
    { path: 'problems/:id', component: TesterThread, canActivate: [moduleGuard('tester'), joinedGuard] },
    { path: 'measure', component: TesterMeasure, canActivate: [moduleGuard('tester'), joinedGuard] },
    // The team: by things, like GitHub
    { path: 'team', pathMatch: 'full', component: TeamOverview, canActivate: [teamGuard] },
    // Releases with their stages, runs apart from them; every single version (and the apps) under versions
    { path: 'team/releases', component: FlowReleases, canActivate: [adminGuard] },
    { path: 'team/releases/runs', component: FlowRuns, canActivate: [adminGuard] },
    { path: 'team/releases/retention', redirectTo: 'admin/retention/builds' },
    { path: 'team/releases/:id', component: AdminRelease, canActivate: [adminGuard] },
    { path: 'team/targets/:id', component: FlowRelease, canActivate: [adminGuard] },
    { path: 'team/versions', component: AdminReleases, canActivate: [adminGuard] },
    // Preview of the new release flow (invented data)
    { path: 'team/next', redirectTo: 'team/releases' },
    { path: 'team/next/runs', redirectTo: 'team/releases/runs' },
    { path: 'team/next/retention', redirectTo: 'admin/retention/builds' },
    { path: 'team/next/r/:id', redirectTo: 'team/targets/:id' },
    { path: 'team/downloads', component: AdminCatalog, canActivate: [adminGuard] },
    { path: 'team/problems', component: TeamProblems, canActivate: [moduleGuard('tester'), teamGuard] },
    { path: 'team/problems/new', component: TeamProblemEdit, canActivate: [moduleGuard('tester'), teamGuard] },
    { path: 'team/problems/:id/edit', component: TeamProblemEdit, canActivate: [moduleGuard('tester'), teamGuard] },
    { path: 'team/problems/:id', component: TeamProblems, canActivate: [moduleGuard('tester'), teamGuard] },
    { path: 'team/reports', component: TeamReports, canActivate: [adminGuard] },
    { path: 'team/reports/:id', component: TeamReports, canActivate: [adminGuard] },
    { path: 'team/tests', component: TeamTests, canActivate: [moduleGuard('tester'), teamGuard], children: [
      { path: '', component: TeamTasks },
      { path: 'results', component: TeamValues },
    ] },
    { path: 'team/stats', component: AdminStats, canActivate: [adminGuard] },
    // Admin: what is set up once
    { path: 'admin', pathMatch: 'full', redirectTo: 'admin/devices' },
    { path: 'admin/devices', component: AdminDevices, canActivate: [adminGuard] },
    { path: 'admin/apps', component: AdminApps, canActivate: [adminGuard] },
    { path: 'admin/storage', component: AdminStorage, canActivate: [adminGuard] },
    { path: 'admin/lines', component: AdminLines, canActivate: [adminGuard] },
    { path: 'admin/lines/:id', component: AdminLines, canActivate: [adminGuard] },
    { path: 'admin/retention', component: AdminRules, canActivate: [adminGuard] },
    { path: 'admin/retention/builds', component: FlowRetention, canActivate: [adminGuard] },
    { path: 'admin/integrations', component: AdminIntegrations, canActivate: [adminGuard] },
    { path: 'admin/integrations/:repo', component: AdminIntegrationRepo, canActivate: [adminGuard] },
    { path: 'admin/ci', component: AdminCi, canActivate: [adminGuard] },
    { path: 'admin/testers', component: TeamTesters, canActivate: [moduleGuard('tester'), teamGuard] },
    { path: 'off', component: ModuleOffPage },
    { path: 'admin/modules', component: AdminModules, canActivate: [adminGuard, usersGuard] },
    { path: 'admin/users', component: AdminUsers, canActivate: [adminGuard, usersGuard] },
    { path: 'admin/github', component: AdminGithub, canActivate: [adminGuard] },
    { path: 'admin/images', component: AdminImages, canActivate: [adminGuard] },
    { path: 'admin/images/new', component: AdminImageEdit, canActivate: [adminGuard] },
    { path: 'admin/images/:id', component: AdminImageEdit, canActivate: [adminGuard] },
    { path: 'admin/categories', component: AdminCategories, canActivate: [adminGuard] },
    { path: 'admin/lists', component: AdminLists, canActivate: [adminGuard] },
    { path: 'admin/login', component: AdminLogin },
    // Old addresses
    ...MOVED.map(([from, to]) => ({ path: from, pathMatch: 'full' as const,
      redirectTo: (r: { params: Record<string, string>; queryParams: Record<string, string> }) => inject(Router).createUrlTree(['/test/' + to.replace(':id', r.params['id'] ?? '')], { queryParams: r.queryParams }) })),
    { path: '**', redirectTo: '' },
  ],
}];
