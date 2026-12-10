import { Injectable, signal } from '@angular/core';

export interface Crumb { label: string; link?: string; query?: Record<string, string>; }

/**
 * The path above the title, e.g. Releases / 3.0 Albatros / 3.0.0. Pages that show one thing name it here;
 * it counts only for the address it was set for, so a page left behind cannot leave its name on the next one.
 */
@Injectable({ providedIn: 'root' })
export class TeamHere {
  readonly now = signal<{ url: string; trail: Crumb[]; title: string } | null>(null);
  set(url: string, trail: Crumb[], title: string): void {
    const cur = this.now();
    if (cur && cur.url === url && cur.title === title && JSON.stringify(cur.trail) === JSON.stringify(trail)) return;
    this.now.set({ url, trail, title });
  }
}
