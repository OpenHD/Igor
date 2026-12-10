import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { CanActivateFn, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AdminStore } from '../admin/admin-store';
import { LIVE } from '../tester-live';
import { Place, SETTINGS } from '../tester-places';
import { TesterStore } from '../tester-store';

/** Which settings someone may see: admins all, the team only the invitations */
export function settingsFor(admin: AdminStore): Place[] {
  return SETTINGS.filter(p => (LIVE || !p.live) && (!p.admin || !LIVE || admin.signedIn()) && (!p.manage || admin.canManage()));
}

/** /test/team/settings on its own opens the first one */
export const firstSetting: CanActivateFn = () => {
  const first = settingsFor(inject(AdminStore))[0];
  return inject(Router).parseUrl(first?.link ?? '/test/team');
};

/** Everything that is set up once: a side bar like the settings of a GitHub repository, the page next to it. */
@Component({
  selector: 'app-team-settings',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <div class="w-settings">
      <nav class="w-setnav" [attr.aria-label]="t.l('Settings', 'Einstellungen')">
        @for (g of groups(); track g.label) {
          @if (g.label) { <h2>{{ g.label }}</h2> }
          @for (p of g.items; track p.link) {
            <a [routerLink]="p.link" routerLinkActive="on" [attr.aria-current]="here() === p.link ? 'page' : null"><i class="bi {{ p.icon }}" aria-hidden="true"></i> {{ t.t(p.label) }}</a>
          }
        }
      </nav>
      <div class="w-setpage"><router-outlet /></div>
    </div>`,
})
export class TeamSettings {
  readonly t = inject(TesterStore);
  private readonly admin = inject(AdminStore);
  private readonly router = inject(Router);
  private readonly url = toSignal(this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(e => e.urlAfterRedirects)), { initialValue: this.router.url });
  readonly here = computed(() => this.items().map(p => p.link).filter(l => this.url().startsWith(l)).sort((a, b) => b.length - a.length)[0]);
  private readonly items = computed(() => { this.admin.me(); return settingsFor(this.admin); });
  /** Grouped as on GitHub: what Igor offers, where files live and how they are built, who may do what, and what is left from before */
  readonly groups = computed(() => {
    const of = (...links: string[]) => this.items().filter(p => links.some(l => p.link.endsWith('/' + l)));
    return [
      { label: '', items: of('devices', 'apps') },
      { label: this.t.l('Files and builds', 'Dateien und Builds'), items: of('storage', 'retention', 'ci') },
      { label: this.t.l('Access', 'Zugang'), items: of('testers', 'users', 'github') },
      { label: this.t.l('Older pages', 'Ältere Seiten'), items: this.items().filter(p => p.old) },
    ].filter(g => g.items.length);
  });
}
