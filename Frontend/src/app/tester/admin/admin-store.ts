import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

// The same fields as Igor's GraphQL schema, so that this can be connected later. All values are invented.
export type Role = 'USER' | 'ADMIN' | 'OWNER';
export interface ImageUrl { url: string; isDefault: boolean; /** null: not checked yet */ isAvailable: boolean | null; }
export interface Image { id: string; name: string; description: string; icon: string; urls: ImageUrl[]; extractSize: number; extractSha256: string; imageDownloadSize: number;
  isEnabled: boolean; releaseDate: string; redirectsCount: number; categoryId: string; imagesLists: string[]; }
export interface Category { id: string; name: string; description: string; icon: string; }
export interface ImagesList { id: string; name: string; endpoint: string; description: string; latestVersion: string; url: string; }
export interface User { id: string; username: string; roles: Role[]; }
interface State { images: Image[]; /** In the order they are shown. */ categories: Category[]; lists: ImagesList[]; users: User[]; me: string; view: 'grid' | 'list'; }

const KEY = 'igor-admin-mockup-1';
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
function load(): State { try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return fresh(); } }

/** Mockup of what Igor manages today: lives in this browser only. */
@Injectable({ providedIn: 'root' })
export class AdminStore {
  readonly s = signal<State>(load());
  readonly me = computed(() => this.s().users.find(u => u.id === this.s().me));
  /** The same rules as in Igor. */
  readonly canManage = computed(() => !!this.me()?.roles.some(r => r !== 'USER'));
  readonly isOwner = computed(() => !!this.me()?.roles.includes('OWNER'));
  constructor() { effect(() => { const v = JSON.stringify(this.s()); try { localStorage.setItem(KEY, v); } catch { /* private mode */ } }); }
  set(p: Partial<State>): void { this.s.update(s => ({ ...s, ...p })); }
  newId(): string { return `n${Date.now()}`; }
  put<T extends { id: string }>(all: T[], x: T): T[] { return all.some(y => y.id === x.id) ? all.map(y => y.id === x.id ? x : y) : [...all, x]; }
  patchImage(id: string, p: Partial<Image>): void { this.set({ images: this.s().images.map(x => x.id === id ? { ...x, ...p } : x) }); }
  removeImage(id: string): void { this.set({ images: this.s().images.filter(x => x.id !== id) }); }
  removeCategory(id: string): void { this.set({ categories: this.s().categories.filter(x => x.id !== id), images: this.s().images.map(x => x.categoryId === id ? { ...x, categoryId: '' } : x) }); }
  removeList(id: string): void { this.set({ lists: this.s().lists.filter(x => x.id !== id), images: this.s().images.map(x => ({ ...x, imagesLists: x.imagesLists.filter(l => l !== id) })) }); }
  canDelete(u: User): boolean { return this.isOwner() && u.id !== this.s().me && !u.roles.includes('OWNER'); }
  up(x: Image): number { return x.urls.filter(u => u.isAvailable).length; }
  bytes(n: number): string { if (!n) return ''; const i = Math.min(4, Math.floor(Math.log10(n) / 3)); return `${(n / 1000 ** i).toFixed(i ? 1 : 0)} ${['B', 'kB', 'MB', 'GB', 'TB'][i]}`; }
}

export const adminGuard: CanActivateFn = () => inject(AdminStore).me() ? true : inject(Router).createUrlTree(['/test/admin/login']);
export const usersGuard: CanActivateFn = () => inject(AdminStore).canManage() ? true : inject(Router).createUrlTree(['/test/admin/images']);
