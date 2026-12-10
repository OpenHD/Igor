import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AREAS, Area, DEVICES, Detail, HARMS, Harm } from '../tester-data';
import { TesterDetails } from '../tester-details';
import { TesterStore } from '../tester-store';

/** The team writes down a problem itself, or tidies up a reported one. */
@Component({
  selector: 'app-team-problem-edit',
  imports: [RouterLink, TesterDetails],
  template: `
    <main class="t-write">
      @if (missing) { <p>{{ store.l('This problem no longer exists.', 'Dieses Problem gibt es nicht mehr.') }}</p> } @else {
      <form class="t-sheet" (submit)="save($event)">
        <label class="t-lead" for="t-title">{{ store.l('What happens?', 'Was passiert?') }}</label>
        <textarea id="t-title" rows="2" [value]="title()" (input)="title.set($any($event.target).value)"></textarea>
        <fieldset><legend>{{ store.l('Devices', 'Geräte') }}</legend>
          <div class="t-chips"><button type="button" class="t-pick" [attr.aria-pressed]="chosen().length === devices.length" (click)="chosen.set(chosen().length === devices.length ? [] : devices)">{{ store.l('All', 'Alle') }}</button>
            @for (x of devices; track x) { <button type="button" class="t-pick" [attr.aria-pressed]="chosen().includes(x)" (click)="chosen.set(toggle(chosen(), x))">{{ x }}</button> }</div></fieldset>
        <fieldset><legend>{{ store.l('Topics', 'Themen') }}</legend>
          <div class="t-chips">@for (a of areas; track a.id) { <button type="button" class="t-pick" [attr.aria-pressed]="topics().includes(a.id)" (click)="topics.set(toggle(topics(), a.id))"><i class="bi {{ a.icon }}" aria-hidden="true"></i> {{ store.t(a.label) }}</button> }</div></fieldset>
        <fieldset><legend>{{ store.l('How bad is it?', 'Wie schlimm ist es?') }}</legend>
          <div class="t-chips">@for (h of harms; track h.id) { <button type="button" class="t-pick" [class.danger]="h.id === 'flight'" [attr.aria-pressed]="harm() === h.id" (click)="setHarm(h.id)"><i class="bi {{ h.icon }}" aria-hidden="true"></i> {{ store.t(h.label) }}</button> }
            <button type="button" class="t-pick" [attr.aria-pressed]="block()" (click)="block.set(!block())">{{ store.l('Blocks release', 'Blockiert Freigabe') }}</button></div></fieldset>
        <fieldset><legend>{{ store.l('Say more', 'Mehr dazu') }}</legend><app-tester-details [(details)]="details" /></fieldset>
        <footer class="t-sendbar"><small>{{ store.l('Testers with these devices see it.', 'Tester mit diesen Geräten sehen es.') }}</small>
          <a class="t-btn t-second" [routerLink]="id ? ['/test/team/problems', id] : ['/test/team/problems']">{{ store.l('Cancel', 'Abbrechen') }}</a>
          <button type="submit" class="t-btn t-primary" [disabled]="!ready()">{{ store.l('Save', 'Speichern') }}</button></footer>
      </form> }
    </main>`,
})
export class TeamProblemEdit {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly devices = DEVICES; readonly areas = AREAS; readonly harms = HARMS;
  readonly id = this.store.resolve(inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '');
  private readonly p = this.store.all().find(x => x.id === this.id);
  readonly missing = !!this.id && !this.p;
  readonly title = signal(this.p ? this.store.t(this.p.text) : '');
  readonly chosen = signal<string[]>(this.p?.devices ?? []);
  readonly topics = signal<Area[]>(this.p ? this.store.areas(this.p) : []);
  readonly harm = signal<Harm | ''>(this.p?.harm || (this.p?.flight ? 'flight' : ''));
  readonly block = signal(!!this.p?.block);
  readonly details = signal<Detail[]>(this.p?.details ?? []);
  readonly ready = computed(() => !!this.title().trim() && !!this.chosen().length);
  toggle<T>(all: T[], x: T): T[] { return all.includes(x) ? all.filter(y => y !== x) : [...all, x]; }
  setHarm(h: Harm): void { this.harm.set(this.harm() === h ? '' : h); if (this.harm() === 'flight') this.block.set(true); }
  save(event: Event): void {
    event.preventDefault();
    if (!this.ready()) return;
    const title = this.title().trim(), areas: Area[] = this.topics().length ? this.topics() : ['other'];
    const data = { devices: this.chosen(), areas, harm: this.harm(), flight: this.harm() === 'flight', block: this.block(), details: this.details().filter(x => x.text.trim()) };
    // An unchanged title keeps its translation.
    if (this.p) this.store.team(this.id, { ...data, ...(title === this.store.t(this.p.text) ? {} : { title }) });
    const id = this.p ? this.id : this.store.addProblem({ ...data, area: areas[0], text: { en: title, de: title } });
    this.router.navigate(['/test/team/problems', id]);
  }
}
