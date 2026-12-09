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

  await p.goto(U+'/test/admin/releases',{waitUntil:'networkidle'});
  ok(await vis(p.getByRole('heading',{name:'Being prepared and tested'})),kind+' releases grouped by stage');
  ok(await vis(p.getByRole('heading',{name:/Dev builds · feature\/mesh/})),kind+' dev builds grouped by branch');
  ok(await vis(p.getByText('building').first()),kind+' shows a running build'); await noScroll('releases'); await shot('releases');

  // Plan the next one
  await btn('Plan the next release').click();
  ok(await p.getByLabel('Version').inputValue()==='2.7.0',kind+' suggests the next version');
  await p.getByLabel('Version').fill('3.2.0'); await p.getByLabel('Title (optional)').fill('Condor'); await btn('Plan').click();
  await p.waitForURL('**/test/admin/releases/r*'); ok(await vis(p.getByRole('heading',{name:/3\.2\.0/})),kind+' opens the planned release');
  ok(await vis(p.locator('.a-steps .now',{hasText:'Planned'})),kind+' stage: planned');
  // Text
  await p.getByLabel('Release notes in Markdown').fill('## What is new\n\n- **Faster** start');
  await btn('Preview').click(); ok(await vis(p.locator('.a-md strong',{hasText:'Faster'})),kind+' preview renders Markdown');
  await btn('Save text').click(); ok(await until(()=>btn('Save text').isDisabled()),kind+' text saved');
  await btn('Suggest a text').click(); await btn('Write').click();
  ok((await p.getByLabel('Release notes in Markdown').inputValue()).includes('(#1350, @raphael)'),kind+' suggestion adds merged pull requests');
  ok((await p.getByLabel('Release notes in Markdown').inputValue()).startsWith('## What is new'),kind+' suggestion keeps what was written');
  // Build
  ok(await vis(p.getByLabel('Image set to build')),kind+' build form from the workflow inputs');
  ok(await p.getByRole('textbox',{name:'version filled in by Igor'}).inputValue()==='3.2.0',kind+' Igor fills in the version');
  await p.getByLabel('Image set to build').selectOption('openhd-hardware'); await btn('Start build').click();
  ok(await vis(p.locator('.a-runs li',{hasText:'openhd-hardware'})),kind+' the build shows up'); await noScroll('release'); await shot('release');

  // The tested one
  await p.goto(U+'/test/admin/releases/r1',{waitUntil:'networkidle'});
  ok(await vis(p.locator('li.off',{hasText:'b1.img.xz'})),kind+' files of the older build are marked replaced');
  await p.locator('.a-runs li.a-failed').getByRole('button',{name:'Why?'}).click();
  ok(await vis(p.getByText('openhd-hardware-x21')),kind+' failed job and step are shown');
  const out=p.getByRole('button',{name:/Release to everyone/});
  if(await p.getByText(/Why release anyway/).count()){ ok(await out.isDisabled(),kind+' release needs a reason without confirmations');
    await p.getByLabel(/Why release anyway/).fill('Team flew all devices on 2026-12-08'); }
  await out.click(); ok(await vis(p.getByRole('button',{name:/Really release/})),kind+' asks before releasing'); await p.getByRole('button',{name:/Really release/}).click();
  ok(await vis(p.locator('.a-steps .now',{hasText:'Released'})),kind+' released'); await noScroll('released'); await shot('released');

  // CI
  await p.goto(U+'/test/admin/ci',{waitUntil:'networkidle'});
  ok(await vis(p.locator('.t-pick',{hasText:'OpenHD checks'}).locator('.t-no')),kind+' marks a workflow that is red');
  await p.locator('.t-pick',{hasText:'OpenHD checks'}).click(); ok(await until(async()=>await p.locator('.a-runs > li').count()===2),kind+' filters runs by workflow');
  await btn('Watch a workflow').click(); const f=p.locator('form.a-edit'); await f.getByLabel('Name').fill('QOpenHD'); await f.getByLabel('Repository').fill('OpenHD/QOpenHD'); await f.getByLabel('Workflow file').fill('gui.yml'); await p.locator('form.a-edit').getByRole('button',{name:'Save'}).click();
  ok(await vis(p.locator('li',{hasText:'OpenHD/QOpenHD · gui.yml'})),kind+' workflow added'); await noScroll('ci'); await shot('ci');

  // Manufacturers
  await p.goto(U+'/test/admin/devices',{waitUntil:'networkidle'});
  await p.getByRole('button',{name:'Edit: Radxa'}).click(); await p.getByLabel('Text in the ImageWriter').fill('ROCK and ZERO'); await p.getByRole('button',{name:'x86',exact:true}).click(); await p.locator('form.a-edit').getByRole('button',{name:'Save'}).click();
  ok(await vis(p.locator('.a-maker',{hasText:'ROCK and ZERO'}).locator('img[src*="x86"]')),kind+' manufacturer text and icon changed'); await noScroll('devices'); await shot('devices');
  await c.close();
 }
 await b.close(); console.log(bad?`${bad} FAILED`:'all ok'); process.exit(bad?1:0);
})();
