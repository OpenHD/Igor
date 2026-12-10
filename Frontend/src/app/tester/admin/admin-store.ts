import { Injectable, Injector, computed, effect, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Apollo, gql } from 'apollo-angular';
import { firstValueFrom } from 'rxjs';
import {
  CreateImageDocument, CreateImagesListDocument, CreateOsCategoryDocument, CreateUserDocument, DeleteImageDocument, DeleteImagesListDocument, DeleteOsCategoryDocument,
  DeleteUserDocument, ImageFragment, UpdateImagePartialDocument,
  UpdateImagesListPartialDocument, UpdateOsCategoryPartialDocument, UpdateUserDocument, UpdateUserPasswordDocument,
} from '../../graphql/generated';
import { AuthService } from '../../services/auth.service';
import { LIVE } from '../tester-live';
import { ReleaseStore } from './release-store';

// The same fields as Igor's GraphQL schema. In the demo, all values are invented.
export type Role = 'USER' | 'ADMIN' | 'OWNER';
export interface ImageUrl { url: string; isDefault: boolean; /** null: not checked yet */ isAvailable: boolean | null; }
export interface Image { id: string; name: string; description: string; icon: string; urls: ImageUrl[]; extractSize: number; extractSha256: string; imageDownloadSize: number;
  isEnabled: boolean; releaseDate: string; redirectsCount: number; categoryId: string; imagesLists: string[]; }
export interface Category { id: string; name: string; description: string; icon: string; }
export interface ImagesList { id: string; name: string; endpoint: string; description: string; latestVersion: string; url: string; }
export interface User { id: string; username: string; roles: Role[]; githubLogin?: string | null; }
interface State { images: Image[]; /** In the order they are shown. */ categories: Category[]; lists: ImagesList[]; users: User[]; me: string; view: 'grid' | 'list'; }

const KEY = 'igor-admin-mockup-1', VIEW = 'igor-admin-view';
function fresh(): State {
  const image = (id: string, name: string, categoryId: string, lists: string[], downloads: number, up: (boolean | null)[], isEnabled = true): Image => ({
    id, name, description: 'Example image', icon: '', categoryId, imagesLists: lists, redirectsCount: downloads, isEnabled, releaseDate: '2026-12-05', extractSha256: '', extractSize: 8_000_000_000, imageDownloadSize: 1_900_000_000,
    urls: up.map((isAvailable, i) => ({ url: `https://mirror${i + 1}.example.org/${id}.img.xz`, isDefault: i === 0, isAvailable })) });
  return {
    categories: [{ id: 'c1', name: 'Raspberry Pi', description: 'Air and ground', icon: '' }, { id: 'c2', name: 'Radxa', description: 'Zero 3W and Rock 5', icon: '' }, { id: 'c3', name: 'X20 / X21', description: 'OpenHD hardware', icon: '' }],
    lists: [{ id: 'l1', name: 'Stable', endpoint: 'stable', description: 'For everyone', latestVersion: '2.0.9', url: 'https://example.org/imagewriter' }, { id: 'l2', name: 'Development', endpoint: 'development', description: 'For testers', latestVersion: '2.0.9', url: 'https://example.org/imagewriter' }],
    images: [image('i1', 'Pi 4, stable 2.6.4', 'c1', ['l1'], 1204, [true, true]), image('i2', 'Pi 4, test version 12', 'c1', ['l2'], 63, [true]), image('i3', 'Radxa Zero 3W, stable 2.6.4', 'c2', ['l1'], 388, [true, false]),
      image('i4', 'Rock 5, test version 12', 'c2', ['l2'], 15, [false]), image('i5', 'X20, stable 2.6.4', 'c3', ['l1', 'l2'], 771, [true, true]), image('i6', 'X21, test version 11', 'c3', ['l2'], 30, [true], false)],
    users: [{ id: 'u1', username: 'owner', roles: ['OWNER'] }, { id: 'u2', username: 'admin', roles: ['ADMIN'] }, { id: 'u3', username: 'helper', roles: ['USER'] }],
    me: 'u1', view: 'grid',
  };
}
function read(key: string): string { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } }
function load(): State {
  if (LIVE) return { images: [], categories: [], lists: [], users: [], me: '', view: read(VIEW) === 'list' ? 'list' : 'grid' };
  try { return { ...fresh(), ...JSON.parse(read(KEY) || '{}') }; } catch { return fresh(); }
}
const image = (x: ImageFragment): Image => ({ id: x.id, name: x.name, description: x.description, icon: x.icon, extractSize: x.extractSize, extractSha256: x.extractSha256 ?? '',
  imageDownloadSize: x.imageDownloadSize, isEnabled: x.isEnabled, releaseDate: x.releaseDate, redirectsCount: x.redirectsCount ?? 0, categoryId: x.category?.id ?? '',
  imagesLists: (x.imagesLists ?? []).filter((l): l is string => l !== null).map(String), urls: x.urls.map(u => ({ url: u.url, isDefault: u.isDefault, isAvailable: u.isAvailable })) });
