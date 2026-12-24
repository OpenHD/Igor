import { Component, DestroyRef, inject, input } from '@angular/core';
import { ReleasesNav, RetentionNav } from '../admin/releases-nav';
import { IMAGES } from '../admin/release-store';
import { FlowStore } from './flow-store';

/** Above every page of the release flow: the tabs of releases; loads Igor's data, and again now and then while something builds. */
@Component({
  selector: 'app-flow-nav',
  imports: [ReleasesNav, RetentionNav],
  template: `@if (view() === 'retention') { <app-retention-nav view="builds" /> } @else { <app-releases-nav [view]="$any(view())" [product]="product()" /> }`,
  styles: [`:host { display: block; min-width: 0; }`],
})
export class FlowNav {
  readonly f = inject(FlowStore);
  readonly view = input<'releases' | 'runs' | 'retention'>('releases');
  readonly product = input<string>(IMAGES);
  constructor() {
    void this.f.load();
    // A stage just cut has no run until GitHub reports it
    const building = () => this.f.runs().some(r => r.status === 'running' || r.status === 'queued') || this.f.stages().some(s => s.state === 'building' || s.state === 'ready');
    const timer = setInterval(() => { if (building() && !document.hidden) void this.f.load(); }, 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
