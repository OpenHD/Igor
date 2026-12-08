import { Routes } from '@angular/router';
import { TesterShell } from './tester-shell';
import { TesterJoin } from './tester-join';
import { TesterSetups, TesterSetupEdit } from './tester-setups';
import { TesterHome } from './tester-home';
import { TesterProblem } from './tester-problem';
import { TesterMeasure } from './tester-measure';
import { joinedGuard, namedGuard, newGuestGuard } from './tester-store';

export const testerRoutes: Routes = [{
  path: '', component: TesterShell, children: [
    { path: '', pathMatch: 'full', component: TesterHome, canActivate: [joinedGuard] },
    { path: 'join', component: TesterJoin, canActivate: [newGuestGuard] },
    { path: 'join/:code', component: TesterJoin, canActivate: [newGuestGuard] },
    { path: 'setups', component: TesterSetups, canActivate: [joinedGuard] },
    { path: 'setup/:id', component: TesterSetupEdit, canActivate: [namedGuard] },
    { path: 'problem', component: TesterProblem, canActivate: [joinedGuard] },
    { path: 'measure', component: TesterMeasure, canActivate: [joinedGuard] },
    { path: '**', redirectTo: '' },
  ],
}];