/** Everything at once: Igor allows only so many requests per minute. Users only for those who may see them. */
const ALL = gql`
  query AdminAll {
    images { id name description icon urls { url isAvailable isDefault } extractSize extractSha256 imageDownloadSize isEnabled releaseDate redirectsCount imagesLists category { id } }
    osCategories { id name description icon position }
    imagesLists { id name endpoint description latestVersion url }
    users { id username roles githubLogin }
  }`;
/** Igor numbers its lists. */
const listIds = (ids: string[]) => ids.map(Number);

/** What Igor manages: images, categories, lists, users. Live with Igor, in the demo in this browser only. */
@Injectable({ providedIn: 'root' })
export class AdminStore {
  private readonly injector = inject(Injector);
  /** Only with a real Igor: the demo needs no GraphQL client. */
  private get apollo(): Apollo { return this.injector.get(Apollo); }
  private get auth(): AuthService { return this.injector.get(AuthService); }
  readonly live = LIVE;
  readonly s = signal<State>(load());
  /** Signed in to Igor, by name. Only known after loading. */
  private readonly myself = signal<{ username: string; roles: Role[] } | null>(null);
  readonly loaded = signal(!LIVE);
  /** Why the last change did not work. */
  readonly error = signal('');
  readonly me = computed((): User | undefined => {
    if (!LIVE) return this.s().users.find(u => u.id === this.s().me);
    const m = this.myself();
    return m ? this.s().users.find(u => u.username === m.username) ?? { id: '', ...m } : undefined;
  });
  /** The same rules as in Igor. */
  readonly canManage = computed(() => !!this.me()?.roles.some(r => r !== 'USER'));
  readonly isOwner = computed(() => !!this.me()?.roles.includes('OWNER'));
  private loading?: Promise<void>;
  constructor() {
    effect(() => { const s = this.s(); try { if (LIVE) localStorage.setItem(VIEW, s.view); else localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } });
  }
  set(p: Partial<State>): void { this.s.update(s => ({ ...s, ...p })); }
  newId(): string { return `n${Date.now()}`; }
  put<T extends { id: string }>(all: T[], x: T): T[] { return all.some(y => y.id === x.id) ? all.map(y => y.id === x.id ? x : y) : [...all, x]; }
  isNew(id: string): boolean { return /^n\d+$/.test(id); }

