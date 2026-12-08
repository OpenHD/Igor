import { Routes } from '@angular/router';
import { TesterShell } from './tester-shell';
import { TesterJoin } from './tester-join';
import { TesterSetups } from './tester-setups';
import { TesterSetupEdit } from './tester-setup-edit';
import { TesterHome } from './tester-home';
import { TesterProblem } from './tester-problem';
import { TesterThread } from './tester-thread';
import { TesterMeasure } from './tester-measure';
import { joinedGuard, namedGuard, newGuestGuard } from './tester-store';

export const testerRoutes: Routes = [{
  path: '', component: TesterShell, children: [
    { path: '', pathMatch: 'full', component: TesterHome, canActivate: [joinedGuard] },
    { path: 'join', component: TesterJoin, canActivate: [newGuestGuard] },
    { path: 'join/:code', component: TesterJoin, canActivate: [newGuestGuard] },
    { path: 'setups', component: TesterSetups, canActivate: [joinedGuard] },
    { path: 'setups/:id', component: TesterSetupEdit, canActivate: [namedGuard] },
    { path: 'problem', component: TesterProblem, canActivate: [joinedGuard] },
    { path: 'problems/:id', component: TesterThread, canActivate: [joinedGuard] },
    { path: 'measure', component: TesterMeasure, canActivate: [joinedGuard] },
    { path: '**', redirectTo: '' },
  ],
}];
