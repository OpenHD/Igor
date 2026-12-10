// Release pages, CI and manufacturers in the demo (ng serve): plan, write, suggest a text, build, why it failed, release, workflows. Needs playwright-core.
const {chromium,devices}=require('playwright-core');
const U=process.env.URL||'http://127.0.0.1:4201',S=process.env.SHOTS||'';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome'});
 for(const [kind,opts] of [['phone',{...devices['Pixel 7'],deviceScaleFactor:1}],['desktop',{viewport:{width:1400,height:900}}]]){
  const c=await b.newContext(opts),p=await c.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror',e=>ok(false,kind+' page error '+e.message));
  const vis=l=>l.first().waitFor().then(()=>true,()=>false),btn=n=>p.getByRole('button',{name:n,exact:true});
  const noScroll=async m=>ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),kind+' '+m+' fits');
  const until=async f=>{for(let i=0;i<40;i++){if(await f())return true;await p.waitForTimeout(100)}return false};
  const shot=async n=>{if(S)await p.screenshot({path:`${S}/${kind}-${n}.png`,fullPage:true})};

  await p.goto(U+'/test/team/releases',{waitUntil:'networkidle'});
  ok(await vis(p.locator('.a-group h2',{hasText:'3.0 Albatros'})),kind+' releases grouped by line');
  ok(await vis(p.locator('.a-group',{hasText:'3.0 Albatros'}).getByText('3.0.0-dev.20261208.mesh')),kind+' dev builds of a feature branch in their line');
  ok(await vis(p.locator('.a-group',{hasText:/^\s*2\.6/}).getByText('2.6.5')),kind+' a fix of the stable line next to the next release');
  ok(await vis(p.getByText('building').first()),kind+' shows a running build'); await noScroll('releases'); await shot('releases');

  // Plan the next one
  await btn('Plan the next release').click();
  ok(await p.getByLabel('Release line').inputValue()==='3.0',kind+' planning starts in the line in development');
  ok(await p.getByLabel('Version').inputValue()==='3.0.0-beta1',kind+' suggests the next version of the line');
  await p.getByLabel('Release line').selectOption('2.6'); ok(await until(async()=>await p.getByLabel('Version').inputValue()==='2.6.6'),kind+' another line, its next free version');
  await p.getByLabel('Release line').selectOption('3.0'); await p.getByLabel('Title (optional)').fill('Condor');
  ok(await vis(p.getByText(/Planning builds nothing/)),kind+' says that planning builds nothing');
  await btn('Plan').click();
  await p.waitForURL('**/test/team/releases/r*'); ok(await vis(p.locator('.t-where h1',{hasText:/3\.0\.0-beta1/})),kind+' opens the planned release');
  ok(await vis(p.locator('.t-crumbs a',{hasText:'3.0 Albatros'})),kind+' the path names its line');
  ok(await vis(p.locator('.a-steps .now',{hasText:'Planned'})),kind+' stage: planned');
  ok(await vis(p.locator('.a-next',{hasText:'nothing is built'})),kind+' next step: nothing is built yet');
  // Text
  await p.locator('.w-subtabs a',{hasText:'Text'}).click();
  await p.getByLabel('Release notes in Markdown').fill('## What is new\n\n- **Faster** start');
  await btn('Preview').click(); ok(await vis(p.locator('.a-md strong',{hasText:'Faster'})),kind+' preview renders Markdown');
  await btn('Save text').click(); ok(await until(()=>btn('Save text').isDisabled()),kind+' text saved');
  await btn('Suggest a text').click(); await btn('Write').click();
  ok((await p.getByLabel('Release notes in Markdown').inputValue()).includes('(#1350, @raphael)'),kind+' suggestion adds merged pull requests');
  ok((await p.getByLabel('Release notes in Markdown').inputValue()).startsWith('## What is new'),kind+' suggestion keeps what was written');
  // Build
  await p.locator('.w-subtabs a',{hasText:'Builds'}).click();
  ok(await vis(p.getByLabel('Image set to build')),kind+' build form from the workflow inputs');
  ok(await p.getByRole('textbox',{name:'version filled in by Igor'}).inputValue()==='3.0.0-beta1',kind+' Igor fills in the version');
  await p.getByLabel('Image set to build').selectOption('openhd-hardware'); await btn('Start build').click();
  ok(await vis(p.locator('.a-runs li',{hasText:'openhd-hardware'})),kind+' the build shows up'); await noScroll('release'); await shot('release');

  // The tested one
  await p.goto(U+'/test/team/releases/r1?tab=files',{waitUntil:'networkidle'});
  ok(await vis(p.locator('li.off',{hasText:'b1.img.xz'})),kind+' files of the older build are marked replaced');
  await p.locator('.w-subtabs a',{hasText:'Builds'}).click();
  await p.locator('.a-runs li.a-failed').getByRole('button',{name:'Why?'}).click();
  ok(await vis(p.getByText('openhd-hardware-x21')),kind+' failed job and step are shown');
  await p.locator('.w-subtabs a',{hasText:'Release'}).click();
  ok(await vis(p.locator('.t-matrix tr',{hasText:'X21'}).getByRole('link',{name:'Ask testers'})),kind+' asks testers for a device that is missing');
  const out=p.getByRole('button',{name:/Release to everyone/});
  if(await p.getByText(/Why release anyway/).count()){ ok(await out.isDisabled(),kind+' release needs a reason without confirmations');
    await p.getByLabel(/Why release anyway/).fill('Team flew all devices on 2026-12-08'); }
  await out.click(); ok(await vis(p.getByRole('button',{name:/Really release/})),kind+' asks before releasing'); await p.getByRole('button',{name:/Really release/}).click();
  ok(await vis(p.locator('p.t-card',{hasText:'Released to everyone'})),kind+' released'); await noScroll('released'); await shot('released');

  // A fix of 2.6 is built by the workflow that builds from master
  await p.goto(U+'/test/team/releases/r2?tab=builds',{waitUntil:'networkidle'});
  ok(await until(()=>p.locator('.a-build select').first().evaluate(e=>e.selectedOptions[0]?.textContent.includes('Images 2.6')).catch(()=>false)),kind+' builds of 2.6 use the workflow on master');
  // Moved to 3.0: the build follows the line, as nobody picked a workflow by hand
  await p.locator('.w-subtabs a',{hasText:'Overview'}).click();
  await p.locator('.a-relform').getByLabel('Branch').first().fill(''); await p.getByLabel('Release line').selectOption('3.0');
  await p.locator('.a-relhead').getByRole('button',{name:'Save'}).click();
  await p.locator('.w-subtabs a',{hasText:'Builds'}).click();
  ok(await until(()=>p.locator('.a-build select').first().evaluate(e=>e.selectedOptions[0]?.textContent.startsWith('Images ·')).catch(()=>false)),kind+' another line picks its workflow again');
  // Release lines
  await p.goto(U+'/test/team/lines',{waitUntil:'networkidle'});
  await until(async()=>await p.locator('.a-lines > li strong').count()===3);
  const rows=await p.locator('.a-lines > li strong').allTextContents();
  ok(rows.length===3&&rows[0].startsWith('2.6')&&rows[1].startsWith('3.0 Albatros')&&rows[2].startsWith('2.5'),kind+' lines: stable, next, ended '+JSON.stringify(rows));
  await noScroll('lines'); await shot('lines');
  await p.getByRole('link',{name:/3\.0 Albatros/}).click(); await p.waitForURL('**/test/team/lines/l2');
  ok(await vis(p.locator('.a-timeline li',{hasText:'3.0.0-dev.20261209'})),kind+' timeline of the line');
  ok(!(await p.locator('.a-timeline li',{hasText:'2.6.4'}).count()),kind+' timeline has only its own versions');
  await noScroll('line'); await shot('line');
  // The next line becomes stable: 2.6 keeps getting fixes from its own branch, 3.1 starts on dev-release
  await btn('Becomes stable').click();
  ok(await p.getByLabel('Branch for the fixes of 2.6').inputValue()==='release/2.6',kind+' suggests a branch for the old line');
  ok(await p.getByLabel('3.0 Albatros builds from').inputValue()==='master',kind+' takes over the stable branch');
  ok(await p.getByLabel('Short name and prefix').inputValue()==='3.1',kind+' suggests the next line');
  await btn('Make stable').click();
  ok(await vis(p.locator('.a-relhead .t-tag',{hasText:'stable'})),kind+' 3.0 is stable');
  await p.locator('.t-crumbs a',{hasText:'Release lines'}).click(); await p.waitForURL(/\/test\/team\/lines(\?.*)?$/);
  await until(async()=>await p.locator('.a-lines > li strong').count()===4);
  const after=await p.locator('.a-lines > li strong').allTextContents();
  ok(after.length===4&&after[0].startsWith('3.0 Albatros')&&after.some(x=>x.startsWith('3.1'))&&after.some(x=>/2\.6.*fixes only/.test(x)),kind+' after the switch '+JSON.stringify(after));
  // Plan a fix in the old line
  await p.getByRole('link',{name:/^2\.6/}).click();
  await p.getByRole('button',{name:/Plan the next version/}).click();
  ok(await until(async()=>await p.getByLabel('Version').inputValue()==='2.6.6'),kind+' the form opens with the next free fix of 2.6 (2.6.5 is planned already)');
  await btn('Plan').click();
  await p.waitForURL('**/test/team/releases/r*');
  ok(await vis(p.locator('.t-where h1',{hasText:/^2\.6\.6$/})),kind+' plans it');
  ok(await vis(p.locator('.t-crumbs a',{hasText:/^2\.6$/})),kind+' the release names its line');

  // Backports in the team view
  await p.goto(U+'/test/team/problems',{waitUntil:'networkidle'});
  const bp=p.getByRole('button',{name:/^Backports/});
  ok(await vis(bp),kind+' backports have their own list');
  await bp.click(); await p.locator('.t-rows a').first().click();
  ok(await vis(p.locator('.t-line',{hasText:'2.6'}).getByRole('button',{name:'Affected, fix needed',pressed:true})),kind+' the fix still has to go to 2.6');
  await p.locator('.t-line',{hasText:'2.6'}).getByRole('button',{name:'Fixed',exact:true}).click();
  ok(await vis(p.locator('.t-line',{hasText:'2.6'}).getByLabel('In version')),kind+' fixed in a version of 2.6');
  await shot('backport');

  // CI
  await p.goto(U+'/test/team/settings/ci',{waitUntil:'networkidle'});
  ok(await vis(p.locator('.t-pick',{hasText:'OpenHD checks'}).locator('.t-no')),kind+' marks a workflow that is red');
  await p.locator('.t-pick',{hasText:'OpenHD checks'}).click(); ok(await until(async()=>await p.locator('.a-runs > li').count()===2),kind+' filters runs by workflow');
  await btn('Watch a workflow').click(); const f=p.locator('form.a-edit'); await f.getByLabel('Name').fill('QOpenHD'); await f.getByLabel('Repository').fill('OpenHD/QOpenHD'); await f.getByLabel('Workflow file').fill('gui.yml'); await p.locator('form.a-edit').getByRole('button',{name:'Save'}).click();
  ok(await vis(p.locator('li',{hasText:'OpenHD/QOpenHD · gui.yml'})),kind+' workflow added'); await noScroll('ci'); await shot('ci');

  // Manufacturers
  await p.goto(U+'/test/team/settings/devices',{waitUntil:'networkidle'});
  await p.getByRole('button',{name:'Edit: Radxa'}).click(); await p.getByLabel('Text in the ImageWriter').fill('ROCK and ZERO'); await p.getByRole('button',{name:'x86',exact:true}).click(); await p.locator('form.a-edit').getByRole('button',{name:'Save'}).click();
  ok(await vis(p.locator('.a-maker',{hasText:'ROCK and ZERO'}).locator('img[src*="x86"]')),kind+' manufacturer text and icon changed'); await noScroll('devices'); await shot('devices');
  await c.close();
 }
 await b.close(); console.log(bad?`${bad} FAILED`:'all ok'); process.exit(bad?1:0);
})();
