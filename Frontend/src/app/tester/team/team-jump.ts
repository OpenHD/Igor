import { Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { AdminStore } from '../admin/admin-store';
import { CatalogStore } from '../admin/catalog-store';
import { ReleaseStore, productOf } from '../admin/release-store';
import { LIVE } from '../tester-live';
import { PLACES } from '../tester-places';
import { TesterStore } from '../tester-store';
import { ModuleStore } from '../modules';

interface Hit { kind: string; icon: string; label: string; hint: string; link: string; query?: Record<string, string>; }

/** Jump anywhere: pages, releases, lines, problems, devices. Ctrl+K or / to start typing. */
@Component({
  selector: 'app-team-jump',
  host: { class: 'w-jump', '(document:keydown)': 'key($event)', '[class.open]': 'open()' },
  template: `
    <button type="button" class="w-jumpbtn t-icon" (click)="show()" [attr.aria-label]="t.l('Search Igor', 'Igor durchsuchen')"><i class="bi bi-search" aria-hidden="true"></i></button>
    <div class="w-jumpbox">
      <i class="bi bi-search" aria-hidden="true"></i>
      <input #box type="search" role="combobox" aria-autocomplete="list" aria-controls="w-hits" [attr.aria-expanded]="hits().length > 0"
        [attr.aria-activedescendant]="hits().length ? 'w-hit-' + at() : null"
        [placeholder]="t.l('Jump to a release, problem, device …', 'Springe zu Release, Problem, Gerät …')" [attr.aria-label]="t.l('Search Igor', 'Igor durchsuchen')"
        [value]="q()" (input)="q.set($any($event.target).value); at.set(0)" (keydown)="move($event)" (focus)="load()" (blur)="later()" />
      <kbd aria-hidden="true">Ctrl K</kbd>
      @if (hits().length) {
        <ul id="w-hits" role="listbox">
          @for (h of hits(); track h.kind + h.link + h.label; let i = $index) {
            <li [id]="'w-hit-' + i" role="option" [attr.aria-selected]="i === at()" (mousedown)="$event.preventDefault(); go(h)" (mousemove)="at.set(i)">
              <i class="bi {{ h.icon }}" aria-hidden="true"></i><span><strong>{{ h.label }}</strong><small>{{ h.kind }}@if (h.hint) { · {{ h.hint }} }</small></span></li>
          }
        </ul>
      } @else if (q().trim()) { <p class="w-nohit">{{ t.l('Nothing found', 'Nichts gefunden') }}</p> }
    </div>`,
})
export class TeamJump {
  readonly t = inject(TesterStore);
  private readonly r = inject(ReleaseStore);
  private readonly c = inject(CatalogStore);
  private readonly admin = inject(AdminStore);
  readonly modules = inject(ModuleStore);
  private readonly router = inject(Router);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  readonly q = signal(''); readonly at = signal(0); readonly open = signal(false);
  private loading = false;

  /** Igor's lists are loaded when someone starts to search, not with every page; a list that could not be read is asked for again next time */
  load(): void {
    if (this.loading || (LIVE && !this.admin.signedIn())) return;
    const todo: Promise<void>[] = [];
    if (!this.r.releases().length) todo.push(this.r.load());
    if (!this.c.devices().length) todo.push(this.c.load());
    if (!todo.length) return;
    this.loading = true;
    void Promise.allSettled(todo).then(() => { this.loading = false; });
  }
  show(): void { this.open.set(true); this.load(); setTimeout(() => this.box()?.nativeElement.focus()); }
  later(): void { setTimeout(() => { this.open.set(false); this.q.set(''); }, 150); }

  readonly hits = computed((): Hit[] => {
    const words = this.q().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const fits = (...s: (string | null | undefined)[]) => { const all = s.filter(Boolean).join(' ').toLowerCase(); return words.every(w => all.includes(w)); };
    const out: Hit[] = [];
    const admin = !LIVE || this.admin.signedIn();
    for (const p of PLACES.filter(p => p.world !== 'tester' && !p.old && (admin || !p.admin) && (LIVE || !p.live) && (!p.module || this.modules.on(p.module)) && (!p.manage || (this.admin.me(), this.admin.canManage()))))
      if (fits(this.t.t(p.label), this.t.t(p.hint))) out.push({ kind: this.t.l('Page', 'Seite'), icon: p.icon, label: this.t.t(p.label), hint: this.t.t(p.hint), link: p.link });
    if (admin) {
      for (const l of this.r.lines()) if (fits(l.name, l.slug, l.branch, 'line linie')) out.push({ kind: this.t.l('Release line', 'Release-Linie'), icon: 'bi-signpost-split', label: l.name, hint: l.branch ?? '', link: `/test/admin/lines/${l.id}` });
      for (const x of this.r.releases()) {
        const name = this.r.product(productOf(x)).name;
        if (fits(x.version, x.title, x.branch, name, x.line)) out.push({ kind: 'Release', icon: x.channel === 'RELEASE' ? 'bi-rocket-takeoff' : x.channel === 'TESTING' ? 'bi-clipboard-check' : 'bi-moon-stars', label: `${name === 'OpenHD' ? '' : name + ' '}${x.version}${x.title ? ' – ' + x.title : ''}`, hint: x.line ?? '', link: `/test/team/releases/${x.id}` });
      }
      for (const d of this.c.devices()) if (fits(d.name, d.slug, d.manufacturerName)) out.push({ kind: this.t.l('Device', 'Gerät'), icon: 'bi-cpu', label: d.name, hint: d.manufacturerName, link: '/test/team/downloads', query: { device: d.slug } });
    }
    if (this.modules.tester()) for (const p of this.t.all()) if (fits(this.t.t(p.text), p.devices.join(' '), p.id)) out.push({ kind: this.t.l('Problem', 'Problem'), icon: 'bi-exclamation-triangle', label: this.t.t(p.text), hint: p.devices.join(', '), link: `/test/team/problems/${p.id}` });
    return out.slice(0, 12);
  });

  move(e: KeyboardEvent): void {
    const n = this.hits().length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); this.at.set((this.at() + 1) % n); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); this.at.set((this.at() + n - 1) % n); }
    else if (e.key === 'Enter' && n) {
      // The list can shrink under the choice (a poll merged a problem): then the last one is meant
      e.preventDefault(); const at = Math.min(this.at(), n - 1); this.at.set(at); this.go(this.hits()[at]);
    }
    else if (e.key === 'Escape') { this.q.set(''); this.box()?.nativeElement.blur(); }
  }
  go(h: Hit): void { void this.router.navigate([h.link], { queryParams: h.query }); this.q.set(''); this.box()?.nativeElement.blur(); }

  key(e: KeyboardEvent): void {
    const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
    if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); this.show(); }
  }
}
