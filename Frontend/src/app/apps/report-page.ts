import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { ConfigService } from '../services/config.service';
import { LIVE } from '../tester/tester-live';

// The same fields as /api/reports/{code}
export interface ReportState { code: string; state: 'NEW' | 'SEEN' | 'LINKED' | 'FIXED' | 'IGNORED'; createdAt: string; bundle: boolean; similar: number; fixedIn: string; problem: string; }
interface Received { code: string; key: string; maxSize: number; status: string; similar: number; }

const EXAMPLE: ReportState = { code: 'K7M3QX9PRT', state: 'LINKED', createdAt: '2026-12-10T10:00:00Z', bundle: true, similar: 3, fixedIn: '', problem: 'r1733800000000' };

/**
 * For everyone who sent a diagnostic report, from QOpenHD, the ImageWriter or a device: what became of it.
 * Without a code: send one by hand, for example an archive that was saved to a USB stick on the field.
 */
@Component({
  selector: 'app-report-page',
  template: `
    <main class="rp">
      <header><img src="tester/logo.webp" alt="" /><div><p>OpenHD</p><h1>{{ de ? 'Fehlerbericht' : 'Problem report' }}</h1></div></header>
      @if (code()) {
        @if (state(); as s) {
          <section class="rp-card">
            <p class="rp-code">{{ de ? 'Bericht' : 'Report' }} <strong>{{ s.code }}</strong> · {{ day(s.createdAt) }}</p>
            <ol class="rp-steps">
              @for (st of steps(s); track st.label) { <li [class.done]="st.done" [class.now]="st.now"><i class="bi {{ st.done ? 'bi-check-circle-fill' : st.now ? 'bi-record-circle' : 'bi-circle' }}" aria-hidden="true"></i> {{ st.label }}</li> }
            </ol>
            <p>{{ say(s) }}</p>
            @if (s.similar) { <p class="rp-quiet">{{ de ? s.similar + ' weitere Berichte zeigen denselben Fehler.' : s.similar + (s.similar === 1 ? ' other report shows' : ' other reports show') + ' the same fault.' }}</p> }
            @if (!s.bundle) { <p class="rp-quiet">{{ de ? 'Die Protokolle sind noch nicht angekommen. Das Gerät schickt sie, sobald es Internet hat.' : 'The logs have not arrived yet. The device sends them as soon as it is online.' }}</p> }
          </section>
          <p class="rp-quiet">{{ de ? 'Merke dir den Code, wenn du im Forum oder Discord darüber schreibst: so findet das Team die Protokolle.' : 'Mention the code when you write about it in the forum or on Discord: then the team finds the logs.' }}</p>
        } @else if (lookupFailed()) {
          <p class="rp-lead">{{ de ? 'Igor ist gerade nicht erreichbar. Bitte versuche es gleich noch einmal.' : 'Igor cannot be reached right now. Please try again in a moment.' }}</p>
          <p><button type="button" (click)="reload()">{{ de ? 'Noch einmal' : 'Try again' }}</button></p>
        } @else if (missing()) {
          <p class="rp-lead">{{ de ? 'Diesen Bericht gibt es nicht (mehr). Berichte werden nach einiger Zeit gelöscht.' : 'There is no such report (any more). Reports are deleted after a while.' }}</p>
        } @else { <p class="rp-lead">…</p> }
        <p><a href="/report">{{ de ? 'Anderen Code eingeben oder neu melden' : 'Enter another code or report something' }}</a></p>
      } @else {
        <section class="rp-card">
          <h2>{{ de ? 'Stand abfragen' : 'Look up a report' }}</h2>
          <form class="rp-row" (submit)="lookUp($event)">
            <input [attr.aria-label]="de ? 'Code' : 'Code'" placeholder="K7M3QX9PRT" maxlength="14" autocapitalize="characters" [value]="typed()" (input)="typed.set($any($event.target).value)" />
            <button type="submit" [disabled]="typed().trim().length < 6">{{ de ? 'Anzeigen' : 'Show' }}</button>
          </form>
        </section>
        <section class="rp-card">
          <h2>{{ de ? 'Etwas melden' : 'Report something' }}</h2>
          <p class="rp-quiet">{{ de ? 'Am einfachsten geht es direkt in QOpenHD oder im ImageWriter: „Problem melden“. Hier kannst du einen Bericht schicken, den dein Gerät auf einem USB-Stick gespeichert hat, oder einfach beschreiben, was passiert ist.'
            : 'The easiest way is right in QOpenHD or the ImageWriter: “Report a problem”. Here you can send a report your device saved to a USB stick, or just describe what happened.' }}</p>
          <form (submit)="send($event)">
            <label>{{ de ? 'Was ist passiert?' : 'What happened?' }}<textarea [disabled]="locked()" rows="5" maxlength="4000" [value]="text()" (input)="text.set($any($event.target).value)"></textarea></label>
            <label>{{ de ? 'Version (wenn bekannt)' : 'Version (if known)' }}<input [disabled]="locked()" maxlength="60" placeholder="2.6.4" [value]="version()" (input)="version.set($any($event.target).value)" /></label>
            <label>{{ de ? 'Protokoll-Datei (freiwillig, z. B. openhd-report-….tar.gz)' : 'Log file (optional, e.g. openhd-report-….tar.gz)' }}<input type="file" (change)="file.set($any($event.target).files?.[0] ?? null)" /></label>
            <label>{{ de ? 'Kontakt für Rückfragen (freiwillig, z. B. Discord-Name)' : 'Contact for questions (optional, e.g. Discord name)' }}<input [disabled]="locked()" maxlength="200" [value]="contact()" (input)="contact.set($any($event.target).value)" /></label>
            <p class="rp-quiet">{{ de ? 'Protokolle sieht nur das OpenHD-Team. Sie werden nach etwa 90 Tagen gelöscht; gehören sie zu einem offenen Problem, bleiben sie, bis es erledigt ist.' : 'Only the OpenHD team sees logs. They are deleted after about 90 days; if they belong to an open problem, they stay until it is solved.' }}</p>
            @if (held()) {
              <p class="rp-quiet">{{ de ? 'Der Bericht ' + held() + ' ist angekommen, nur die Datei fehlt noch. Text und Angaben sind schon gesendet.' : 'Report ' + held() + ' arrived, only the file is missing. Text and details are already sent.' }}
                <button type="button" class="rp-link" [disabled]="busy()" (click)="startOver()">{{ de ? 'Neu beginnen' : 'Start over' }}</button></p>
            }
            <button type="submit" [disabled]="!canSend()">{{ busy() ? (de ? 'Wird gesendet …' : 'Sending …') : (de ? 'Senden' : 'Send') }}</button>
            <p class="rp-error" role="alert">{{ error() }}</p>
          </form>
        </section>
      }
    </main>`,
  styles: [`
    :host { display: block; min-height: 100vh; background: #050d14; color: #dce8ef; font-family: system-ui, sans-serif; }
    .rp { max-width: 40rem; margin: 0 auto; padding: 1.5rem 1rem 3rem; }
    header { display: flex; align-items: center; gap: 1rem; margin-bottom: 1rem; img { width: 3rem; height: 3rem; } p { margin: 0; color: #8fa6b4; } h1 { margin: 0; font-size: 1.8rem; } }
    .rp-card { background: #08141e; border: 1px solid #1d3442; border-radius: 10px; padding: 1rem; margin: 0 0 1rem; h2 { margin: 0 0 .6rem; font-size: 1.15rem; } }
    .rp-lead { font-size: 1.1rem; } .rp-quiet { color: #8fa6b4; } .rp-error { color: #ff8a80; min-height: 1em; }
    .rp-code strong { letter-spacing: .08em; }
    .rp-steps { list-style: none; padding: 0; margin: .5rem 0 1rem; display: grid; gap: .35rem;
      li { color: #8fa6b4; } li.done { color: #dce8ef; i { color: #4cd07d; } } li.now { color: #fff; font-weight: 600; i { color: #5fd4ff; } } }
    .rp-row { display: flex; gap: .5rem; input { flex: 1; text-transform: uppercase; letter-spacing: .08em; } }
    label { display: flex; flex-direction: column; gap: .3rem; margin: 0 0 .8rem; color: #8fa6b4; }
    input, textarea { font: inherit; color: inherit; background: #050d14; border: 1px solid #315f77; border-radius: 6px; padding: .55rem .6rem; min-height: 2.6rem; }
    button { font: inherit; font-weight: 600; min-height: 2.6rem; padding: 0 1.2rem; border: 0; border-radius: 6px; background: #5fd4ff; color: #04121b; cursor: pointer; &:disabled { opacity: .5; cursor: default; } }
    a, .rp-link { color: #7fd8ff; } .rp-link { background: none; min-height: 0; padding: 0; font-weight: 400; text-decoration: underline; }
  `],
})
export class ReportPage {
  private readonly api = inject(ConfigService).apiBaseUrl;
  private readonly router = inject(Router);
  readonly de = typeof navigator !== 'undefined' && navigator.language?.startsWith('de');
  readonly code = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => (p.get('code') ?? '').toUpperCase())), { initialValue: '' });
  readonly state = signal<ReportState | null>(null);
  readonly missing = signal(false);
  readonly lookupFailed = signal(false);
  /** Each lookup, so that a slow earlier answer cannot show another report */
  private lookup = 0;
  /** Igor has the report but not yet the file: the next try only sends the file */
  private receipt: (Received & { file: File }) | null = null;
  /** The code Igor already has: then the text cannot change any more */
  readonly held = signal('');
  readonly locked = computed(() => this.busy() || !!this.held());
  startOver(): void { if (this.busy()) return; this.receipt = null; this.held.set(''); this.error.set(''); }
  readonly typed = signal(''); readonly text = signal(''); readonly version = signal(''); readonly contact = signal('');
  readonly file = signal<File | null>(null);
  readonly busy = signal(false); readonly error = signal('');
  readonly canSend = computed(() => !this.busy() && (this.text().trim().length > 0 || !!this.file()));

  constructor() {
    // The same page for different codes: load again when the address changes
    inject(ActivatedRoute).paramMap.subscribe(() => void this.load());
  }

  reload(): void { void this.load(); }

  private async load(): Promise<void> {
    const mine = ++this.lookup, code = this.code();
    this.state.set(null); this.missing.set(false); this.lookupFailed.set(false);
    if (!code) return;
    if (!LIVE) { this.state.set({ ...EXAMPLE, code }); return; }
    try {
      const r = await fetch(`${this.api}/reports/${encodeURIComponent(code)}`);
      // Only 404 means there is no such report; 429, 5xx and no network are passing
      const result = r.ok ? await r.json() as ReportState : null;
      if (mine !== this.lookup) return;
      if (result) this.state.set(result); else if (r.status === 404) this.missing.set(true); else this.lookupFailed.set(true);
    } catch { if (mine === this.lookup) this.lookupFailed.set(true); }
  }

  lookUp(event: Event): void {
    event.preventDefault();
    void this.router.navigate(['/report', this.typed().trim().toUpperCase().replace(/[^A-Z0-9]/g, '')]);
  }

  steps(s: ReportState): { label: string; done: boolean; now: boolean }[] {
    const at = { NEW: 0, SEEN: 1, IGNORED: 1, LINKED: 2, FIXED: 3 }[s.state];
    const labels = this.de ? ['Angekommen', 'Vom Team angesehen', 'Einem bekannten Problem zugeordnet', 'Behoben'] : ['Received', 'Seen by the team', 'Linked to a known problem', 'Fixed'];
    return labels.map((label, i) => ({ label, done: i < at || (i === at && s.state === 'FIXED'), now: i === at && s.state !== 'FIXED' }));
  }

  say(s: ReportState): string {
    const fix = s.fixedIn ? (this.de ? ` Der Fix steckt in Version ${s.fixedIn}.` : ` The fix is in version ${s.fixedIn}.`) : '';
    switch (s.state) {
      case 'NEW': return this.de ? 'Danke! Das Team schaut sich den Bericht an.' : 'Thank you! The team will look at it.';
      case 'SEEN': return this.de ? 'Das Team hat den Bericht angesehen.' : 'The team has looked at the report.';
      case 'LINKED': return (this.de ? 'Der Fehler ist bekannt, das Team arbeitet daran.' : 'The fault is known and the team is working on it.') + fix;
      case 'FIXED': return (this.de ? 'Behoben!' : 'Fixed!') + fix;
      case 'IGNORED': return this.de ? 'Das Team konnte daraus keinen Fehler ableiten. Wenn er wieder auftritt, melde ihn gern noch einmal mit mehr Details.' : 'The team could not find a fault in it. If it happens again, please report it once more with more details.';
    }
  }

  day(d: string): string { return new Date(d).toLocaleString(this.de ? 'de' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }); }

  async send(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canSend()) return;
    this.busy.set(true); this.error.set('');
    const file = this.file();
    const manifest = {
      format: 1, source: 'web', app: { name: 'Igor', version: '' }, openhd: this.version().trim(), side: '',
      text: this.text().trim() || (this.de ? '(nur Datei)' : '(file only)'), contact: this.contact().trim(),
      files: file ? [{ name: file.name, size: file.size, what: 'archive' }] : [], createdAt: Math.floor(Date.now() / 1000),
    };
    try {
      if (!LIVE) { await this.router.navigate(['/report', EXAMPLE.code]); return; }
      let got: Received;
      if (file && this.receipt?.file === file) got = this.receipt;
      else {
        const r = await fetch(`${this.api}/reports`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(manifest) });
        if (!r.ok) throw new Error(r.status === 429 ? 'later' : 'failed');
        got = await r.json() as Received;
        if (file) { this.receipt = { ...got, file }; this.held.set(got.code); }
      }
      if (file) {
        if (file.size > got.maxSize) throw new Error('size');
        const u = await fetch(`${this.api}/reports/${got.code}/bundle?${new URLSearchParams({ name: file.name })}`,
          { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'X-Igor-Report-Key': got.key }, body: file });
        // 409: it arrived on an earlier try whose answer was lost
        if (!u.ok && u.status !== 409) throw new Error(u.status === 413 ? 'size' : 'file');
        this.receipt = null; this.held.set('');
      }
      await this.router.navigate(['/report', got.code]);
    } catch (e) {
      const why = (e as Error).message;
      this.error.set(why === 'size' ? (this.de ? 'Die Datei ist zu groß.' : 'The file is too large.')
        : why === 'file' ? (this.de ? `Der Bericht ${this.receipt?.code} ist angekommen, die Datei noch nicht. „Senden“ versucht nur die Datei noch einmal.` : `Report ${this.receipt?.code} arrived, the file did not yet. “Send” tries only the file again.`)
        : why === 'later' ? (this.de ? 'Gerade kommen zu viele Berichte. Bitte versuche es später noch einmal.' : 'Too many reports right now. Please try again later.')
        : (this.de ? 'Das hat nicht geklappt. Bitte versuche es noch einmal.' : 'That did not work. Please try again.'));
    } finally { this.busy.set(false); }
  }
}
