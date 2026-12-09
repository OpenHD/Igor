// Two testers and the team against a running test cluster. Needs playwright-core and PW=<admin password>; removes what it creates.
const {chromium,devices}=require('playwright-core');
const U=process.env.URL||'http://igor.localhost:8088',S=process.env.SHOTS||'.';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
 const person=async(n,o={})=>{const c=await b.newContext({...o,deviceScaleFactor:1}),p=await c.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>{ok(false,n+' page error '+e.message)});p.on('response',r=>r.status()>=400&&console.log(n,'HTTP',r.status(),r.request().method(),r.url()));return p};
 const vis=l=>l.first().waitFor().then(()=>true,()=>false),btn=(p,n)=>p.getByRole('button',{name:n,exact:true}),sent=p=>p.waitForTimeout(1200);
 const T=await person('team',{viewport:{width:1280,height:900}}),A=await person('A',devices['Pixel 7']),B=await person('B');
 const name='E2E '+Date.now();
 await A.goto(U+'/test'); ok(await vis(A.getByText('You need an invitation link')),'no entry without invitation'); ok(!await A.getByText('Preview. Nothing').count(),'not the demo');
 await A.goto(U+'/test/team/problems'); ok(await A.waitForURL('**/login').then(()=>true,()=>false),'team pages are locked');
 await A.goto(U+'/test/join/wrongcode'); await A.getByLabel('What should we call you?').fill('Alex'); await btn(A,'Continue').click(); ok(await vis(A.getByText('no longer valid')),'wrong invitation refused');
 await T.goto(U+'/login',{waitUntil:'networkidle'}); const i=T.locator('input'); await i.nth(0).fill('admin'); await i.nth(1).fill(process.env.PW); await i.nth(1).press('Enter'); await T.waitForURL('**/images');
 await T.goto(U+'/test/team/testers'); await T.getByLabel('For whom?').fill(name); await btn(T,'Create link').click(); const row=T.locator('li',{hasText:name}); await row.waitFor(); const link=await row.locator('input').inputValue(); ok(link.startsWith(U+'/test/join/'),'invitation created'); await T.screenshot({path:S+'/live-invite.png'});
 const join=async(p,n)=>{await p.goto(link);await p.getByLabel('What should we call you?').fill(n);await btn(p,'Continue').click();const v=p.locator('.t-inv'),it=x=>v.getByRole('button',{name:x}).first().click();await it(/^X20/);await it('RTL8812AU');await it('RunCam V2');await v.locator('button').first().waitFor();await it(/version|Stable/i);await it('Raspberry Pi');await it('RTL8812EU');await it(/version|Stable/i);await btn(p,'Save').click();await p.locator('.t-console').waitFor()};
 await join(A,'Alex'); await join(B,'Bo'); ok(true,'two testers joined'); await A.screenshot({path:S+'/live-home.png',fullPage:true}); ok(!await A.locator('.t-worlds').count(),'testers see no team area');
 await btn(A,'Works').click(); await sent(A);
 await A.goto(U+'/test/problems/new'); ok(!await A.locator('input[type=file]').count(),'no file field'); await A.getByLabel('What happens?').fill('Live picture freezes '+name); await btn(A,'Dangerous in flight').click(); await btn(A,'Send').click(); ok(await vis(A.getByText('Thanks, got it!')),'report sent'); await sent(A);
 await B.goto(U+'/test/problems?view=known'); const known=B.locator('.t-plist li',{hasText:name}); ok(await vis(known),'the other tester sees it'); await known.getByRole('button',{name:'Me too'}).click(); await sent(B); await known.getByRole('link',{name:/Live picture/}).click(); await B.getByLabel('Your reply').fill('Only when cold'); await btn(B,'Send').click(); await sent(B);
 await A.goto(U+'/test/problems?view=mine'); await A.getByRole('link',{name:/Live picture/}).click(); ok(await vis(A.locator('.t-posts li',{hasText:'Only when cold'}).getByText('Bo')),'reply arrives with name'); ok(!await A.locator('.t-posts').getByRole('button',{name:'Delete'}).count(),'others cannot delete it');
 await T.goto(U+'/test/team/problems'); await T.getByRole('link',{name:new RegExp(name)}).click(); ok(await vis(T.getByText('2 yes · 0 no')),'team counts both'); ok(await vis(T.locator('.t-posts').getByText('Only when cold')),'team sees reply'); await T.screenshot({path:S+'/live-team.png'});
 await btn(T,'Need more info').click(); await T.getByLabel('Question to the testers').fill('Which temperature?'); await T.getByLabel('Question to the testers').press('Tab'); await T.getByLabel('Reply as the team').fill('We look into it'); await T.locator('.t-talk button[type=submit]').click(); ok(await vis(T.locator('.t-posts').getByText('We look into it')),'team replies'); await sent(T);
 await A.goto(U+'/test'); ok(await vis(A.locator('.t-mission',{hasText:'Which temperature?'})),'question reaches tester');
 await A.goto(U+'/test/problems?view=mine'); await A.getByRole('link',{name:/Live picture/}).click(); ok(await vis(A.locator('.t-posts li.team',{hasText:'We look into it'})),'team reply reaches tester');
 await T.goto(U+'/test/team/release'); ok(await vis(T.getByText('devices ready')),'release page'); await T.goto(U+'/test/team/values'); ok(await vis(T.getByText('Nobody has measured yet')),'values page');
 // Offline: kept and sent later
 await A.goto(U+'/test'); await A.context().setOffline(true); await btn(A,'Works').click(); ok(await vis(A.getByText('No connection. We will send it later.')),'offline is said'); await A.context().setOffline(false); await A.reload(); await A.locator('.t-console').waitFor(); ok(await btn(A,'Works').getAttribute('aria-pressed')==='false','kept after reload'); await sent(A); ok(!await A.getByText('No connection').count(),'sent later');
 // A team member who is also a tester starts over: what the team said stays
 const D=await T.context().newPage(); await join(D,'Dana'); await btn(D,'Start over').click(); await btn(D,'Yes, delete').click(); await D.waitForURL('**/test/join'); await sent(D); await D.close();
 await B.goto(U+'/test/problems?view=known'); await B.getByRole('link',{name:/Live picture/}).click(); ok(await vis(B.locator('.t-posts li.team',{hasText:'We look into it'}))&&await vis(B.getByText('Which temperature?')),'starting over never deletes what the team said');
 // Leaving deletes everything, being removed leads to the invitation
 await btn(A,'Start over').click(); await btn(A,'Yes, delete').click(); await A.waitForURL('**/test/join'); await B.goto(U+'/test/problems?view=known'); await B.waitForTimeout(800); ok(!await B.locator('.t-plist li',{hasText:name}).count(),'leaving deletes the report');
 await T.goto(U+'/test/team/testers'); const bo=T.locator('li',{hasText:name}).filter({hasText:'Bo'}); await bo.getByRole('button',{name:'Remove'}).click(); await bo.getByRole('button',{name:/Really/}).click(); await T.waitForTimeout(800); await B.reload(); ok(await B.waitForURL('**/test/join').then(()=>true,()=>false),'removed tester is out');
 const inv=T.locator('li',{hasText:name}); await inv.getByRole('button',{name:'Delete'}).click(); await inv.getByRole('button',{name:/Really/}).click(); await T.waitForTimeout(800); ok(!await T.locator('li',{hasText:name}).count(),'cleaned up');
 await b.close(); console.log(bad?bad+' FAILED':'all ok'); process.exit(bad?1:0);
})().catch(e=>{console.log('FAIL',e.message);process.exit(1)});
