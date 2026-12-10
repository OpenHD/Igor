import { Injectable, inject, signal } from '@angular/core';
import { Attachment, AttachmentType } from './tester-data';
import { LIVE, TesterLive } from './tester-live';

const LONGEST = 2560;
/** What a file probably is. Igor looks inside and decides. */
export function typeOf(name: string, mime = ''): AttachmentType {
  if (/^image\/(jpeg|png|gif|webp)/.test(mime) || /\.(jpe?g|png|gif|webp)$/i.test(name)) return 'IMAGE';
  if (mime.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv)$/i.test(name)) return 'VIDEO';
  return /\.(log|txt|json|csv|conf|ini|cfg|md|gz)$/i.test(name) && !/\.tar\.gz$/i.test(name) ? 'LOG' : 'OTHER';
}
export function sizeText(bytes: number): string {
  return !bytes ? '' : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}
export type Level = '' | 'error' | 'warn';
export interface Line { n: number; text: string; level: Level; }
/** Lines of a log, without colour codes. */
export function parseLog(text: string): Line[] {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\r?\n$/, '').split(/\r?\n/).map((t, i) => ({ n: i + 1, text: t,
    level: /\b(error|err|fatal|panic|failed|failure|segfault|segmentation fault|exception|critical)\b/i.test(t) && !/\b(0|no) errors?\b/i.test(t) ? 'error' : /\bwarn(ing)?\b/i.test(t) ? 'warn' : '' }));
}

/** Attached photos, videos and logs: sends them and fetches them again. In the demo they stay in the memory of this page. */
@Injectable({ providedIn: 'root' })
export class TesterFileService {
  private readonly live = inject(TesterLive);
  readonly settings = signal({ enabled: !LIVE, maxSize: 100 * 1048576 });
  private readonly local = new Map<string, Blob>();
  private readonly blobs = new Map<string, Promise<Blob>>();
  private readonly urls = new Map<string, Promise<string>>();
  private count = 0;
  constructor() { if (LIVE) this.live.fileSettings().then(x => this.settings.set(x), () => undefined); }

  /** Throws 'size', 'picture' or 'failed'. */
  async add(file: File, progress: (percent: number) => void): Promise<Attachment> {
    let blob: Blob = file, name = file.name || 'photo.jpg';
    if (/^image\/(jpeg|png|webp)/.test(file.type)) {
      const small = await shrink(file);
      if (!small) throw 'picture';
      blob = small; name = name.replace(/\.[^.]*$/, '') + '.jpg';
    }
    if (blob.size > this.settings().maxSize) throw 'size';
    let a: Attachment;
    if (LIVE) a = await this.live.upload(blob, name, progress);
    else a = { id: `local-${Date.now()}-${this.count++}`, name, type: typeOf(name, file.type), size: blob.size };
    this.local.set(a.id, blob);
    return a;
  }
  blob(a: Attachment): Promise<Blob> {
    const here = this.local.get(a.id);
    if (here) return Promise.resolve(here);
    if (!LIVE || !a.id) return Promise.reject(new Error('gone'));
    let p = this.blobs.get(a.id);
    if (!p) { p = this.live.file(a.id); this.blobs.set(a.id, p); p.catch(() => this.blobs.delete(a.id)); }
    return p;
  }
  /** For a picture, a video or a download. */
  url(a: Attachment): Promise<string> {
    let p = this.urls.get(a.id);
    if (!p) { p = this.blob(a).then(b => URL.createObjectURL(b)); this.urls.set(a.id, p); p.catch(() => this.urls.delete(a.id)); }
    return p;
  }
  /** Also of a packed log. Not more than 20 MB of it. */
  async text(a: Attachment): Promise<{ text: string; cut: boolean }> {
    const blob = await this.blob(a), packed = /\.gz$/i.test(a.name);
    const reader = (packed ? blob.stream().pipeThrough(new DecompressionStream('gzip')) : blob.stream()).getReader();
    const decoder = new TextDecoder();
    let text = '', size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text: text + decoder.decode(), cut: false };
      size += value.length; text += decoder.decode(value, { stream: true });
      if (size > 20 * 1048576) { reader.cancel(); return { text, cut: true }; }
    }
  }
}

/** Draws the picture again: smaller, and without the place where it was taken. */
async function shrink(file: Blob): Promise<Blob | null> {
  try {
    const image = await createImageBitmap(file), k = Math.min(1, LONGEST / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * k)); canvas.height = Math.max(1, Math.round(image.height * k));
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    return await new Promise(done => canvas.toBlob(done, 'image/jpeg', .88));
  } catch { return null; }
}