  // Signing in
  signedIn(): boolean { return LIVE ? this.auth.isAuthenticated() : !!this.me(); }
  async signIn(username: string, password: string): Promise<'ok' | 'wrong' | 'later'> {
    try { await firstValueFrom(this.auth.login(username, password)); }
    catch (e) { const status = (e as { status?: number }).status; return status === 401 || status === 403 || status === 400 ? 'wrong' : 'later'; }
    this.loading = undefined;
    return 'ok';
  }
  /** Back from GitHub with a token for Igor. */
  useToken(token: string): void {
    try { localStorage.setItem('auth_token', token); } catch { /* private mode */ }
    this.loading = undefined; this.auth.fetchCurrentUser();
  }
  signOut(): void {
    if (!LIVE) { this.set({ me: '' }); return; }
    try { localStorage.removeItem('auth_token'); } catch { /* private mode */ }
    this.loading = undefined; this.myself.set(null); this.loaded.set(false);
    this.set({ images: [], categories: [], lists: [], users: [] });
    // Nothing of this account stays for the next one
    this.injector.get(ReleaseStore).reset();
    void this.apollo.client.clearStore();
  }
  /** Once per sign-in, before the first admin page. */
  ensure(): Promise<void> { return LIVE ? this.loading ??= this.reload() : Promise.resolve(); }
  async reload(): Promise<void> {
    if (!LIVE) return;
    try {
      const [who, all] = await Promise.all([
        firstValueFrom(this.auth.whoAmI()),
        firstValueFrom(this.apollo.query<{ images: ImageFragment[]; osCategories: (Category & { position: number })[]; imagesLists: ImagesList[]; users: User[] | null }>({ query: ALL, fetchPolicy: 'network-only', errorPolicy: 'all' })),
      ]);
      const d = all.data;
      if (!d?.images || !d.osCategories || !d.imagesLists) throw all.error ?? new Error('Igor could not be reached.');
      this.myself.set({ username: who.username, roles: who.roles.filter((r): r is Role => ['USER', 'ADMIN', 'OWNER'].includes(r)) });
      this.set({
        images: d.images.map(image),
        categories: [...d.osCategories].sort((a, b) => a.position - b.position).map(({ id, name, description, icon }) => ({ id, name, description, icon })),
        lists: d.imagesLists.map(({ id, name, endpoint, description, latestVersion, url }) => ({ id, name, endpoint, description, latestVersion, url })),
        users: d.users?.map(({ id, username, roles }) => ({ id, username, roles: [...roles] })) ?? [],
      });
      this.loaded.set(true); this.error.set('');
    } catch (e) { this.loading = undefined; this.error.set(this.why(e)); throw e; }
  }
  private why(e: unknown): string {
    const m = (e as { message?: string })?.message ?? '';
    return m.includes('Access Denied') || m.includes('Forbidden') ? 'Not allowed for your account.' : m.length && m.length < 200 ? m : 'Igor could not be reached.';
  }
  /** Igor first, then shown here. False if Igor refused. */
  private async change(local: () => void, remote: () => Promise<unknown>): Promise<boolean> {
    if (!LIVE) { local(); return true; }
    try { await remote(); this.error.set(''); } catch (e) { this.error.set(this.why(e)); return false; }
    try { await this.reload(); } catch { /* shown */ }
    return true;
  }
  private send(mutation: Parameters<Apollo['mutate']>[0]['mutation'], variables: Record<string, unknown>): Promise<unknown> {
    return firstValueFrom(this.apollo.mutate({ mutation, variables }));
  }

  // Images
  saveImage(x: Image): Promise<boolean> {
    const fields = { name: x.name, description: x.description, icon: x.icon, urls: x.urls.map(({ url, isDefault }) => ({ url, isDefault })), extractSize: x.extractSize,
      extractSha256: x.extractSha256 || null, imageDownloadSize: x.imageDownloadSize, isEnabled: x.isEnabled, categoryId: x.categoryId || null, imagesLists: listIds(x.imagesLists) };
    return this.change(() => this.set({ images: this.put(this.s().images, x) }),
      () => this.isNew(x.id) ? this.send(CreateImageDocument, { input: fields }) : this.send(UpdateImagePartialDocument, { id: x.id, input: { ...fields, removeCategory: !x.categoryId } }));
  }
  patchImage(id: string, p: Partial<Image>): Promise<boolean> {
    const input: Record<string, unknown> = { ...p };
    if (p.categoryId === '') { delete input['categoryId']; input['removeCategory'] = true; }
    if (p.imagesLists) input['imagesLists'] = listIds(p.imagesLists);
    // Remember the switch right away, so it does not jump back while Igor answers.
    const before = this.s().images;
    this.set({ images: before.map(x => x.id === id ? { ...x, ...p } : x) });
    return this.change(() => undefined, () => this.send(UpdateImagePartialDocument, { id, input })).then(ok => { if (!ok) this.set({ images: before }); return ok; });
  }
  removeImage(id: string): Promise<boolean> {
    return this.change(() => this.set({ images: this.s().images.filter(x => x.id !== id) }), () => this.send(DeleteImageDocument, { id }));
  }

