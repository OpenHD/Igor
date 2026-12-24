// The tester module switched off and on again in the demo (ng serve). Needs playwright-core.
const {chromium,devices}=require('playwright-core');
const U=process.env.URL||'http://127.0.0.1:4201',S=process.env.SHOTS||'';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome'});
 for(const [kind,opts] of [['phone',{...devices['Pixel 7'],deviceScaleFactor:1}],['desktop',{viewport:{width:1400,height:900}}]]){
  const c=await b.newContext(opts),p=await c.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror',e=>ok(false,kind+' page error '+e.message));
  const vis=l=>l.first().waitFor().then(()=>true,()=>false),gone=l=>l.first().waitFor({state:'detached',timeout:3000}).then(()=>true,()=>false);
  const btn=n=>p.getByRole('button',{name:n,exact:true});
  const shot=async n=>{if(S)await p.screenshot({path:`${S}/${kind}-${n}.png`,fullPage:true})};
  const nav=n=>p.locator('.t-navitem',{hasText:n}), world=n=>p.locator('.t-worlds a',{hasText:n});
  /** How many search results are problems or problem pages */
  const searchProblems=async()=>{ const box=p.getByRole('combobox',{name:'Search Igor'}); await box.fill('problem'); await p.locator('#w-hits, .w-nohit').first().waitFor();
   const n=await p.locator('#w-hits li[role="option"]',{hasText:/Problem/}).count(); await box.fill(''); await box.press('Escape'); return n; };

  await p.goto(U+'/test/team',{waitUntil:'networkidle'});
  ok(await vis(world('Tester')),kind+' on: the tester area is there');
  ok(await vis(nav('Problems')),kind+' on: problems in the team pages');
  ok(await vis(p.locator('.w-panel',{hasText:'Blocks a release'})),kind+' on: the overview shows what blocks');
  if(kind==='desktop') ok(await searchProblems()>0,kind+' on: search finds problems (control)');

  // Switch off
  await p.goto(U+'/test/admin/modules',{waitUntil:'networkidle'});
  ok(await vis(p.locator('.a-module h2',{hasText:'Testers'})),kind+' the modules page lists the testers');
  await btn('Switch off').click(); await btn('Yes, switch off').click();
  ok(await vis(p.locator('.a-module .t-tag',{hasText:'off'})),kind+' switched off');
  await shot('modules-off');
  ok(await gone(world('Tester')),kind+' off: no tester area in the side bar');

  await p.goto(U+'/test/team',{waitUntil:'networkidle'});
  ok(!await nav('Problems').count(),kind+' off: no problems in the team pages');
  ok(!await p.locator('.w-panel',{hasText:'Blocks a release'}).count(),kind+' off: the overview leaves out problems');
  ok(await vis(p.locator('.w-panel',{hasText:'What to do next'}).getByText('OpenHD 3.0.0')),kind+' off: the next steps of the releases are still there');
  ok(!await p.getByText('reports from testers').count(),kind+' off: no reports to go through');
  ok(await vis(p.locator('.w-panel',{hasText:'What people have now'}).getByText('2.6.4')),kind+' off: what people have is still there');
  ok(await nav('Diagnostics').count()>0,kind+' off: diagnostic reports stay, they come from anyone');
  await shot('overview-off');

  for(const path of ['/test','/test/problems','/test/team/problems','/test/team/tests','/test/admin/testers']){
   await p.goto(U+path,{waitUntil:'networkidle'});
   ok(new URL(p.url()).pathname==='/test/team',kind+' off: '+path+' leads to the team overview');
  }

  // The release: no confirmations, a note on the module, still releasable
  await p.goto(U+'/test/team/releases/r1?tab=gate',{waitUntil:'networkidle'});
  ok(await vis(p.locator('.a-gate .w-moduleoff',{hasText:'What testers confirmed per device'})),kind+' off: the release names the module where confirmations were');
  ok(!await p.getByText('devices confirmed by testers').count(),kind+' off: no count of confirmed devices');
  ok(!await p.locator('.t-warnbox').count(),kind+' off: no flight warning');
  ok(await vis(btn('Release to everyone')),kind+' off: it can still be released');
  ok(!await p.getByText('Why release anyway').count(),kind+' off: no reason asked for');
  await shot('release-off');
  await p.goto(U+'/test/team/releases/r1',{waitUntil:'networkidle'});
  ok(await vis(p.locator('.a-steps .now',{hasText:'Testing'})),kind+' off: the stage says testing, not testers');

  // Search: no problem pages and no problems
  if(kind==='desktop'){ ok(!await searchProblems(),kind+' off: search finds no problems'); }

  // On again: all back
  await p.goto(U+'/test/admin/modules',{waitUntil:'networkidle'});
  await btn('Switch on').click(); await btn('Yes, switch on').click();
  ok(await vis(p.locator('.a-module .t-tag',{hasText:'on'})),kind+' switched on again');
  await p.goto(U+'/test/team',{waitUntil:'networkidle'});
  ok(await vis(nav('Problems')),kind+' on again: problems are back');
  await p.goto(U+'/test/team/releases/r1?tab=gate',{waitUntil:'networkidle'});
  ok(await vis(p.getByText('devices confirmed by testers')),kind+' on again: confirmations are back');
  await c.close();
 }
 await b.close(); console.log(bad?`${bad} FAILED`:'all ok'); process.exit(bad?1:0);
})();
