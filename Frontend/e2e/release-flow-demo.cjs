// Preview of the new release flow (ng serve): releases with stages, runs with their release and retention, cutting a release candidate, the final version from its commit. Needs playwright-core.
const {chromium}=require('playwright-core');
const U=process.env.URL||'http://localhost:4201',S=process.env.SHOTS||'';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome'});
 for (const [kind,opts] of [['desktop',{viewport:{width:1400,height:900}}],['phone',{viewport:{width:412,height:900},isMobile:true}]]) {
 const p=await (await b.newContext(opts)).newPage(); p.setDefaultTimeout(6000);
 p.on('pageerror',e=>ok(false,kind+' page error '+e.message));
 const shot=n=>S&&p.screenshot({path:`${S}/${kind}-flow-${n}.png`,fullPage:true});
 const fits=async m=>ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),kind+' '+m+' fits');
 await p.goto(U+'/test/team/releases',{waitUntil:'networkidle'});
 await p.getByText('Preview: the new release flow').click(); await p.waitForURL('**/team/next');
 ok(await p.locator('.f-targets > li').count()===3,kind+' three releases being worked on');
 ok(await p.locator('.f-timeline').getByText('Latest').count()===1,kind+' one Latest');
 await fits('releases'); await shot('releases');
 await p.locator('.w-subtabs a',{hasText:'Runs'}).click(); await p.waitForURL('**/next/runs');
 ok(await p.locator('.f-runs > li').count()>20,kind+' runs listed');
 ok(await p.locator('.f-chip',{hasText:'3.0.0-beta2'}).count()===1,kind+' stage build carries its stage');
 ok(await p.locator('.f-keep',{hasText:'goes tonight'}).count()>0,kind+' some go tonight');
 await fits('runs'); await shot('runs');
 await p.locator('.f-runs > li',{hasText:'pi5'}).first().locator('.f-row').click().catch(()=>{});
 await p.locator('.f-runs > li .f-row').nth(1).click(); await shot('run-open');
 await p.locator('.w-subtabs a',{hasText:'Retention'}).click(); await shot('retention');
 const before=await p.locator('.a-plan li').count();
 await p.locator('.f-rules li',{hasText:'dev-release'}).getByLabel('Edit').click();
 await p.getByLabel('Keep the newest').fill('3'); await p.getByRole('button',{name:'Save',exact:true}).click();
 await p.waitForTimeout(300); const after=await p.locator('.a-plan li').count(); ok(after>before,kind+' fewer kept: more go tonight '+before+'->'+after); await shot('retention-after');
 await p.goto(U+'/test/team/next',{waitUntil:'networkidle'});
 await p.locator('.f-targets > li',{hasText:'Albatros'}).getByRole('link',{name:/Cut 3.0.0-rc1/}).click();
 ok(await p.locator('.f-cut h2',{hasText:'3.0.0-rc1'}).isVisible(),kind+' cut dialog for rc1');
 await shot('cut-rc');
 await p.getByRole('button',{name:'Build 3.0.0-rc1'}).click();
 ok(await p.locator('.f-stages > li',{hasText:'3.0.0-rc1'}).locator('.f-badge',{hasText:'being built'}).isVisible(),kind+' rc1 being built');
 await p.waitForTimeout(3000);
 ok(await p.locator('.f-stages > li',{hasText:'3.0.0-rc1'}).locator('.f-badge',{hasText:'with testers'}).isVisible(),kind+' rc1 with testers');
 await p.locator('.f-head').getByRole('link',{name:/Release 3.0.0/}).click();
 ok(await p.locator('.f-same').isVisible(),kind+' final from the rc commit');
 ok(await p.getByRole('button',{name:'Build 3.0.0'}).isDisabled(),kind+' gate blocks without reason');
 await p.getByLabel(/Why release anyway/).fill('Rock 5B is checked by Raphael'); await shot('cut-final');
 await p.getByRole('button',{name:'Build 3.0.0'}).click(); await p.waitForTimeout(3000);
 await p.goto(U+'/test/team/next',{waitUntil:'networkidle'}).catch(()=>{});
 await shot('after');
 }
 await b.close(); console.log(bad?bad+' FAILED':'all ok'); process.exit(bad?1:0);
})();
