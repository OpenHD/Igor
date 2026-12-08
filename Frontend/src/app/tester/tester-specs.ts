import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PARTS, Side, Snapshot, UNKNOWN } from './tester-data';
import { TesterStore } from './tester-store';

/** Air and ground at a glance: device, radio modules, camera, version. */
@Component({
  selector: 'app-tester-specs',
  imports: [RouterLink],
  template: `
    @if (title()) { <div class="t-spectitle"><h2>{{ title() }}</h2>@if (back()) { <a routerLink="/test/setups" [queryParams]="{ back: back() }">{{ store.l('Switch', 'Wechseln') }}</a> }</div> }
    <div class="t-units">
      @for (x of units(); track x.side) {
        <div class="t-unit {{ x.side }}">
          <span class="t-ring" aria-hidden="true"></span><img [src]="'tester/' + x.station.picture + '.webp'" alt="" />
          <div>
            <small>{{ x.side === 'air' ? store.l('In the air', 'In der Luft') : store.l('On the ground', 'Am Boden') }}</small>
            <strong>{{ x.station.device }}</strong>
            <dl>
              @for (r of x.rows; track $index) {
                <div [class.unknown]="r.unknown"><dt><i class="bi {{ r.icon }}" aria-hidden="true"></i><span class="visually-hidden">{{ r.label }}</span></dt><dd>{{ r.value }}@if (r.old) { <em>{{ store.l('old', 'alt') }}</em> }</dd></div>
              }
            </dl>
          </div>
        </div>
      }
      <ng-content />
    </div>
    @if (u().note) { <p class="t-notes"><i class="bi bi-chat-left-text" aria-hidden="true"></i> {{ u().note }}</p> }`,
})
export class TesterSpecs {
  readonly store = inject(TesterStore);
  readonly u = input.required<Snapshot>();
  readonly title = input('');
  readonly back = input('');
  readonly units = computed(() => (['air', 'ground'] as Side[]).map(side => {
    const station = this.u()[side];
    const unsure = (what: string, unknown: boolean, value: string) => unknown ? `${what}: ${this.store.l('not known', 'unbekannt')}` : value;
    const radio = this.store.l('Radio module', 'Funkmodul'), camera = this.store.l('Camera', 'Kamera'), version = this.store.l('Version', 'Version');
    const row = (icon: string, label: string, unknown: boolean, value: string, old = false) => ({ icon, label, unknown, value: unsure(label, unknown, value), old });
    return { side, station, rows: [
      row('bi-broadcast', radio, station.modules.includes(UNKNOWN), this.store.modules(station)),
      ...(side === 'air' ? [row('bi-camera', camera, station.camera === UNKNOWN, station.camera)] : []),
      row('bi-box-seam', version, station.version === UNKNOWN, this.store.versionName(station.version), this.store.isOld(station.version)),
      ...(station.parts ?? []).map(p => row((PARTS[p.kind] ?? PARTS['other']).icon, this.store.partName(p.kind), false, p.text)),
    ] };
  }));
}
