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
    // A stage just cut has no run until GitHub reports it
    const building = () => this.f.runs().some(r => r.status === 'running' || r.status === 'queued') || this.f.stages().some(s => s.state === 'building');
    const timer = setInterval(() => { if (building() && !document.hidden) void this.f.load(); }, 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
