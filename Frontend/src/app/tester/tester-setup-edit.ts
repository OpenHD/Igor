import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TesterStore } from './tester-store';
import { BUILT_IN, CAMERAS, MODULES, NONE, PARTS, PICTURES, SIDE_DEVICES, Side, Station, UNKNOWN, VERSIONS } from './tester-data';

type Kind = 'device' | 'module' | 'camera' | 'version' | 'part';
interface Active { side: Side; kind: Kind; index: number; }
interface Slot extends Active { icon: string; label: string; value: string; empty: boolean; locked: boolean; extra: boolean; }
interface Item { label: string; sub?: string; on: boolean; pick: () => void; }

/** Like an equipment screen in a game: pick a slot, then an item from the inventory. */
@Component({
  selector: 'app-tester-setup-edit',
  imports: [RouterLink],
  host: { '(document:keydown.escape)': 'active.set(null)' },
  template: `
    <main class="t-hangar" [class.complete]="!missing().length">
      <header class="t-hhead">
        @if (store.s().setups.length) { <a class="t-icon" routerLink="/test/setups" [attr.aria-label]="store.l('Back', 'Zurück')"><i class="bi bi-arrow-left" aria-hidden="true"></i></a> }
        <h1 [class.visually-hidden]="store.s().setups.length">{{ setup ? store.l('Edit setup', 'Aufbau bearbeiten') : store.s().setups.length ? store.l('New setup', 'Neuer Aufbau') : store.l('What are you testing with?', 'Womit testest du?') }}</h1>
        @if (store.s().setups.length) {
          <input class="t-callsign" maxlength="30" [attr.aria-label]="store.l('Name (optional)', 'Name (freiwillig)')" [value]="name()" (input)="name.set($any($event.target).value)" [placeholder]="store.l('Name your setup', 'Gib ihm einen Namen')" />
        }
        <div class="t-prog" role="img" [attr.aria-label]="done() + ' / 7'">@for (n of seven; track n) { <span [class.on]="n < done()"></span> }</div>
      </header>

      <div class="t-deck">
        @for (side of sides; track side) {
          @let d = draft()[side];
          <fieldset class="t-bay {{ side }}" [class.off]="!d.device" [class.ready]="!lacks(side).length">
            <legend>{{ sideName(side) }}</legend>
            <div class="t-stage">
              <button type="button" [attr.aria-label]="store.l('Previous picture', 'Voriges Bild')" (click)="turn(side, -1)"><i class="bi bi-chevron-left" aria-hidden="true"></i></button>
              <span class="t-ring" aria-hidden="true"></span>
              <img [src]="'tester/' + d.picture + '.webp'" alt="" />
              <button type="button" [attr.aria-label]="store.l('Next picture', 'Nächstes Bild')" (click)="turn(side, 1)"><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
            </div>
            <div class="t-slots">
              @for (x of slots(side); track x.kind + x.index) {
                <button type="button" class="t-slot" [class.empty]="x.empty && !x.locked" [class.extra]="x.extra" [class.sel]="isActive(x)" [disabled]="x.locked" (click)="open(x)"
                  [attr.aria-label]="x.label + ': ' + x.value">
                  <i class="bi {{ x.icon }}" aria-hidden="true"></i><span><small>{{ x.label }}</small>{{ x.value }}</span>
                </button>
              }
            </div>
            @if (shared(d).length) { <p class="t-quiet">{{ store.l('Changes also apply to', 'Änderungen gelten auch für') }}: {{ shared(d).join(', ') }}</p> }
          </fieldset>
        }

        <section class="t-inv" [class.open]="active()" [attr.aria-label]="store.l('Selection', 'Auswahl')">
          @if (active(); as a) {
            <div class="t-invhead"><h2 #head tabindex="-1">{{ title() }}<small>{{ sideName(a.side) }}</small></h2>
              <button type="button" class="t-icon" [attr.aria-label]="store.l('Close', 'Schließen')" (click)="active.set(null)"><i class="bi bi-x-lg" aria-hidden="true"></i></button></div>
            <div class="t-items">
              @for (g of groups(); track $index) {
                @if (g.title) { <h3>{{ g.title }}</h3> }
                @for (x of g.items; track x.label) {
                  <button type="button" class="t-item" [attr.aria-pressed]="x.on" (click)="x.pick()">{{ x.label }}@if (x.sub) { <small>{{ x.sub }}</small> }</button>
                }
              }
              @if (a.kind === 'part' && partKind()) {
                <form class="t-other" (submit)="savePart($event, part.value)">
                  <input #part maxlength="80" [attr.aria-label]="store.partName(partKind())" [placeholder]="store.partName(partKind()) + ': ' + store.l('which one?', 'welche?')" [value]="partText()" />
                  <button class="t-btn t-primary" type="submit">OK</button>
                </form>
              }
              @if (typing()) {
                <form class="t-other" (submit)="saveOther($event, other.value)">
                  <input #other maxlength="40" [attr.aria-label]="store.l('Which camera?', 'Welche Kamera?')" [placeholder]="store.l('Which one?', 'Welche?')" [value]="otherCamera()" />
                  <button class="t-btn t-primary" type="submit">OK</button>
                </form>
              }
            </div>
          } @else if (!missing().length) {
            <div class="t-go"><i class="bi bi-check2-circle" aria-hidden="true"></i><h2>{{ store.l('Ready', 'Bereit') }}</h2><p class="t-quiet">{{ store.l('Tap a slot to swap something.', 'Tippe auf ein Feld, um etwas zu tauschen.') }}</p></div>
          } @else {
            <div class="t-go"><button type="button" class="t-btn t-second" (click)="advance()">{{ store.l('Continue', 'Weiter') }}</button></div>
          }
        </section>
      </div>

      <div class="t-field t-notefield"><label for="t-note">{{ store.l('Notes (optional)', 'Anmerkungen (freiwillig)') }}</label>
        <textarea id="t-note" rows="2" maxlength="500" [value]="note()" (input)="note.set($any($event.target).value)" [placeholder]="store.l('Anything special about your setup? Other testers can read it.', 'Ist etwas besonders an deinem Aufbau? Andere Tester können es lesen.')"></textarea></div>

      <footer class="t-launch">
        @if (setup && store.s().setups.length > 1) {
          @if (sure()) {
            <button type="button" class="t-btn t-second t-danger" (click)="remove()">{{ store.l('Really delete? Your feedback stays.', 'Wirklich löschen? Deine Meldungen bleiben.') }}</button>
          } @else {
            <button type="button" class="t-btn t-danger" (click)="sure.set(true)">{{ store.l('Delete setup', 'Aufbau löschen') }}</button>
          }
        }
        <p class="t-quiet" aria-live="polite">{{ missingText() }}</p>
        <button type="button" class="t-btn t-primary t-save" [disabled]="missing().length > 0" (click)="save()">{{ store.l('Save', 'Speichern') }}</button>
      </footer>
    </main>`,
})
export class TesterSetupEdit {
  readonly store = inject(TesterStore);
  private readonly router = inject(Router);
  private readonly head = viewChild<ElementRef<HTMLElement>>('head');
  readonly sides: Side[] = ['air', 'ground'];
  readonly seven = [0, 1, 2, 3, 4, 5, 6];
  readonly setup = this.store.s().setups.find(x => x.id === inject(ActivatedRoute).snapshot.paramMap.get('id'));
  readonly name = signal(this.setup?.name ?? '');
  readonly note = signal(this.setup?.note ?? '');
  readonly partKind = signal('');
  readonly partText = computed(() => { const a = this.active(); return a?.kind === 'part' ? this.draft()[a.side].parts?.[a.index]?.text ?? '' : ''; });
  readonly sure = signal(false);
  readonly typing = signal(false);
  readonly draft = signal<Record<Side, Station>>(this.setup ? { ...this.store.parts(this.setup) } : { air: this.blank('air'), ground: this.blank('ground') });
  readonly active = signal<Active | null>(this.setup ? null : { side: 'air', kind: 'device', index: 0 });
  /** The slots that still have to be filled, in order. */
  readonly missing = computed<Active[]>(() => this.sides.flatMap(side => this.lacks(side).map(kind => ({ side, kind, index: 0 }))));
  readonly done = computed(() => 7 - this.missing().length);
  readonly missingText = computed(() => {
    const m = this.missing()[0];
    return m ? `${this.store.l('Still missing', 'Es fehlt noch')}: ${this.kindName(m.kind)} (${m.side === 'air' ? this.store.l('air', 'Luft') : this.store.l('ground', 'Boden')})` : '';
  });
  readonly title = computed(() => this.active() ? this.kindName(this.active()!.kind) : '');
  readonly otherCamera = computed(() => {
    const d = this.draft().air;
    return d.camera && d.camera !== UNKNOWN && !(CAMERAS[d.device] ?? []).includes(d.camera) ? d.camera : '';
  });

