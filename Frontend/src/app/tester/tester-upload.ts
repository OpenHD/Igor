import { Component, inject, model, signal } from '@angular/core';
import { Attachment } from './tester-data';
import { TesterFileService, sizeText } from './tester-files';
import { TesterThumb } from './tester-gallery';
import { LIVE } from './tester-live';
import { TesterStore } from './tester-store';

interface Going { n: number; name: string; percent: number; error: string; file: File; }

/** Attach files: choose, drop anywhere on the page, or paste a screenshot. */
@Component({
  selector: 'app-tester-upload',
  imports: [TesterThumb],
  host: { '(document:paste)': 'paste($event)', '(document:dragover)': 'over($event)', '(document:dragleave)': 'out($event)', '(document:drop)': 'drop($event)' },
  template: `
    @if (service.settings().enabled) {
      <div class="t-upload" [class.over]="dragging()">
        @for (f of files(); track f.id + $index) {
          <span class="t-filechip"><app-tester-thumb [file]="f" /><span class="t-fname">{{ f.name }}<small>{{ size(f.size) }}</small></span>
            <button type="button" class="t-icon" [attr.aria-label]="store.l('Remove', 'Entfernen') + ': ' + f.name" (click)="remove($index)"><i class="bi bi-x-lg" aria-hidden="true"></i></button></span>
        }
        @for (g of going(); track g.n) {
          <span class="t-filechip t-going" [class.failed]="g.error"><span class="t-fname">{{ g.name }}<small role="status">{{ g.error || store.l('Sending', 'Wird gesendet') + ' ' + g.percent + ' %' }}</small>@if (!g.error) { <progress max="100" [value]="g.percent"></progress> }</span>
            @if (g.error) { @if (g.file.size) { <button type="button" class="t-icon" [attr.aria-label]="store.l('Try again', 'Noch einmal') + ': ' + g.name" (click)="again(g)"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i></button> }
              <button type="button" class="t-icon" [attr.aria-label]="store.l('Remove', 'Entfernen') + ': ' + g.name" (click)="forget(g.n)"><i class="bi bi-x-lg" aria-hidden="true"></i></button> }</span>
        }
        <label class="t-add t-file"><i class="bi bi-paperclip" aria-hidden="true"></i> <span class="t-hover">{{ dragging() ? store.l('Drop here', 'Hier loslassen') : store.l('Photo, video or log', 'Foto, Video oder Log') }}</span><input type="file" multiple (change)="choose($event)" /></label>
      </div>
      @if (live) { <p class="t-quiet">{{ store.l('Everyone sees photos. Only the team sees videos and logs.', 'Fotos sehen alle. Videos und Logs sieht nur das Team.') }}</p> }
    }`,
})
export class TesterUpload {
  readonly store = inject(TesterStore);
  readonly service = inject(TesterFileService);
  readonly files = model.required<Attachment[]>();
  /** Something is still being sent. */
  readonly busy = model(false);
  readonly going = signal<Going[]>([]);
  readonly dragging = signal(false);
  readonly live = LIVE;
  readonly size = sizeText;
  private n = 0;
  choose(event: Event): void { const input = event.target as HTMLInputElement; this.add([...(input.files ?? [])]); input.value = ''; }
  paste(event: ClipboardEvent): void { const f = [...(event.clipboardData?.files ?? [])]; if (f.length) { event.preventDefault(); this.add(f); } }
  private hasFiles(e: DragEvent): boolean { return !!e.dataTransfer?.types.includes('Files'); }
  over(e: DragEvent): void { if (this.hasFiles(e)) { e.preventDefault(); this.dragging.set(true); } }
  out(e: DragEvent): void { if (!e.relatedTarget) this.dragging.set(false); }
  drop(e: DragEvent): void { this.dragging.set(false); if (this.hasFiles(e)) { e.preventDefault(); this.add([...e.dataTransfer!.files]); } }
  remove(i: number): void { this.files.update(all => all.filter((_, n) => n !== i)); }
  forget(n: number): void { this.going.update(all => all.filter(g => g.n !== n)); this.look(); }
  again(g: Going): void { this.forget(g.n); this.add([g.file]); }
  add(list: File[]): void { if (this.service.settings().enabled) for (const file of list) this.send(file); }
  private look(): void { this.busy.set(this.going().some(g => !g.error)); }
  private async send(file: File): Promise<void> {
    const n = ++this.n, l = this.store.l.bind(this.store), patch = (p: Partial<Going>) => this.going.update(all => all.map(g => g.n === n ? { ...g, ...p } : g));
    this.going.update(all => [...all, { n, name: file.name, percent: 0, error: '', file }]); this.look();
    try {
      const a = await this.service.add(file, percent => patch({ percent }));
      // Removed from the page meanwhile: do not bring it back.
      if (this.going().some(g => g.n === n)) this.files.update(all => [...all, a]);
      this.forget(n);
    } catch (e) {
      patch({ error: e === 'size' ? l('Too large, at most', 'Zu groß, höchstens') + ' ' + sizeText(this.service.settings().maxSize) : e === 'picture' ? l('This picture cannot be read.', 'Dieses Bild lässt sich nicht lesen.') : l('Not sent. Try again.', 'Nicht gesendet. Versuch es noch einmal.') });
      this.look();
    }
  }
}
