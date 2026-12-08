import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterSpecs } from './tester-specs';
import { TesterStore } from './tester-store';
import { BUILT_IN, CAMERAS, MODULES, NONE, PICTURES, SIDE_DEVICES, Side, Station, UNKNOWN, VERSIONS } from './tester-data';

@Component({
  selector: 'app-tester-setups',
  imports: [RouterLink, TesterSpecs],
  template: `
    <main>
      <div class="t-head"><h1>{{ store.l('My setups', 'Meine Aufbauten') }}</h1>
        <a class="t-btn t-primary" routerLink="/test/setups/new"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ store.l('New setup', 'Neuer Aufbau') }}</a></div>
      <div class="t-cards">
        @for (x of store.s().setups; track x.id) {
          <article class="t-card" [class.on]="x.id === store.setup().id">
            <app-tester-specs [u]="store.parts(x)" [title]="store.setupName(x)" />
            <div class="t-cardfoot">
              <button type="button" class="t-btn" [class.t-primary]="x.id !== store.setup().id" [class.t-second]="x.id === store.setup().id" [attr.aria-pressed]="x.id === store.setup().id" [attr.aria-label]="store.l('Use', 'Benutzen') + ': ' + store.setupName(x)" (click)="pick(x.id)">
                @if (x.id === store.setup().id) { <i class="bi bi-check-lg" aria-hidden="true"></i> {{ store.l('In use', 'In Benutzung') }} } @else { {{ store.l('Use', 'Benutzen') }} }</button>
              <a class="t-btn t-second" [routerLink]="['/test/setups', x.id]" [attr.aria-label]="store.l('Edit', 'Bearbeiten') + ': ' + store.setupName(x)"><i class="bi bi-pencil" aria-hidden="true"></i> {{ store.l('Edit', 'Bearbeiten') }}</a>
            </div>
          </article>
        }
      </div>
    </main>`,
})
export class TesterSetups {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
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
      <form class="t-edit" (submit)="save($event)">
        <div class="t-sides">
        @for (side of sides; track side) {
          @let d = draft()[side];
          <fieldset class="t-card">
            <legend>{{ side === 'air' ? store.l('In the air', 'In der Luft') : store.l('On the ground', 'Am Boden') }}</legend>
            @if (saved(side).length) {
              <div class="t-field"><span>{{ store.l('Your devices', 'Deine Geräte') }}</span>
              <div class="t-chips">
                @for (x of saved(side); track x.id) {
                  <button type="button" class="t-pick" [attr.aria-pressed]="x.id === d.id" (click)="reuse(side, x)">{{ store.station(x) }}</button>
                }
                @if (d.id) { <button type="button" class="t-pick" (click)="clear(side)">+ {{ store.l('Other device', 'Anderes Gerät') }}</button> }
              </div></div>
            }
            @if (!d.id) {
              <div class="t-field"><span>{{ saved(side).length ? store.l('Or a new one', 'Oder ein neues') : store.l('Device', 'Gerät') }}</span>
              <div class="t-chips">
                @for (x of devices[side]; track x) {
                  <button type="button" class="t-pick" [attr.aria-pressed]="x === d.device" (click)="device(side, x)">{{ x }}</button>
                }
              </div></div>
            }
            @if (d.device) {
              @if (shared(d).length) {
                <p class="t-quiet">{{ store.l('Changes also apply to', 'Änderungen gelten auch für') }}: {{ shared(d).join(', ') }}</p>
              }
              <div class="t-grid2">
                <div class="t-field"><label [attr.for]="side + '-mod'">{{ store.l('Radio module', 'Funkmodul') }}</label>
                  @if (d.modules.length) {
                    <div class="t-chips">
                      @for (m of d.modules; track $index) {
                        <button type="button" class="t-pick" aria-pressed="true" [attr.aria-label]="store.l('Remove', 'Entfernen') + ' ' + store.word(m)" (click)="removeModule(side, $index)">{{ store.word(m) }} <i class="bi bi-x-lg" aria-hidden="true"></i></button>
                      }
                    </div>
                  }
                  @if (!d.modules.length || !special(d.modules[0])) {
                    <select [id]="side + '-mod'" (change)="addModule(side, $any($event.target))">
                      <option value="">{{ d.modules.length ? store.l('Add another', 'Weiteres hinzufügen') : store.l('Please choose', 'Bitte wählen') }}</option>
                      @for (m of modules; track m) { <option [value]="m">{{ m }}</option> }
                      @if (!d.modules.length) { @for (m of specials; track m) { <option [value]="m">{{ store.word(m) }}</option> } }
                    </select>
                  }
                </div>
                @if (side === 'air') {
                  <div class="t-field"><label for="t-cam">{{ store.l('Camera', 'Kamera') }}</label>
                    <select id="t-cam" (change)="pickCamera($any($event.target).value)">
                      <option value="" [selected]="!d.camera && !otherCamera()" disabled>{{ store.l('Please choose', 'Bitte wählen') }}</option>
                      @for (c of cameras(); track c) { <option [value]="c" [selected]="!otherCamera() && c === d.camera">{{ c }}</option> }
                      <option value="other" [selected]="otherCamera()">{{ store.l('Another one', 'Eine andere') }}</option>
                      <option [value]="unknown" [selected]="d.camera === unknown">{{ store.word(unknown) }}</option>
                    </select>
                    @if (otherCamera()) { <input maxlength="40" [attr.aria-label]="store.l('Which camera?', 'Welche Kamera?')" [placeholder]="store.l('Which one?', 'Welche?')" [value]="d.camera" (input)="patch(side, { camera: $any($event.target).value })" /> }
                  </div>
                }
                <div class="t-field"><label [attr.for]="side + '-ver'">{{ store.l('Installed version', 'Installierte Version') }}</label>
                  <select [id]="side + '-ver'" (change)="patch(side, { version: $any($event.target).value })">
                    <option value="" [selected]="!d.version" disabled>{{ store.l('Please choose', 'Bitte wählen') }}</option>
                    @for (v of versions; track v.id) { <option [value]="v.id" [selected]="v.id === d.version">{{ store.t(v.label) }}</option> }
                    <option [value]="unknown" [selected]="d.version === unknown">{{ store.word(unknown) }}</option>
                  </select></div>
              </div>
              <div class="t-field"><span>{{ store.l('Picture', 'Bild') }}</span>
                <div class="t-pics">
                  @for (p of pictures[side]; track p) {
                    <button type="button" [attr.aria-pressed]="p === d.picture" [attr.aria-label]="store.l('Picture', 'Bild') + ' ' + ($index + 1)" (click)="patch(side, { picture: p })"><img [src]="'tester/' + p + '.webp'" alt="" /></button>
                  }
                </div></div>
            }
          </fieldset>
        }
        </div>
        <div class="t-actions">
        @if (store.s().setups.length) {
          <div class="t-field"><label for="t-setup">{{ store.l('Name (optional)', 'Name (freiwillig)') }}</label>
          <input id="t-setup" maxlength="30" [value]="name()" (input)="name.set($any($event.target).value)" [placeholder]="store.l('For example: Wing', 'Zum Beispiel: Flügel')" /></div>
        }
        <p class="t-quiet" aria-live="polite">{{ missing() }}</p>
        <button class="t-btn t-primary" type="submit" [disabled]="!!missing()">{{ store.l('Save', 'Speichern') }}</button>
        @if (setup && store.s().setups.length > 1) {
          @if (sure()) {
            <button type="button" class="t-btn t-outline t-danger" (click)="remove()">{{ store.l('Really delete? Your feedback stays.', 'Wirklich löschen? Deine Meldungen bleiben.') }}</button>
          } @else {
            <button type="button" class="t-btn t-danger" (click)="sure.set(true)">{{ store.l('Delete setup', 'Aufbau löschen') }}</button>
          }
        }
        </div>
      </form>
    </main>`,
})
export class TesterSetupEdit {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  readonly unknown = UNKNOWN;
  readonly specials = [BUILT_IN, NONE, UNKNOWN];
  readonly pictures = PICTURES;
  readonly sides: Side[] = ['air', 'ground'];
  readonly devices = SIDE_DEVICES;
  readonly modules = MODULES;
  readonly versions = VERSIONS;
  readonly setup = this.store.s().setups.find(x => x.id === inject(ActivatedRoute).snapshot.paramMap.get('id'));
  readonly name = signal(this.setup?.name ?? '');
  readonly sure = signal(false);
  readonly draft = signal<Record<Side, Station>>(this.setup ? { ...this.store.parts(this.setup) } : { air: this.blank('air'), ground: this.blank('ground') });
  readonly cameras = computed(() => CAMERAS[this.draft().air.device] ?? []);
  readonly otherCamera = signal(this.isOther(this.draft().air));
  /** What still has to be filled in, or ''. */
  readonly missing = computed(() => {
    for (const side of this.sides) {
      const d = this.draft()[side], l = this.store.l.bind(this.store);
      const what = !d.device ? l('device', 'Gerät') : !d.modules.length ? l('radio module', 'Funkmodul')
        : side === 'air' && !d.camera.trim() ? l('camera', 'Kamera') : !d.version ? l('version', 'Version') : '';
      if (what) return `${l('Still missing', 'Es fehlt noch')}: ${what} (${side === 'air' ? l('air', 'Luft') : l('ground', 'Boden')})`;
    }
    return '';
  });

  private blank(side: Side): Station { return { id: '', side, device: '', modules: [], camera: '', version: '', picture: PICTURES[side][0] }; }
  private isOther(x: Station): boolean { return !!x.camera && x.camera !== UNKNOWN && !(CAMERAS[x.device] ?? []).includes(x.camera); }
  special(m: string): boolean { return m === NONE || m === UNKNOWN; }
  device(side: Side, device: string): void {
    const picture = device === 'PC (x86)' ? 'station-rugged-laptop' : device === 'QOpenHD App' ? 'station-handheld-controller' : PICTURES[side][0];
    this.patch(side, { device, ...(side === 'air' ? { camera: '' } : { picture }) });
    if (side === 'air') this.otherCamera.set(false);
  }
  pickCamera(value: string): void {
    this.otherCamera.set(value === 'other');
    this.patch('air', { camera: value === 'other' ? '' : value });
  }
  addModule(side: Side, select: HTMLSelectElement): void {
    if (select.value) this.patch(side, { modules: [...this.draft()[side].modules, select.value] });
    select.value = '';
  }
  saved(side: Side): Station[] { return this.store.s().stations.filter(x => x.side === side); }
  shared(d: Station): string[] { return d.id ? this.store.sharedWith(d.id, this.setup?.id ?? '').map(x => this.store.setupName(x)) : []; }
  patch(side: Side, change: Partial<Station>): void { this.draft.update(d => ({ ...d, [side]: { ...d[side], ...change } })); }
  reuse(side: Side, station: Station): void {
    this.patch(side, { ...station });
    if (side === 'air') this.otherCamera.set(this.isOther(station));
  }
  clear(side: Side): void {
    this.draft.update(d => ({ ...d, [side]: this.blank(side) }));
    if (side === 'air') this.otherCamera.set(false);
  }
  removeModule(side: Side, index: number): void { this.patch(side, { modules: this.draft()[side].modules.filter((_, i) => i !== index) }); }
  save(event: Event): void {
    event.preventDefault();
    if (this.missing()) return;
    this.store.saveSetup(this.setup?.id ?? '', this.name().trim(), { ...this.draft().air, camera: this.draft().air.camera.trim() }, this.draft().ground);
    this.router.navigate(['/test']);
  }
  remove(): void { this.store.removeSetup(this.setup!.id); this.router.navigate(['/test/setups']); }
}