  readonly groups = computed<{ title: string; items: Item[] }[]>(() => {
    const a = this.active();
    if (!a) return [];
    const { side, kind, index } = a, d = this.draft()[side], l = this.store.l.bind(this.store);
    const unsure = (on: boolean, pick: () => void): Item => ({ label: this.store.word(UNKNOWN), on, pick });
    if (kind === 'device') {
      const saved = this.store.s().stations.filter(x => x.side === side);
      return [
        ...(saved.length ? [{ title: l('Your devices', 'Deine Geräte'), items: saved.map(x => ({
          label: this.store.station(x), sub: side === 'air' ? this.store.word(x.camera) : this.store.versionName(x.version), on: x.id === d.id, pick: () => this.put(side, { ...x }) })) }] : []),
        { title: saved.length ? l('New device', 'Neues Gerät') : '', items: SIDE_DEVICES[side].map(x => ({ label: x, on: !d.id && x === d.device, pick: () => this.device(side, x) })) },
      ];
    }
    if (kind === 'module') {
      const at = d.modules[index];
      const item = (m: string): Item => ({ label: this.store.word(m), on: m === at, pick: () => this.module(side, index, m) });
      return [
        ...(at && d.modules.length > 1 ? [{ title: '', items: [{ label: l('Remove', 'Entfernen'), on: false, pick: () => this.put(side, { ...d, modules: d.modules.filter((_, i) => i !== index) }) }] }] : []),
        { title: '', items: (d.modules.length > 1 || index ? [...MODULES, BUILT_IN] : [...MODULES, BUILT_IN, NONE, UNKNOWN]).map(item) },
      ];
    }
    if (kind === 'part') {
      const parts = d.parts ?? [];
      return [
        ...(parts[index] ? [{ title: '', items: [{ label: l('Remove', 'Entfernen'), on: false, pick: () => this.put(side, { ...d, parts: parts.filter((_, i) => i !== index) }) }] }] : []),
        { title: '', items: Object.keys(PARTS).filter(k => PARTS[k].sides.includes(side)).map(k => ({ label: this.store.partName(k), on: k === this.partKind(), pick: () => this.partKind.set(k) })) },
      ];
    }
    if (kind === 'camera') {
      const item = (c: string): Item => ({ label: c, on: c === d.camera, pick: () => this.put(side, { ...d, camera: c }) });
      return [{ title: '', items: [...(CAMERAS[d.device] ?? []).map(item),
        { label: this.otherCamera() || l('Another one', 'Eine andere'), on: !!this.otherCamera(), pick: () => this.typing.set(true) },
        unsure(d.camera === UNKNOWN, () => this.put(side, { ...d, camera: UNKNOWN }))] }];
    }
    return [{ title: '', items: [
      ...VERSIONS.map(v => ({ label: this.store.t(v.label), sub: this.store.t(v.date), on: v.id === d.version, pick: () => this.put(side, { ...d, version: v.id, build: v.build }) })),
      unsure(d.version === UNKNOWN, () => this.put(side, { ...d, version: UNKNOWN, build: undefined }))] }];
  });

