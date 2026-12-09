import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TesterStore } from '../tester-store';
import { AdminMe } from './admin-login';
import { Channel } from './catalog-store';
import { CiToken, Job, ReleaseStore, Run, runState, Workflow, WorkflowInput } from './release-store';

type Draft = WorkflowInput & { id: string | null };

/** GitHub Actions at a glance: which workflows Igor watches or may start, their runs, and the tokens CI uses to publish. */
@Component({
  selector: 'app-admin-ci',
  imports: [AdminMe, DatePipe, RouterLink],
  template: `
    <main>
      <header class="t-head"><app-admin-me />
        <button type="button" class="t-btn t-second" (click)="refresh()"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> {{ t.l('Ask GitHub now', 'Jetzt bei GitHub nachsehen') }}</button>
        <button type="button" class="t-btn t-primary" (click)="edit.set({ id: null, name: '', repo: 'OpenHD/', file: '', defaultRef: 'dev-release', dispatchable: false, buildsImages: false, position: next() })"><i class="bi bi-plus-lg" aria-hidden="true"></i> {{ t.l('Watch a workflow', 'Workflow beobachten') }}</button></header>
      @if (edit(); as e) {
        <form class="t-card a-edit" (submit)="save($event)">
          <label>{{ t.l('Name', 'Name') }}<input [value]="e.name" (input)="patch({ name: $any($event.target).value })" placeholder="Images" required /></label>
          <label>{{ t.l('Repository', 'Repository') }}<input class="a-mono" [value]="e.repo" (input)="patch({ repo: $any($event.target).value.trim() })" placeholder="OpenHD/OpenHD-ImageBuilder" required /></label>
          <label>{{ t.l('Workflow file', 'Workflow-Datei') }}<input class="a-mono" [value]="e.file" (input)="patch({ file: $any($event.target).value.trim() })" placeholder="update-image.yml" required /></label>
          <label>{{ t.l('Default branch', 'Standard-Branch') }}<input class="a-mono" [value]="e.defaultRef" (input)="patch({ defaultRef: $any($event.target).value.trim() })" required /></label>
          <label class="a-switch"><input type="checkbox" [checked]="e.dispatchable" (change)="patch({ dispatchable: $any($event.target).checked })" /> {{ t.l('Admins may start it from Igor', 'Admins dürfen ihn aus Igor starten') }}</label>
          <label class="a-switch"><input type="checkbox" [checked]="e.buildsImages" (change)="patch({ buildsImages: $any($event.target).checked })" /> {{ t.l('Builds images (offered on release pages)', 'Baut Images (auf den Release-Seiten angeboten)') }}</label>
          <p class="t-quiet">{{ t.l('Igor reads the inputs of workflow_dispatch from the file and fills version, channel, branch, igor_release and igor_request itself where the workflow has them. Starting needs a GitHub sign-in with write access to the repository.',
            'Igor liest die Eingaben von workflow_dispatch aus der Datei und füllt version, channel, branch, igor_release und igor_request selbst, wo der Workflow sie hat. Zum Starten braucht man einen GitHub-Login mit Schreibrecht am Repository.') }}</p>
          <div class="a-buttons"><button type="button" class="t-btn t-second" (click)="edit.set(null)">{{ t.l('Cancel', 'Abbrechen') }}</button><button type="submit" class="t-btn t-primary">{{ t.l('Save', 'Speichern') }}</button></div>
        </form>
      }
      @if (r.error()) { <p class="t-error" role="alert">{{ r.error() }}</p> }

      <section class="a-group">
        <h2>{{ t.l('Workflows', 'Workflows') }}</h2>
        <div class="t-chips"><button type="button" class="t-pick" [attr.aria-pressed]="!only()" (click)="only.set('')">{{ t.l('All', 'Alle') }}</button>
          @for (w of r.workflows(); track w.id) { <button type="button" class="t-pick" [attr.aria-pressed]="only() === w.id" (click)="only.set(w.id)">{{ w.name }} @if (failing(w)) { <i class="bi bi-x-octagon t-no" [attr.aria-label]="t.l('failing', 'rot')"></i> } </button> }</div>
        <ul class="a-list">
          @for (w of r.workflows(); track w.id) {
            <li><a class="a-name" [href]="w.url" target="_blank" rel="noopener"><i class="bi" [class]="w.buildsImages ? 'bi-hammer' : 'bi-gear-wide-connected'" aria-hidden="true"></i><span><strong>{{ w.name }}</strong>
              <small><span class="a-mono">{{ w.repo }} · {{ w.file }} · {{ w.defaultRef }}</span>@if (w.dispatchable) { · {{ t.l('can be started', 'startbar') }} }</small></span></a>
              <span class="a-row"><button type="button" class="t-icon" [attr.aria-label]="t.l('Edit', 'Bearbeiten') + ': ' + w.name" (click)="edit.set({ ...w })"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                <button type="button" class="t-btn t-danger" [attr.aria-label]="(sure() === w.id ? t.l('Really remove', 'Wirklich entfernen') : t.l('Remove', 'Entfernen')) + ': ' + w.name" (click)="remove(w)">@if (sure() === w.id) { {{ t.l('Really?', 'Wirklich?') }} } @else { <i class="bi bi-trash" aria-hidden="true"></i> }</button></span></li>
          } @empty { <li class="t-quiet">{{ t.l('Nothing watched yet. Start with the ImageBuilder: OpenHD/OpenHD-ImageBuilder, update-image.yml.', 'Noch nichts beobachtet. Am besten mit dem ImageBuilder anfangen: OpenHD/OpenHD-ImageBuilder, update-image.yml.') }}</li> }
        </ul>
      </section>

      <section class="a-group">
        <h2>{{ t.l('Runs', 'Läufe') }}</h2>
        <ul class="a-list a-runs">
          @for (run of runs(); track run.id) {
            <li [class]="'a-' + state(run)">
              <a class="a-name" [href]="run.url" target="_blank" rel="noopener"><i class="bi" [class]="icon(run)" aria-hidden="true"></i><span><strong>{{ run.title }}</strong>
                <small>{{ run.workflow }} · <span class="a-mono">{{ run.branch }}</span> · {{ run.event }} · {{ run.actor }} · {{ run.createdAt | date: 'yyyy-MM-dd HH:mm' }}</small></span></a>
              @if (run.releaseId; as rid) { <a class="t-btn t-second" [routerLink]="['/test/admin/releases', rid]">{{ version(rid) }}</a> }
              @if (state(run) === 'failed') { <button type="button" class="t-btn t-second" (click)="why(run)">{{ t.l('Why?', 'Warum?') }}</button> }
              @if (jobs()[run.id]; as js) { <ul class="a-jobs">@for (j of js; track j.name) { @if (j.conclusion !== 'success' && j.conclusion !== 'skipped') { <li><a [href]="j.url" target="_blank" rel="noopener">{{ j.name }}</a>: {{ j.failedSteps.join(', ') || j.conclusion || j.status }}</li> } }</ul> }
            </li>
          } @empty { <li class="t-quiet">{{ t.l('No runs seen yet. Igor asks GitHub every two minutes, with the GitHub sign-in of an admin.', 'Noch keine Läufe gesehen. Igor fragt alle zwei Minuten bei GitHub nach, mit dem GitHub-Login eines Admins.') }}</li> }
        </ul>
      </section>

      <section class="t-card">
        <h2>{{ t.l('Sources for release texts', 'Quellen für Release-Texte') }}</h2>
        <p class="t-quiet">{{ t.l('One per line, owner/repo or owner/repo@branch. Without a branch the branch of the release is used (else dev-release). Merged pull requests since the last release are suggested.',
          'Eine pro Zeile, owner/repo oder owner/repo@branch. Ohne Branch gilt der des Releases (sonst dev-release). Vorgeschlagen werden die seit dem letzten Release gemergten Pull Requests.') }}</p>
        <textarea class="a-mono" rows="4" [value]="repos()" (input)="repos.set($any($event.target).value)" [attr.aria-label]="t.l('Repositories', 'Repositories')"></textarea>
        <div class="a-buttons"><button type="button" class="t-btn t-primary" (click)="r.saveNoteRepos(repos())">{{ t.l('Save', 'Speichern') }}</button></div>
      </section>

      <section class="t-card a-tokens">
        <h2>{{ t.l('CI tokens', 'CI-Schlüssel') }}</h2>
        <p class="t-quiet">{{ t.l('A token lets a build pipeline upload and publish, but only to the chosen channels. Store it as IGOR_TOKEN secret in the repository.', 'Mit einem Schlüssel darf eine Build-Pipeline hochladen und veröffentlichen, aber nur in die gewählten Kanäle. Im Repository als Secret IGOR_TOKEN hinterlegen.') }}</p>
        @if (created(); as c) {
          <div class="a-secret" role="status">{{ t.l('Token', 'Schlüssel') }} „{{ c.name }}“ – {{ t.l('copy it now, it is not shown again:', 'jetzt kopieren, er wird nicht noch einmal angezeigt:') }}
            <input class="a-mono" readonly [attr.aria-label]="t.l('New token', 'Neuer Schlüssel')" [value]="c.token" #secret (focus)="secret.select()" /></div>
        }
        <form class="a-tokenform" (submit)="create($event, name)">
          <input #name [placeholder]="t.l('Name, e.g. ImageBuilder', 'Name, z. B. ImageBuilder')" [attr.aria-label]="t.l('Name', 'Name')" maxlength="100" required />
          <div class="t-chips">@for (c of channels; track c) { <button type="button" class="t-pick" [attr.aria-pressed]="chosen().has(c)" (click)="toggle(c)">{{ label(c) }}</button> }</div>
          <button type="submit" class="t-btn t-primary" [disabled]="!chosen().size">{{ t.l('Create token', 'Schlüssel erstellen') }}</button>
        </form>
        <ul class="a-list">
          @for (k of r.tokens(); track k.id) {
            <li><span class="a-name"><i class="bi bi-key" aria-hidden="true"></i><span><strong>{{ k.name }}</strong><small>{{ names(k.channels) }} · {{ t.l('last used', 'zuletzt benutzt') }}: {{ k.lastUsedAt ? (k.lastUsedAt | date: 'yyyy-MM-dd HH:mm') : t.l('never', 'nie') }}</small></span></span>
              <button type="button" class="t-btn t-danger" [attr.aria-label]="(sure() === k.id ? t.l('Really revoke', 'Wirklich sperren') : t.l('Revoke', 'Sperren')) + ': ' + k.name" (click)="revoke(k)">{{ sure() === k.id ? t.l('Really? Pipelines using it stop working', 'Wirklich? Pipelines damit hören auf') : t.l('Revoke', 'Sperren') }}</button></li>
          } @empty { <li class="t-quiet">{{ t.l('No tokens yet.', 'Noch keine Schlüssel.') }}</li> }
        </ul>
      </section>
    </main>`,
})
export class AdminCi {
  readonly t = inject(TesterStore); readonly r = inject(ReleaseStore);
  readonly edit = signal<Draft | null>(null); readonly sure = signal(''); readonly only = signal('');
  readonly jobs = signal<Record<string, Job[]>>({}); readonly repos = signal('');
  readonly created = signal<CiToken | null>(null);
  readonly channels: Channel[] = ['NIGHTLY', 'TESTING', 'RELEASE'];
  readonly chosen = signal<ReadonlySet<Channel>>(new Set<Channel>(['NIGHTLY', 'TESTING']));
  constructor() { void this.r.load(); void this.r.noteRepos().then(x => this.repos.set(x)); }

