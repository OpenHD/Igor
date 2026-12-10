import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { BENCHMARKS, DEVICES, VERSIONS } from '../tester-data';
import { TesterStore } from '../tester-store';
import { newId } from '../tester-sync';

/** Ask testers with certain devices to try or measure something. */
@Component({
  selector: 'app-team-tasks',
  template: `
    <main class="t-tasks">
      <section class="t-card">
        <h2>{{ store.l('New request', 'Neuer Auftrag') }}</h2>
        <form (submit)="add($event)">
          <div class="t-chips">@for (k of kinds(); track k.id) { <button type="button" class="t-pick" [attr.aria-pressed]="kind() === k.id" (click)="kind.set(k.id)"><i class="bi {{ k.icon }}" aria-hidden="true"></i> {{ k.label }}</button> }</div>
          <label>{{ store.l('What should they do?', 'Was sollen sie tun?') }}<input maxlength="120" [value]="text()" (input)="text.set($any($event.target).value)" [placeholder]="kind() === 'try' ? store.l('One sentence', 'Ein Satz') : store.t(bench()!.hint)" /></label>
          <fieldset><legend class="t-label">{{ store.l('For which devices?', 'Für welche Geräte?') }}</legend>
            <div class="t-chips">@for (d of devices; track d) { <button type="button" class="t-pick" [attr.aria-pressed]="chosen().includes(d)" (click)="toggle(d)">{{ d }}</button> }</div></fieldset>
          <label>{{ store.l('From version', 'Ab Version') }}<select (change)="version.set($any($event.target).value)">@for (v of versions; track v.id) { <option [value]="v.id">{{ store.t(v.label) }}</option> }</select></label>
          <button class="t-btn t-primary" type="submit" [disabled]="!ready()">{{ store.l('Send to testers', 'An Tester schicken') }}</button>
        </form>
      </section>
      <section class="t-tasklist">
        <h2>{{ store.l('Running', 'Laufend') }}</h2>
        @for (x of store.tasks(); track x.id) {
          @let r = store.taskResults(x.id);
          <article class="t-card">
            <div class="t-taskhead"><div><h3>{{ store.t(x.text) }}</h3><small>{{ x.devices.join(', ') }} · {{ store.versionName(x.version) }}</small></div>
              <button type="button" class="t-btn t-second" (click)="store.set({ closedTasks: store.s().closedTasks.concat(x.id) })">{{ store.l('Finish', 'Beenden') }}</button></div>
            @if (x.kind === 'try') {
              <p><b class="t-yes">{{ count(r, 'yes') }} {{ store.l('works', 'klappt') }}</b> · <b class="t-no">{{ count(r, 'no') }} {{ store.l('does not', 'klappt nicht') }}</b></p>
              @if (r.length) { <details><summary>{{ store.l('Details', 'Einzelheiten') }}</summary><ul class="t-rows">@for (a of r; track $index) { <li class="t-result1"><b [class.t-yes]="a.value === 'yes'" [class.t-no]="a.value === 'no'">{{ a.value === 'yes' ? store.l('Works', 'Klappt') : store.l('Does not', 'Klappt nicht') }}</b> {{ a.text }}<small>{{ a.used }}</small></li> }</ul></details> }
            } @else { <p class="t-quiet">{{ store.l('Values appear under Results.', 'Werte erscheinen unter Messwerte.') }}</p> }
          </article>
        } @empty { <p class="t-quiet">{{ store.l('No running requests.', 'Keine laufenden Aufträge.') }}</p> }
      </section>
    </main>`,
})
export class TeamTasks {
  readonly store = inject(TesterStore);
  readonly devices = DEVICES; readonly versions = VERSIONS;
  readonly kinds = computed(() => [{ id: 'try', icon: 'bi-crosshair', label: this.store.l('Try something', 'Ausprobieren') }, ...BENCHMARKS.map(b => ({ id: b.id, icon: b.icon, label: this.store.t(b.label) }))]);
  readonly kind = signal('try'); readonly text = signal(''); readonly version = signal(VERSIONS[0].id);
  readonly chosen = signal<string[]>(DEVICES.filter(d => d === inject(ActivatedRoute).snapshot.queryParamMap.get('device')));
  readonly bench = computed(() => BENCHMARKS.find(b => b.id === this.kind()));
  readonly ready = computed(() => !!this.chosen().length && (!!this.text().trim() || this.kind() !== 'try'));
  toggle(d: string): void { this.chosen.update(c => c.includes(d) ? c.filter(x => x !== d) : [...c, d]); }
  count(r: { value: string }[], v: string): number { return r.filter(x => x.value === v).length; }
  add(event: Event): void {
    event.preventDefault();
    if (!this.ready()) return;
    const own = this.text().trim(), b = this.bench();
    const text = own || !b ? { en: own, de: own } : { en: `Measure: ${b.label.en}`, de: `Messen: ${b.label.de}` };
    this.store.set({ tasks: [{ id: newId('k'), kind: this.kind(), version: this.version(), devices: this.chosen(), text }, ...this.store.s().tasks] });
    this.text.set(''); this.chosen.set([]);
  }
}