  slots(side: Side): Slot[] {
    const d = this.draft()[side], l = this.store.l.bind(this.store), choose = l('Choose', 'Wählen');
    const slot = (kind: Kind, index: number, icon: string, value: string, extra = false): Slot =>
      ({ side, kind, index, icon, label: this.kindName(kind), value: value || choose, empty: !value, locked: kind !== 'device' && !d.device, extra });
    const more = d.modules.length > 0 && d.modules.length < 4 && ![NONE, UNKNOWN].includes(d.modules[0]);
    return [
      slot('device', 0, 'bi-cpu', d.device),
      ...(d.modules.length ? d.modules : ['']).map((m, i) => slot('module', i, 'bi-broadcast', m && this.store.word(m))),
      ...(more ? [slot('module', d.modules.length, 'bi-plus-lg', l('One more', 'Noch eins'), true)] : []),
      ...(side === 'air' ? [slot('camera', 0, 'bi-camera', d.camera && this.store.word(d.camera))] : []),
      slot('version', 0, 'bi-box-seam', d.version && this.store.versionName(d.version)),
      ...(d.parts ?? []).map((p, i) => ({ ...slot('part', i, (PARTS[p.kind] ?? PARTS['other']).icon, p.text), label: this.store.partName(p.kind) })),
      ...(d.device && (d.parts ?? []).length < 8 ? [{ ...slot('part', (d.parts ?? []).length, 'bi-plus-lg', l('Add a part', 'Teil hinzufügen'), true), label: l('Optional', 'Freiwillig') }] : []),
    ];
  }
  lacks(side: Side): Kind[] {
    const d = this.draft()[side];
    const open: [Kind, boolean][] = [['device', !d.device], ['module', !d.modules.length], ['camera', side === 'air' && !d.camera], ['version', !d.version]];
    return open.filter(x => x[1]).map(x => x[0]);
  }
  kindName(k: Kind): string {
    const l = this.store.l.bind(this.store);
    return { device: l('Device', 'Gerät'), module: l('Radio module', 'Funkmodul'), camera: l('Camera', 'Kamera'), version: 'Version', part: l('Part', 'Weiteres Teil') }[k];
  }
  sideName(side: Side): string { return side === 'air' ? this.store.l('In the air', 'In der Luft') : this.store.l('On the ground', 'Am Boden'); }
  isActive(x: Active): boolean { const a = this.active(); return a?.side === x.side && a.kind === x.kind && a.index === x.index; }
  shared(d: Station): string[] { return d.id ? this.store.sharedWith(d.id, this.setup?.id ?? '').map(x => this.store.setupName(x)) : []; }

