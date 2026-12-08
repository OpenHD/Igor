import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { VERSIONS, WORKS_NEEDED } from '../tester-data';
import { TesterStore } from '../tester-store';

/** Can this version go out? Device by device, and why not. */
@Component({
  selector: 'app-team-release',
  imports: [RouterLink],
  template: `
    <main>
      <header class="t-head"><h1>{{ store.l('Release', 'Freigabe') }}</h1>
        <div class="t-tabs" role="group" [attr.aria-label]="store.l('Version', 'Version')">@for (v of versions; track v.id) { <button type="button" [attr.aria-pressed]="version() === v.id" (click)="version.set(v.id); said.set(''); sure.set(false)">{{ store.t(v.label) }}</button> }</div></header>
      <section class="t-card t-gate" [class.ready]="ready() === rows().length">
        <div><strong>{{ ready() }}<small>/{{ rows().length }}</small></strong><span>{{ store.l('devices ready', 'Geräte bereit') }}</span></div>
        <div class="t-prog" aria-hidden="true">@for (r of rows(); track r.device) { <span [class.on]="$index < ready()"></span> }</div>
        <div class="t-gatebuttons">
          <button type="button" class="t-btn t-second" (click)="said.set(store.l('The build would start now.', 'Jetzt würde der Build starten.'))"><i class="bi bi-hammer" aria-hidden="true"></i> {{ store.l('New test build', 'Neuer Test-Build') }}</button>
          <button type="button" class="t-btn t-primary" [disabled]="ready() < rows().length || !!warning()" (click)="said.set(store.l('It would be released now.', 'Jetzt würde es freigegeben.'))"><i class="bi bi-rocket-takeoff" aria-hidden="true"></i> {{ store.l('Release as stable', 'Als stabil freigeben') }}</button>
        </div>
        <p class="t-note" aria-live="polite">{{ said() }}</p>
      </section>
      <div class="t-tablewrap t-card"><table class="t-matrix">
        <thead><tr><th>{{ store.l('Device', 'Gerät') }}</th><th>{{ store.l('Works', 'Läuft') }}</th><th>{{ store.l('Open', 'Offen') }}</th><th>Downloads</th><th>{{ store.l('State', 'Stand') }}</th><th></th></tr></thead>
        <tbody>@for (r of rows(); track r.device) {
          <tr><th scope="row">{{ r.device }}</th>
            <td><span class="t-prog" aria-hidden="true">@for (n of needed; track n) { <span [class.on]="n < r.works"></span> }</span> {{ r.works }}</td>
            <td>{{ r.open }}</td><td>{{ r.downloads }}</td>
            <td>@if (r.blockers.length) { <i class="bi bi-x-octagon t-no" aria-hidden="true"></i> @for (b of r.blockers; track b.id) { <a class="t-textlink" [routerLink]="['/test/team/problems', b.id]">{{ store.t(b.text) }}</a> } }
              @else if (r.ready) { <span class="t-yes"><i class="bi bi-check-lg" aria-hidden="true"></i> {{ store.l('Ready', 'Bereit') }}</span> }
              @else { <span class="t-wait"><i class="bi bi-hourglass-split" aria-hidden="true"></i> {{ r.missing }}× {{ store.l('“Works” missing', '„Läuft“ fehlt') }}</span> }</td>
            <td>@if (!r.ready && !r.blockers.length) { <a class="t-btn t-second" routerLink="/test/team/tasks" [queryParams]="{ device: r.device }">{{ store.l('Ask testers', 'Tester bitten') }}</a> }</td></tr>
        }</tbody></table></div>
      <section class="t-card t-warnbox" [class.active]="warning()">
        <h2><i class="bi bi-exclamation-octagon" aria-hidden="true"></i> {{ store.l('Flight warning', 'Flugwarnung') }}</h2>
        @if (warning(); as w) {
          <p>{{ w }}</p><button type="button" class="t-btn t-second" (click)="store.warn(version(), '')">{{ store.l('Lift the warning', 'Warnung aufheben') }}</button>
        } @else {
          <p class="t-quiet">{{ store.l('Everyone with this version sees it at once. It is no longer offered for download.', 'Alle mit dieser Version sehen sie sofort. Sie wird nicht mehr zum Download angeboten.') }}</p>
          <form class="t-inline" (submit)="warn($event, why.value)"><input #why maxlength="140" (input)="sure.set(false)" [attr.aria-label]="store.l('Why?', 'Warum?')" [placeholder]="store.l('Why? One sentence', 'Warum? Ein Satz')" /><button type="submit" class="t-btn t-second t-danger">{{ sure() ? store.l('Really warn everyone?', 'Wirklich alle warnen?') : store.l('Warn', 'Warnen') }}</button></form>
        }
      </section>
      <p class="t-quiet">{{ store.l('Example values', 'Beispielwerte') }}</p>
    </main>`,
})
export class TeamRelease {
  readonly store = inject(TesterStore);
  // The stable version is already out.
  readonly versions = VERSIONS.filter(v => v.id !== '2.6.4');
  readonly needed = Array.from({ length: WORKS_NEEDED }, (_, i) => i);
  readonly version = signal(VERSIONS[0].id); readonly said = signal(''); readonly sure = signal(false);
  readonly rows = computed(() => this.store.readiness(this.version()));
  readonly ready = computed(() => this.rows().filter(r => r.ready).length);
  readonly warning = computed(() => this.store.s().warnings[this.version()]);
  warn(event: Event, why: string): void {
    event.preventDefault();
    if (!why.trim()) return;
    if (!this.sure()) { this.sure.set(true); return; }
    this.store.warn(this.version(), why.trim());
    this.sure.set(false);
  }
}
