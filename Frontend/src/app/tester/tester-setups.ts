import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NEWEST, TesterStore } from './tester-store';
import { MODULES, SIDE_DEVICES, Side, Station, VERSIONS, stationText } from './tester-data';

@Component({
  selector: 'app-tester-setups',
  imports: [RouterLink],
  template: `
    <a class="t-back" [routerLink]="back"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</a>
    <main>
      <h1>{{ store.l('My setups', 'Meine Aufbauten') }}</h1>
      <div class="t-list">
        @for (x of store.s().setups; track x.id) {
          <div class="t-setup-row">
            <button type="button" class="t-row" [attr.aria-pressed]="x.id === store.setup().id" (click)="pick(x.id)">
              <span>{{ store.setupName(x) }}
                <small>{{ store.l('Air', 'Luft') }}: {{ text(store.parts(x).air) }}</small>
                <small>{{ store.l('Ground', 'Boden') }}: {{ text(store.parts(x).ground) }}</small></span>
              @if (x.id === store.setup().id) { <i class="bi bi-check-lg" aria-hidden="true"></i> }
            </button>
            <a class="t-icon" [routerLink]="['/test/setup', x.id]" [attr.aria-label]="store.l('Edit', 'Bearbeiten') + ': ' + store.setupName(x)"><i class="bi bi-pencil" aria-hidden="true"></i></a>
          </div>
        }
      </div>
      <a class="t-btn t-outline" routerLink="/test/setup/new"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.l('New setup', 'Neuer Aufbau') }}</a>
    </main>`,
})
export class TesterSetups {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly text = stationText;
  // Only known pages, never an address from the link itself.
  readonly back = ['/test/problem', '/test/measure'].find(p => p === inject(ActivatedRoute).snapshot.queryParamMap.get('back')) ?? '/test';
  pick(id: string): void { this.store.set({ active: id }); this.router.navigate([this.back]); }
}