  open(x: Active): void { this.show({ side: x.side, kind: x.kind, index: x.index }); }
  advance(): void { this.show(this.missing()[0] ?? null); }
  private show(a: Active | null): void {
    this.typing.set(a?.kind === 'camera' && !!this.otherCamera());
    this.partKind.set(a?.kind === 'part' ? this.draft()[a.side].parts?.[a.index]?.kind ?? '' : '');
    this.active.set(a);
    if (!a) return;
    setTimeout(() => {
      this.head()?.nativeElement.focus({ preventScroll: true });
      // On a phone the inventory covers the lower half, so bring its unit to the top.
      if (window.innerWidth < 700) document.querySelector('.t-bay.' + a.side)?.scrollIntoView({ block: 'start' });
    });
  }
  private put(side: Side, station: Station): void {
    this.draft.update(d => ({ ...d, [side]: station }));
    this.advance();
  }
  private blank(side: Side): Station { return { id: '', side, device: '', modules: [], camera: '', version: '', picture: PICTURES[side][0] }; }
  private device(side: Side, device: string): void {
    const d = this.draft()[side];
    const base = d.id ? { ...this.blank(side), picture: d.picture } : d;
    const picture = device === 'PC (x86)' ? 'station-rugged-laptop' : device === 'QOpenHD App' ? 'station-handheld-controller' : base.picture;
    this.put(side, { ...base, device, picture, camera: (CAMERAS[device] ?? []).includes(base.camera) ? base.camera : '' });
  }
  private module(side: Side, index: number, m: string): void {
    const d = this.draft()[side], modules = [...d.modules];
    modules[index] = m;
    this.put(side, { ...d, modules });
  }
  turn(side: Side, by: number): void {
    const all = PICTURES[side];
    this.draft.update(d => ({ ...d, [side]: { ...d[side], picture: all[(all.indexOf(d[side].picture) + by + all.length) % all.length] } }));
  }
  savePart(event: Event, text: string): void {
    event.preventDefault();
    const a = this.active();
    if (!a || !text.trim()) return;
    const d = this.draft()[a.side], parts = [...d.parts ?? []];
    parts[a.index] = { kind: this.partKind(), text: text.trim() };
    this.put(a.side, { ...d, parts });
  }
  saveOther(event: Event, value: string): void {
    event.preventDefault();
    if (value.trim()) this.put('air', { ...this.draft().air, camera: value.trim() });
  }
  save(): void {
    if (this.missing().length) return;
    this.store.saveSetup(this.setup?.id ?? '', this.name().trim(), this.note().trim(), this.draft().air, this.draft().ground);
    this.router.navigate(['/test']);
  }
  remove(): void { this.store.removeSetup(this.setup!.id); this.router.navigate(['/test/setups']); }
}
