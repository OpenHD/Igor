import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it } from 'vitest';
import { FlowRuns } from './flow-runs';
import { FlowStore, Run } from './flow-store';

const run = (id: string, at: number, more: Partial<Run> = {}): Run => ({ id, number: at, workflow: 'Images', repo: 'r', branch: 'feature/x', commit: 'c', title: 'Build ' + id,
  trigger: 'push', actor: 'a', at, minutes: 1, status: 'cancelled', files: [], version: '', product: 'openhd', ...more });

describe('the builds page', () => {
  const page = async (runs: Run[], address: string) => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideRouter([{ path: 'runs', component: FlowRuns }])] });
    TestBed.inject(FlowStore).targets.set([]); TestBed.inject(FlowStore).runs.set(runs);
    const h = await RouterTestingHarness.create(); return { h, c: await h.navigateByUrl(address, FlowRuns), el: () => h.routeNativeElement! };
  };
  const seven = [1, 2, 3, 4, 5, 6, 7].map(n => run('b' + n, n));

  it('lists five of a group, and all when a link leads further down', async () => {
    const { h, el } = await page(seven, '/runs');
    expect(el().querySelectorAll('.f-runs > li').length).toBe(5);
    await h.navigateByUrl('/runs?open=b1', FlowRuns);
    expect(el().querySelectorAll('.f-runs > li').length).toBe(7);
    expect(el().querySelector('.f-row[aria-expanded=true]')?.textContent).toContain('Build b1');
  });
  it('unfolds a folded group when a link leads into it', async () => {
    const { h, c, el } = await page(seven, '/runs');
    c.fold(c.groups()[0].key); h.detectChanges();
    expect(el().querySelectorAll('.f-runs > li').length).toBe(0);
    await h.navigateByUrl('/runs?open=b1', FlowRuns);
    expect(el().querySelector('.f-row[aria-expanded=true]')?.textContent).toContain('Build b1');
  });
  it('closes the build form and forgets a filter when the product changes', async () => {
    const { h, c, el } = await page([...seven, run('w1', 9, { product: 'imagewriter', workflow: 'App', branch: 'main' })], '/runs');
    c.starting.set(true); c.branchFilter.set('feature/x'); h.detectChanges();
    expect(el().querySelector('.f-start')).toBeTruthy();
    await h.navigateByUrl('/runs?product=imagewriter', FlowRuns);
    expect(el().querySelector('.f-start')).toBeNull();
    expect(el().querySelectorAll('.f-runs > li').length).toBe(1);
    await h.navigateByUrl('/runs', FlowRuns);
    expect(c.starting()).toBe(false);
  });
  it('does not keep filtering by a workflow that is no longer listed', async () => {
    const { h, c, el } = await page([...seven, run('k1', 8, { workflow: 'Checks', check: true })], '/runs');
    const f = TestBed.inject(FlowStore);
    f.checks.set(true); h.detectChanges(); c.wfFilter.set('Checks'); h.detectChanges();
    expect(el().querySelectorAll('.f-runs > li').length).toBe(1);
    f.checks.set(false); h.detectChanges();
    expect(c.wfFilter()).toBe(''); expect(el().querySelectorAll('.f-runs > li').length).toBe(5);
  });
});
