// The integrations page against a running test cluster, on a phone and a desktop. Needs playwright-core and PW=<admin password>.
// The test cluster has no real GitHub App: the app shows as set up with a problem, which the page must explain.
const {chromium,devices}=require('playwright-core');
const U=process.env.URL||'http://igor.localhost:8088',S=process.env.SHOTS||'.';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
 for (const [label,ctx] of [['phone',{...devices['Pixel 7'],deviceScaleFactor:1}],['desktop',{viewport:{width:1400,height:1000}}]]) {
  const c=await b.newContext(ctx),p=await c.newPage(); p.setDefaultTimeout(10000);
  p.on('pageerror',e=>ok(false,'page error '+e.message));
  const vis=l=>l.first().waitFor().then(()=>true,()=>false),btn=n=>p.getByRole('button',{name:n,exact:true});
  await p.goto(U+'/test/admin/login?next=/test/admin/integrations',{waitUntil:'networkidle'});
  await p.getByLabel('Username').fill('admin'); await p.getByLabel('Password').fill(process.env.PW); await btn('Sign in').click();
  await p.waitForURL(/\/test\/admin\/integrations/);
  ok(await vis(p.locator('.i-app')),label+': app card');
  ok(!await p.getByText('Preview with invented data').count(),label+': no preview banner live');
  const card=p.locator('.i-app');
  ok(await vis(card.getByText('Private key stored')) || await vis(card.getByText('App ID')),label+': checklist or setup form');
  if (await card.getByText('Change app access').count()) { await card.getByText('Change app access').click(); ok(await vis(p.getByLabel('App ID')),label+': setup form opens'); await btn('Cancel').click(); }
  ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label+': fits the screen');
  await p.screenshot({path:S+'/integrations-live-'+label+'.png',fullPage:true});
  await p.goto(U+'/test/admin/integrations/nope'); ok(await vis(p.getByText('No such repository')),label+': unknown repository');
  await c.close();
 }
 await b.close(); console.log(bad?bad+' failed':'all ok'); process.exit(bad?1:0);
})().catch(e=>{console.log('FAIL',e.message);process.exit(1)});
