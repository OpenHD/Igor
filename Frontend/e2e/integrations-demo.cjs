const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto('http://localhost:4201/test/admin/integrations?demo'); await p.waitForTimeout(2000);
  await p.getByRole('button', { name: /Connect|Verbinden/ }).first().click();
  await p.getByText(/OpenHD-SysUtils (connected|verbunden)/).waitFor();
  await p.getByRole('link', { name: /OpenHD-ImageBuilder/ }).first().click();
  for (const t of [/Workflows/, /Runs|Läufe/, /Publishing|Veröffentlichen/, /Settings|Einstellungen/]) { await p.locator('nav.w-subtabs a', { hasText: t }).click(); await p.waitForTimeout(300); }
  await p.locator('nav.w-subtabs a', { hasText: /Publishing|Veröffentlichen/ }).click();
  await p.locator('.i-addrule input').fill('hotfix/*'); await p.getByRole('button', { name: /Add rule|Regel hinzufügen/ }).click();
  await p.getByText('hotfix/*', { exact: true }).waitFor();
  await p.goto('http://localhost:4201/test/admin/integrations/OpenHD?demo&tab=runs'); await p.waitForTimeout(1500);
  await p.getByRole('button', { name: /Why|Warum/ }).first().click(); await p.getByText('Run unit tests', { exact: false }).waitFor();
  console.log(errs.length ? 'ERRORS ' + errs.join('\n') : 'ok'); await b.close();
})().catch(e => { console.log('FAIL', e.message); process.exit(1); });
