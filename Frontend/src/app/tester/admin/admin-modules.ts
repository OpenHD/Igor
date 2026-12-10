import { DatePipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { MODULES, ModuleId, ModuleStore } from '../modules';
import { LIVE, TesterLive } from '../tester-live';
import { TesterStore } from '../tester-store';
import { AdminStore } from './admin-store';

/** Parts of Igor that can be switched off. Owners switch; nothing is deleted. */
@Component({
  selector: 'app-admin-modules',
  imports: [DatePipe],
  template: `
    <main>
      <p class="t-quiet">{{ t.l('Releases, release lines, downloads and the settings always work. Modules add to them and can be switched off: their pages and their part of the API are gone then, every piece of their data stays and is back when they are switched on again.',
        'Releases, Release-Linien, Downloads und die Einstellungen gehen immer. Module ergänzen sie und lassen sich ausschalten: Ihre Seiten und ihr Teil der API sind dann weg, alle ihre Daten bleiben und sind wieder da, wenn sie wieder eingeschaltet werden.') }}</p>
      @if (live && !a.isOwner()) { <p class="t-quiet" role="status">{{ t.l('Only owners can switch modules.', 'Module schalten dürfen nur Owner.') }}</p> }
      @if (m.error()) { <p class="t-error" role="alert">{{ m.error() === 'owner' ? t.l('Only owners can switch modules.', 'Module schalten dürfen nur Owner.') : t.l('That did not work.', 'Das hat nicht geklappt.') }}</p> }
      @for (x of modules; track x.id) {
        <section class="t-card a-module" [class.off]="!m.on(x.id)">
          <h2><i class="bi {{ x.icon }}" aria-hidden="true"></i> {{ t.t(x.label) }}
            <span class="t-tag">{{ m.on(x.id) ? t.l('on', 'an') : t.l('off', 'aus') }}</span></h2>
          <p>{{ t.t(x.hint) }}</p>
          <ul>@for (b of x.brings; track $index) { <li>{{ t.t(b) }}</li> }</ul>
          @if (info(x.id)?.changedBy; as by) { <p class="t-quiet">{{ t.l('Last switched by', 'Zuletzt geschaltet von') }} {{ by }}@if (info(x.id)?.changedAt; as at) {, {{ at | date: 'yyyy-MM-dd HH:mm' }} }</p> }
          @if (!live || a.isOwner()) {
            @if (sure() === x.id) {
              <p role="alert">{{ m.on(x.id) ? t.l('Switch off? Its pages disappear for everyone; testers can no longer report anything and invited testers no longer get testing builds. Nothing is deleted.', 'Ausschalten? Die Seiten verschwinden für alle; Tester können nichts mehr melden und eingeladene Tester bekommen keine Testing-Builds mehr. Gelöscht wird nichts.')
                : t.l('Switch on? Everything kept is back at once.', 'Einschalten? Alles Aufbewahrte ist sofort wieder da.') }}</p>
              <div class="a-buttons a-left">
                <button type="button" class="t-btn" [class.t-danger]="m.on(x.id)" [class.t-primary]="!m.on(x.id)" [disabled]="busy()" (click)="flip(x.id)">{{ m.on(x.id) ? t.l('Yes, switch off', 'Ja, ausschalten') : t.l('Yes, switch on', 'Ja, einschalten') }}</button>
                <button type="button" class="t-btn t-second" (click)="sure.set('')">{{ t.l('Cancel', 'Abbrechen') }}</button></div>
            } @else {
              <div class="a-buttons a-left"><button type="button" class="t-btn t-second" (click)="sure.set(x.id)">{{ m.on(x.id) ? t.l('Switch off', 'Ausschalten') : t.l('Switch on', 'Einschalten') }}</button></div>
            }
          }
        </section>
      }
    </main>`,
  styles: [`.a-module.off { opacity: .8; } .a-module ul { margin: 0 0 .75rem; padding-left: 1.2rem; }`],
})
export class AdminModules {
  readonly t = inject(TesterStore); readonly a = inject(AdminStore); readonly m = inject(ModuleStore);
  private readonly testers = inject(TesterLive);
  readonly live = LIVE;
  readonly modules = MODULES;
  readonly sure = signal<ModuleId | ''>('');
  readonly busy = signal(false);
  info(id: ModuleId) { return this.m.list().find(x => x.id === id); }

  async flip(id: ModuleId): Promise<void> {
    this.busy.set(true);
    const ok = await this.m.set(id, !this.m.on(id));
    this.busy.set(false);
    if (!ok) return;
    this.sure.set('');
    // Switched on: the tester pages connect again, without reloading
    if (id === 'tester' && this.m.tester()) void this.testers.start().then(() => this.testers.refresh());
  }
}