  readonly runs = computed(() => this.r.runs().filter(x => !this.only() || x.workflowId === this.only()).slice(0, 60));
  next(): number { return Math.max(0, ...this.r.workflows().map(w => w.position)) + 10; }
  patch(p: Partial<Draft>): void { this.edit.update(e => e && { ...e, ...p }); }
  state(run: Run) { return runState(run); }
  icon(run: Run): string { return { running: 'bi-arrow-repeat', waiting: 'bi-hourglass', ok: 'bi-check-circle', failed: 'bi-x-octagon', cancelled: 'bi-slash-circle' }[runState(run)]; }
  /** The newest finished run on the default branch failed */
  failing(w: Workflow): boolean { const last = this.r.runs().find(x => x.workflowId === w.id && x.branch === w.defaultRef && x.status === 'completed'); return !!last && runState(last) === 'failed'; }
  version(id: string): string { return this.r.release(id)?.version ?? this.t.l('Release', 'Release'); }
  label(c: Channel): string { return { NIGHTLY: 'Nightly', TESTING: this.t.l('Testing', 'Test'), RELEASE: 'Release' }[c]; }
  names(cs: Channel[]): string { return cs.map(c => this.label(c)).join(', '); }
  toggle(c: Channel): void { const next = new Set(this.chosen()); if (!next.delete(c)) next.add(c); this.chosen.set(next); }

  async refresh(): Promise<void> { await this.r.refresh(); setTimeout(() => void this.r.load(), 3000); }
  async why(run: Run): Promise<void> { const js = await this.r.jobs(run); this.jobs.update(j => ({ ...j, [run.id]: js })); }
  async save(event: Event): Promise<void> {
    event.preventDefault(); const e = this.edit(); if (!e) return;
    const { id, ...w } = e;
    if (await this.r.saveWorkflow(id, w)) this.edit.set(null);
  }
  async remove(w: Workflow): Promise<void> { if (this.sure() !== w.id) { this.sure.set(w.id); return; } this.sure.set(''); await this.r.removeWorkflow(w.id); }
  async create(event: Event, name: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const value = name.value.trim(); if (!value || !this.chosen().size) return;
    const made = await this.r.createToken(value, [...this.chosen()]);
    if (made) { this.created.set(made); name.value = ''; }
  }
  async revoke(k: CiToken): Promise<void> {
    if (this.sure() !== k.id) { this.sure.set(k.id); return; }
    this.sure.set('');
    if (await this.r.revokeToken(k.id)) this.created.set(null);
  }
}
