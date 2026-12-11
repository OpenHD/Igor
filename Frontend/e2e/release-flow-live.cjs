// The release flow against a running Igor (k8s/test-cluster.sh): builds sent by ci/igor-publish.sh show as runs of the release
// planned on their branch, a beta is cut from a run, the beta's build joins its stage, it is withdrawn; retention rules are saved.
// Needs playwright-core, jq, curl and PW=<admin password>. Leaves the release it plans behind (a test cluster only).
const {chromium}=require('playwright-core');
const {execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),path=require('path');
const U=process.env.URL||'http://igor.localhost:8088',S=process.env.SHOTS||'',PW=process.env.PW;
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
const api=async(jwt,method,p,body)=>{const r=await fetch(U+'/api'+p,{method,headers:{Authorization:'Bearer '+jwt,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});const t=await r.text();return t?JSON.parse(t):null;};
(async()=>{
 const jwt=(await (await fetch(U+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:PW})})).json()).token;
 const ci=await api(jwt,'POST','/ci-tokens',{name:'release-flow-live',channels:['NIGHTLY','TESTING']});
 const major=8,minor=Math.floor(Date.now()/1000)%100000,v=`${major}.${minor}.0`,run=Math.floor(Date.now()/1000);
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'flow-'));
 // One build job: a small image of [device] from run [id] on [branch], commit [sha]
 const publish=(id,version,channel,branch,sha)=>{
  const f=path.join(work,`openhd-${version}-x20-${id}.img`); fs.writeFileSync(f,require('crypto').randomBytes(1<<20));
  execFileSync('bash',[path.join(__dirname,'../../ci/igor-publish.sh'),'--channel',channel,'--version',version,'--device','x20','--kind','image','--branch',branch,'--name','OpenHD '+version,'--',f],
   {env:{...process.env,IGOR_URL:U,IGOR_TOKEN:ci.token,GITHUB_RUN_ID:String(id),GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sha},stdio:'pipe'});
 };
 const b=await chromium.launch({executablePath:process.env.CHROME||'/usr/bin/google-chrome'});
 const p=await (await b.newContext({viewport:{width:1300,height:900}})).newPage(); p.setDefaultTimeout(10000);
 p.on('pageerror',e=>ok(false,'page error '+e.message)); p.on('response',r=>r.status()>=400&&console.log('HTTP',r.status(),r.request().method(),r.url()));
 const shot=n=>S&&p.screenshot({path:`${S}/live-flow-${n}.png`,fullPage:true});
 const vis=l=>l.first().waitFor().then(()=>true,()=>false);
 try {
  await p.goto(U+'/test/admin/login?next=/test/team/releases&live',{waitUntil:'networkidle'});
  await p.getByLabel('Username').fill('admin'); await p.getByLabel('Password').fill(PW); await p.getByRole('button',{name:'Sign in',exact:true}).click();
  await p.waitForURL('**/test/team/releases'); ok(await vis(p.locator('.w-subtabs a',{hasText:'Runs'})),'releases with their tabs');
  // Plan the release on its own test branch, then a run of that branch arrives
  const branch='flow-live-'+minor;
  await p.getByRole('button',{name:'Plan a release'}).click();
  await p.locator('.f-start input').first().fill(v); await p.locator('.f-start input').nth(1).fill('Live');
  // The branch is not offered yet: Igor takes any; the list knows only lines and workflows, so plan through the API
  await p.getByRole('button',{name:'Cancel'}).click();
  const t=await api(jwt,'POST','/release-targets',{version:v,title:'Live',branch});
  ok(t&&t.state==='PLANNED','planned '+v);
  publish(run,`${v}-dev.${run}`,'nightly',branch,'aaaa111'+run);
  await p.goto(U+'/test/team/releases/runs',{waitUntil:'networkidle'});
  const group=p.locator('.f-rungroup',{hasText:v+' – Live'});
  ok(await vis(group),'the run is under its release');
  await group.locator('.f-row').first().click();
  ok(await vis(group.getByText('the release worked on from it')),'assigned by its branch');
  await shot('runs');
  await group.getByRole('link',{name:'Cut a stage from it'}).click(); await p.waitForURL(/cut=/);
  ok(await vis(p.locator('.f-cut h2',{hasText:v+'-beta1'})),'cut dialog for beta1');
  ok(await p.locator('.f-pickrun label.f-chosen').textContent().then(x=>x.includes('aaaa111')),'the run is chosen');
  await p.locator('.f-cut textarea').fill('### What is new\n\n- Live test');
  await p.getByRole('button',{name:'Build '+v+'-beta1'}).click();
  ok(await vis(p.locator('.f-stages > li',{hasText:v+'-beta1'}).locator('.f-badge',{hasText:'being built'})),'beta1 waits for its build');
  ok(await vis(p.locator('.f-told')),'Igor says what happens: '+await p.locator('.f-told').textContent().catch(()=>''));
  publish(run+1,`${v}-beta1`,'testing',branch,'aaaa111'+run);
  await p.reload({waitUntil:'networkidle'});
  const stage=p.locator('.f-stages > li',{hasText:v+'-beta1'});
  ok(await vis(stage.locator('.f-badge',{hasText:'with testers'})),'beta1 with testers once built');
  ok(await vis(p.locator('.f-ladder li',{hasText:'Beta 1'})),'ladder shows Beta 1');
  ok(await p.locator('.f-conf span').count()>0,'devices to confirm are listed');
  await shot('release');
  await stage.getByRole('button',{name:'Withdraw'}).click(); await stage.getByRole('button',{name:/Really/}).click();
  ok(await vis(stage.locator('.f-badge',{hasText:'withdrawn'})),'beta1 withdrawn');
  ok(await vis(p.getByRole('link',{name:'Cut '+v+'-beta2'})),'next is beta2');
  // Releases list: in its line
  await p.goto(U+'/test/team/releases',{waitUntil:'networkidle'});
  ok(await vis(p.locator('.f-targets > li',{hasText:v})),'listed as being worked on');
  await shot('releases');
  // Retention: save a rule, see it after reload, take it away again
  const before=await api(jwt,'GET','/run-retention');
  await p.goto(U+'/test/team/releases/retention',{waitUntil:'networkidle'});
  await p.getByRole('button',{name:'New rule'}).click(); await p.locator('.a-edit input').first().fill(branch); await p.getByRole('button',{name:'Save',exact:true}).click();
  await p.waitForTimeout(800); await p.reload({waitUntil:'networkidle'});
  ok(await vis(p.locator('.f-rules li',{hasText:branch})),'rule saved');
  ok((await api(jwt,'GET','/run-retention')).rules.some(r=>r.branch===branch),'rule in Igor');
  await shot('retention');
  await api(jwt,'PUT','/run-retention',before);
  ok(!(await api(jwt,'GET','/run-retention')).rules.some(r=>r.branch===branch),'rules as before');
 } finally {
  await api(jwt,'DELETE','/ci-tokens/'+ci.id);
  fs.rmSync(work,{recursive:true,force:true});
  await b.close();
 }
 console.log(bad?bad+' FAILED':'all ok'); process.exit(bad?1:0);
})();
