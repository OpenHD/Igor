import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { FlowNav } from './flow-nav';
import { FlowStore, RetentionRule, branchFits, gb } from './flow-store';

/** How long builds stay: rules per branch, the first that fits counts; stages and pinned builds always stay. */
@Component({
  selector: 'app-flow-retention',
  imports: [RouterLink, FlowNav],
  styleUrl: './flow.scss',
  template: `
    <main class="f-page">
      <app-flow-nav view="retention" />
      @if (f.error()) { <p class="t-card t-no" role="alert">{{ f.error() }}</p> }
      <p class="t-quiet">{{ t.l('Per branch, the newest builds stay, and all younger than the given days. The first rule that fits a branch counts; * fits all, release/* all that start with release/. What goes is removed from storage every night; the build stays listed on GitHub.',
        'Je Branch bleiben die neuesten Builds und alle, die jünger als die angegebenen Tage sind. Es zählt die erste Regel, die zu einem Branch passt; * passt auf alle, release/* auf alle, die mit release/ beginnen. Was geht, wird jede Nacht aus dem Speicher entfernt; auf GitHub bleibt der Build sichtbar.') }}</p>

      <div class="f-split"><div class="f-col">
      <section class="a-group">
        <h2>{{ t.l('Always kept', 'Immer behalten') }}</h2>
        <ul class="a-list">
          <li><label class="a-switch"><input type="checkbox" role="switch" [checked]="f.keepStages()" (change)="f.setKeepStages($any($event.target).checked)" />
            <span><strong>{{ t.l('Betas, candidates and releases', 'Betas, Kandidaten und Releases') }}</strong><small>{{ t.l('Everything built for testers or everyone, and the build it came from', 'Alles, was für Tester oder alle gebaut wurde, und der Build, aus dem es entstand') }}</small></span></label></li>
          <li><label class="a-switch"><input type="checkbox" role="switch" [checked]="f.keepPinned()" (change)="f.setKeepPinned($any($event.target).checked)" />
            <span><strong>{{ t.l('Pinned builds', 'Angeheftete Builds') }}</strong><small>{{ t.l('Pinned on the builds page, e.g. a build someone still compares against', 'Auf der Builds-Seite angeheftet, z. B. ein Build, mit dem noch jemand vergleicht') }}</small></span></label></li>
        </ul>
      </section>

      <section class="a-group">
        <h2 class="f-h2">{{ t.l('Rules by branch', 'Regeln je Branch') }} <button type="button" class="t-btn t-primary f-h2btn" (click)="edit.set({ id: 'k' + now, branch: '', keepCount: 5, keepDays: 0, enabled: true })"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('New rule', 'Neue Regel') }}</button></h2>
        @if (edit(); as e) {
          <form class="t-card a-edit" (submit)="save($event)">
            <label>Branch<input class="a-mono" [value]="e.branch" (input)="patch({ branch: $any($event.target).value.trim() })" placeholder="feature/*" required />
              <small>{{ fits(e.branch) }} {{ t.l('builds fit', 'Builds passen') }}</small></label>
            <label>{{ t.l('Keep the newest', 'Die neuesten behalten') }}<input type="number" min="0" [value]="e.keepCount" (input)="patch({ keepCount: +$any($event.target).value })" /></label>
            <label>{{ t.l('And all younger than (days)', 'Und alle jünger als (Tage)') }}<input type="number" min="0" [value]="e.keepDays" (input)="patch({ keepDays: +$any($event.target).value })" /></label>
            <label class="a-switch"><input type="checkbox" role="switch" [checked]="e.enabled" (change)="patch({ enabled: $any($event.target).checked })" /> {{ t.l('Active', 'Aktiv') }}</label>
            <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary" [disabled]="!e.branch">{{ t.l('Save', 'Speichern') }}</button></div>
          </form>
        }
        <ol class="a-list f-rules">
          @for (r of f.rules(); track r.id; let i = $index, last = $last) {
            <li [class.off]="!r.enabled">
              <span class="f-order"><button type="button" class="t-icon" [disabled]="i === 0" (click)="f.moveRule(r.id, -1)" [attr.aria-label]="t.l('Up', 'Nach oben')"><i class="bi bi-chevron-up" aria-hidden="true"></i></button>
                <button type="button" class="t-icon" [disabled]="last" (click)="f.moveRule(r.id, 1)" [attr.aria-label]="t.l('Down', 'Nach unten')"><i class="bi bi-chevron-down" aria-hidden="true"></i></button></span>
              <span class="a-name"><i class="bi bi-hourglass-split" aria-hidden="true"></i><span><strong class="a-mono">{{ r.branch === '*' ? t.l('* (all other branches)', '* (alle anderen Branches)') : r.branch }}</strong>
                <small>{{ t.l('keeps the newest', 'behält die neuesten') }} {{ r.keepCount }}@if (r.keepDays) { {{ t.l('and all younger than', 'und alle jünger als') }} {{ r.keepDays }} {{ t.l('days', 'Tage') }} } · {{ counts(r).runs }} {{ t.l('builds', 'Builds') }}, {{ counts(r).gone }} {{ t.l('go tonight', 'gehen heute Nacht') }}@if (!r.enabled) { · {{ t.l('off', 'aus') }} }</small></span></span>
              <span class="a-row"><button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten')" (click)="edit.set({ ...r })"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                <button type="button" class="t-btn t-danger" (click)="remove(r)">@if (sure() === r.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span>
            </li>
          } @empty { <li class="t-quiet">{{ t.l('No rules: every build stays, and nightly builds are removed by the channel rules as before.', 'Keine Regeln: Jeder Build bleibt, und Nightly-Builds räumen wie bisher die Kanal-Regeln ab.') }}
            <button type="button" class="t-btn t-second" (click)="f.useSuggestion()">{{ t.l('Start with the usual rules', 'Mit den üblichen Regeln anfangen') }}</button></li> }
        </ol>
      </section>

      </div>
      <section class="t-card a-group a-plan f-aside">
        <h2>{{ t.l('Tonight', 'Heute Nacht') }}</h2>
        <p>@if (f.goingTonight().length) { {{ f.goingTonight().length }} {{ t.l('builds go', 'Builds gehen') }}, {{ gb(freed()) }} {{ t.l('freed', 'werden frei') }}. } @else { {{ t.l('Nothing goes.', 'Nichts geht.') }} }
          @if (f.goingTonight().length) { <a class="t-textlink" routerLink="/test/team/releases/runs">{{ t.l('See them in the builds', 'In den Builds ansehen') }}</a> }</p>
        <ul class="a-list">@for (r of f.goingTonight(); track r.id) { <li><span class="a-name"><i class="bi bi-trash" aria-hidden="true"></i><span><strong>@if (r.number) { #{{ r.number }} }{{ r.title }}</strong><small class="a-mono">{{ r.branch }} · {{ r.version }}</small></span></span></li> }</ul>
        @if (f.goingTonight().length) {
          <div class="a-buttons f-left"><button type="button" class="t-btn t-second t-danger" (click)="applyNow()">{{ sure() === 'now' ? t.l('Really remove them now?', 'Wirklich jetzt entfernen?') : t.l('Remove now', 'Jetzt entfernen') }}</button></div>
          <p class="t-quiet">{{ t.l('Files go to the trash first and can be brought back from there for a while.', 'Dateien kommen zuerst in den Papierkorb und lassen sich von dort eine Weile zurückholen.') }}</p>
        }
      </section>
      </div>
    </main>`,
})
export class FlowRetention {
  readonly t = inject(TesterStore); readonly f = inject(FlowStore);
  readonly gb = gb; readonly now = Date.now();
  readonly edit = signal<RetentionRule | null>(null); readonly sure = signal('');
  readonly freed = computed(() => this.f.goingTonight().reduce((n, r) => n + r.files.reduce((m, x) => m + x.size, 0), 0));
  /** Runs a rule decides about: those whose first fitting rule it is */
  counts(rule: RetentionRule): { runs: number; gone: number } {
    const mine = this.f.runs().filter(r => this.f.ruleFor(r.branch)?.id === rule.id);
    return { runs: mine.length, gone: mine.filter(r => this.f.keep().get(r.id)?.why === 'tonight').length };
  }
  fits(pattern: string): number { return pattern ? this.f.runs().filter(r => branchFits(pattern, r.branch)).length : 0; }
  patch(p: Partial<RetentionRule>): void { this.edit.update(e => e && { ...e, ...p }); }
  save(e: Event): void { e.preventDefault(); const r = this.edit(); if (r) { this.f.saveRule(r); this.edit.set(null); } }
  applyNow(): void { if (this.sure() !== 'now') { this.sure.set('now'); return; } this.sure.set(''); void this.f.applyRetention(); }
  remove(r: RetentionRule): void { if (this.sure() !== r.id) { this.sure.set(r.id); return; } this.sure.set(''); this.f.removeRule(r.id); }
}
