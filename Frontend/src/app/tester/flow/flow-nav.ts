import { Component, DestroyRef, inject, input } from '@angular/core';
import { ReleasesNav } from '../admin/releases-nav';
import { FlowStore } from './flow-store';

/** Above every page of the release flow: the tabs of releases; loads Igor's data, and again now and then while something builds. */
@Component({
  selector: 'app-flow-nav',
  imports: [ReleasesNav],
  template: `<app-releases-nav [view]="view()" />`,
  styles: [`:host { display: block; min-width: 0; }`],
})
export class FlowNav {
  readonly f = inject(FlowStore);
  readonly view = input<'releases' | 'runs' | 'retention'>('releases');
  constructor() {
    void this.f.load();
    const timer = setInterval(() => { if (this.f.runs().some(r => r.status === 'running' || r.status === 'queued') && !document.hidden) void this.f.load(); }, 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