@Component({
  selector: 'app-tester-setup-edit',
  imports: [RouterLink],
  template: `
    @if (store.s().setups.length) {
      <a class="t-back" routerLink="/test/setups"><i class="bi bi-arrow-left" aria-hidden="true"></i> {{ store.l('Back', 'Zurück') }}</a>
    }
    <main>
      <h1>{{ setup ? store.l('Edit setup', 'Aufbau bearbeiten') : store.s().setups.length ? store.l('New setup', 'Neuer Aufbau') : store.l('What are you testing with?', 'Womit testest du?') }}</h1>
      <form (submit)="save($event)">
        @for (side of sides; track side) {
          @let d = draft()[side];
          <fieldset>
            <legend>{{ side === 'air' ? store.l('In the air', 'In der Luft') : store.l('On the ground', 'Am Boden') }}</legend>
            @if (saved(side).length) {
              <p class="t-sub">{{ store.l('Your devices', 'Deine Geräte') }}</p>
              <div class="t-chips">
                @for (x of saved(side); track x.id) {
                  <button type="button" class="t-pick" [attr.aria-pressed]="x.id === d.id" (click)="reuse(side, x)">{{ text(x) }}</button>
                }
                @if (d.id) {
                  <button type="button" class="t-pick" (click)="clear(side)">+ {{ store.l('Other device', 'Anderes Gerät') }}</button>
                }
              </div>
              @if (!d.id) { <p class="t-sub">{{ store.l('Or a new one', 'Oder ein neues') }}</p> }
            }
            @if (!d.id) {
              <div class="t-chips">
                @for (x of devices[side]; track x) {
                  <button type="button" class="t-pick" [attr.aria-pressed]="x === d.device" (click)="patch(side, { device: x })">{{ x }}</button>
                }
              </div>
            }
            @if (shared(d).length) {
              <p class="t-quiet">{{ store.l('Changes also apply to', 'Änderungen gelten auch für') }}: {{ shared(d).join(', ') }}</p>
            }
            <details>
              <summary>{{ store.l('More details (optional)', 'Mehr Angaben (freiwillig)') }}</summary>
              <p class="t-sub">{{ store.l('Radio modules', 'Funkmodule') }}</p>
              <div class="t-chips">
                @for (m of d.modules; track $index) {
                  <button type="button" class="t-pick" aria-pressed="true" [attr.aria-label]="store.l('Remove', 'Entfernen') + ' ' + m" (click)="removeModule(side, $index)">{{ m }} <i class="bi bi-x-lg" aria-hidden="true"></i></button>
                }
                @for (m of modules; track m) {
                  <button type="button" class="t-pick" [attr.aria-label]="store.l('Add', 'Hinzufügen') + ' ' + m" (click)="patch(side, { modules: d.modules.concat(m) })">+ {{ m }}</button>
                }
              </div>
              @if (side === 'air') {
                <label>{{ store.l('Camera', 'Kamera') }}<input maxlength="40" [value]="d.camera" (input)="patch(side, { camera: $any($event.target).value })" /></label>
              }
              <label>{{ store.l('Installed version', 'Installierte Version') }}
                <select (change)="patch(side, { version: $any($event.target).value })">
                  @for (v of versions; track v.id) { <option [value]="v.id" [selected]="v.id === d.version">{{ store.t(v.label) }}</option> }
                </select></label>
            </details>
          </fieldset>
        }
        @if (store.s().setups.length) {
          <label for="t-setup">{{ store.l('Name (optional)', 'Name (freiwillig)') }}</label>
          <input id="t-setup" maxlength="30" [value]="name()" (input)="name.set($any($event.target).value)" [placeholder]="store.l('For example: Wing', 'Zum Beispiel: Flügel')" />
        }
        <button class="t-btn t-primary" type="submit" [disabled]="!ready()">{{ store.l('Save', 'Speichern') }}</button>
        @if (setup && store.s().setups.length > 1) {
          @if (sure()) {
            <button type="button" class="t-btn t-outline t-danger" (click)="remove()">{{ store.l('Really delete? Your feedback stays.', 'Wirklich löschen? Deine Meldungen bleiben.') }}</button>
          } @else {
            <button type="button" class="t-btn t-danger" style="background: none" (click)="sure.set(true)">{{ store.l('Delete setup', 'Aufbau löschen') }}</button>
          }
        }
      </form>
    </main>`,
})
export class TesterSetupEdit {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly sides: Side[] = ['air', 'ground'];
  readonly devices = SIDE_DEVICES;
  readonly modules = MODULES;
  readonly versions = VERSIONS;
  readonly text = stationText;
  readonly setup = this.store.s().setups.find(x => x.id === inject(ActivatedRoute).snapshot.paramMap.get('id'));
  readonly name = signal(this.setup?.name ?? '');
  readonly sure = signal(false);
  readonly draft = signal<Record<Side, Station>>(this.setup ? { ...this.store.parts(this.setup) } : { air: this.blank('air'), ground: this.blank('ground') });
  readonly ready = computed(() => !!this.draft().air.device && !!this.draft().ground.device);

  private blank(side: Side): Station { return { id: '', side, device: '', modules: [], camera: '', version: NEWEST }; }
  saved(side: Side): Station[] { return this.store.s().stations.filter(x => x.side === side); }
  shared(d: Station): string[] { return d.id ? this.store.sharedWith(d.id, this.setup?.id ?? '').map(x => this.store.setupName(x)) : []; }
  patch(side: Side, change: Partial<Station>): void { this.draft.update(d => ({ ...d, [side]: { ...d[side], ...change } })); }
  reuse(side: Side, station: Station): void { this.patch(side, { ...station }); }
  clear(side: Side): void { this.draft.update(d => ({ ...d, [side]: this.blank(side) })); }
  removeModule(side: Side, index: number): void { this.patch(side, { modules: this.draft()[side].modules.filter((_, i) => i !== index) }); }
  save(event: Event): void {
    event.preventDefault();
    if (!this.ready()) return;
    this.store.saveSetup(this.setup?.id ?? '', this.name().trim(), this.draft().air, this.draft().ground);
    this.router.navigate(['/test']);
  }
  remove(): void { this.store.removeSetup(this.setup!.id); this.router.navigate(['/test/setups']); }
}