  // Categories
  saveCategory(c: Category): Promise<boolean> {
    return this.change(() => this.set({ categories: this.put(this.s().categories, c) }),
      () => this.isNew(c.id) ? this.send(CreateOsCategoryDocument, { input: { name: c.name, description: c.description, icon: c.icon } })
        : this.send(UpdateOsCategoryPartialDocument, { input: { id: c.id, name: c.name, description: c.description, icon: c.icon } }));
  }
  moveCategory(from: number, to: number): Promise<boolean> {
    const all = [...this.s().categories], [c] = all.splice(from, 1);
    if (!c || from === to) return Promise.resolve(true);
    all.splice(to, 0, c);
    const before = this.s().categories;
    this.set({ categories: all });
    return this.change(() => undefined, () => this.send(UpdateOsCategoryPartialDocument, { input: { id: c.id, position: to } })).then(ok => { if (!ok) this.set({ categories: before }); return ok; });
  }
  removeCategory(id: string): Promise<boolean> {
    return this.change(() => this.set({ categories: this.s().categories.filter(x => x.id !== id), images: this.s().images.map(x => x.categoryId === id ? { ...x, categoryId: '' } : x) }),
      () => this.send(DeleteOsCategoryDocument, { id }));
  }

  // Lists
  saveList(l: ImagesList): Promise<boolean> {
    const fields = { name: l.name, endpoint: l.endpoint, description: l.description, latestVersion: l.latestVersion, url: l.url };
    return this.change(() => this.set({ lists: this.put(this.s().lists, l) }),
      () => this.isNew(l.id) ? this.send(CreateImagesListDocument, { input: { ...fields, imageIds: [] } }) : this.send(UpdateImagesListPartialDocument, { id: l.id, input: fields }));
  }
  removeList(id: string): Promise<boolean> {
    return this.change(() => this.set({ lists: this.s().lists.filter(x => x.id !== id), images: this.s().images.map(x => ({ ...x, imagesLists: x.imagesLists.filter(l => l !== id) })) }),
      () => this.send(DeleteImagesListDocument, { id }));
  }

  // Users
  saveUser(u: User, password: string): Promise<boolean> {
    return this.change(() => this.set({ users: this.put(this.s().users, u) }),
      () => this.isNew(u.id) ? this.send(CreateUserDocument, { input: { username: u.username, password, roles: u.roles } }) : this.send(UpdateUserDocument, { id: u.id, input: { username: u.username, roles: u.roles } }));
  }
  setPassword(id: string, password: string): Promise<boolean> { return this.change(() => undefined, () => this.send(UpdateUserPasswordDocument, { id, newPassword: password })); }
  removeUser(id: string): Promise<boolean> { return this.change(() => this.set({ users: this.s().users.filter(x => x.id !== id) }), () => this.send(DeleteUserDocument, { id })); }
  canDelete(u: User): boolean { return this.isOwner() && u.id !== this.me()?.id && !u.roles.includes('OWNER'); }

  /** Only full addresses can be shown. */
  icon(icon: string): string { return /^(https?:)?\/\//.test(icon) || icon.startsWith('/') ? icon : ''; }
  up(x: Image): number { return x.urls.filter(u => u.isAvailable).length; }
  bytes(n: number): string { if (!n) return ''; const i = Math.min(4, Math.floor(Math.log10(n) / 3)); return `${(n / 1000 ** i).toFixed(i ? 1 : 0)} ${['B', 'kB', 'MB', 'GB', 'TB'][i]}`; }
}

/** Signed in, and what Igor has is loaded. */
export const adminGuard: CanActivateFn = async (_, state) => {
  const a = inject(AdminStore), router = inject(Router), login = router.createUrlTree(['/test/admin/login'], { queryParams: { next: state.url } });
  if (!a.signedIn()) return login;
  a.error.set('');
  try { await a.ensure(); } catch { if (!a.signedIn()) return login; }
  return true;
};
/** After adminGuard: who it is, is known only once loaded. */
export const usersGuard: CanActivateFn = async () => {
  const a = inject(AdminStore), router = inject(Router);
  await a.ensure().catch(() => undefined);
  return a.canManage() || router.createUrlTree(['/test/team/downloads']);
};
