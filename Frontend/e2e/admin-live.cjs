// The admin pages on a phone against a running test cluster. Needs playwright-core and PW=<admin password>; removes what it creates.
const {chromium,devices}=require('playwright-core');
const U=process.env.URL||'http://igor.localhost:8088',S=process.env.SHOTS||'.';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
 const c=await b.newContext({...devices['Pixel 7'],deviceScaleFactor:1}),p=await c.newPage(); p.setDefaultTimeout(10000);
 p.on('pageerror',e=>ok(false,'page error '+e.message)); p.on('response',r=>r.status()>=400&&console.log('HTTP',r.status(),r.request().method(),r.url()));
 const vis=l=>l.first().waitFor().then(()=>true,()=>false),btn=n=>p.getByRole('button',{name:n,exact:true}),name='E2E'+Date.now();
 const noScroll=async m=>ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),m+' fits the phone');

 await p.goto(U+'/',{waitUntil:'networkidle'}); ok(/\/test\/admin\/login/.test(p.url()),'start page asks to sign in'); await noScroll('login'); await p.screenshot({path:S+'/admin-login.png'});
 await p.getByLabel('Username').fill('admin'); await p.getByLabel('Password').fill('wrong'); await btn('Sign in').click(); ok(await vis(p.getByText('Username or password is wrong')),'wrong password refused');
 await p.getByLabel('Password').fill(process.env.PW); await btn('Sign in').click(); await p.waitForURL(/\/test\/team$/); ok(true,'signed in, overview first');
 await p.goto(U+'/categories'); await p.waitForURL('**/test/team/settings/categories'); ok(true,'old address leads to the new page');

 // Category
 await btn('New category').click(); await p.getByLabel('Name').fill(name+' cat'); await btn('Save').click(); const cat=p.locator('li',{hasText:name+' cat'}); ok(await vis(cat),'category created'); await noScroll('categories');
 const order=()=>p.locator('ol.a-list > li strong').allTextContents(); ok((await order())[0]===name+' cat','new category comes first');
 if((await order()).length>1){ await cat.getByRole('button',{name:/^Move down/}).click(); await p.waitForTimeout(800); await p.reload(); await cat.waitFor(); ok((await order())[1]===name+' cat','moved down, kept after reload'); }
 // List
 await p.goto(U+'/test/team/settings/lists'); await btn('New list').click(); await p.getByLabel('Name').fill(name+' list'); await p.getByLabel(/^Address/).fill(name.toLowerCase()); await btn('Save').click(); ok(await vis(p.locator('article',{hasText:name+' list'})),'list created'); await noScroll('lists');
 // Image
 await p.goto(U+'/test/team/settings/images/new'); await p.getByLabel('Name',{exact:true}).fill(name+' image'); await p.getByLabel('Description').fill('Created by a test'); await p.getByLabel('Category').selectOption({label:name+' cat'});
 await p.getByLabel('New address').fill('https://example.org/'+name+'.img.xz'); await btn('Add').click(); await btn(name+' list').click(); await btn('Save').click(); await p.waitForURL('**/test/team/settings/images');
 const img=p.locator('li',{hasText:name+' image'}); ok(await vis(img),'image created'); await p.screenshot({path:S+'/admin-images.png'}); await noScroll('images');
 await p.getByRole('button',{name:new RegExp('^'+name+' list')}).click(); ok(await vis(img),'image is in the list');
 await img.getByRole('switch').click(); await p.waitForTimeout(800); await p.reload(); ok(!await p.locator('li',{hasText:name+' image'}).getByRole('switch').isChecked(),'switched off, kept after reload');
 await p.locator('li',{hasText:name+' image'}).getByRole('link').click(); await p.getByLabel('Description').fill('Changed by a test'); await btn('Save').click(); await p.waitForURL('**/test/team/settings/images'); ok(await vis(p.getByText('Changed by a test')),'image changed');
 await p.getByLabel('Category: '+name+' image').selectOption(''); await p.waitForTimeout(800); await p.reload(); await p.locator('li',{hasText:name+' image'}).waitFor(); ok(await p.getByLabel('Category: '+name+' image').inputValue()==='','category removed, kept after reload');
 // User
 await p.goto(U+'/test/team/settings/users'); await btn('New user').click(); await p.getByLabel('Username').fill(name.toLowerCase()); await p.getByLabel('Password',{exact:true}).fill('secret123'); await btn('Save').click(); const u=p.locator('li',{hasText:name.toLowerCase()}); ok(await vis(u),'user created'); await noScroll('users');
 await u.getByRole('button',{name:/^New password/}).click(); await p.getByLabel(/New password for/).fill('secret456'); await btn('Set password').click(); ok(await vis(p.getByText('New password set for')),'password set');
 // Releases and statistics
 await p.goto(U+'/test/team/settings/ci'); await p.getByLabel('Name',{exact:true}).fill(name); await btn('Create token').click(); ok(await vis(p.getByText('copy it now')),'token created'); await noScroll('ci');
 const tok=p.locator('li',{hasText:name}); await tok.getByRole('button').click(); await tok.getByRole('button').click(); await p.waitForTimeout(800); ok(!await p.locator('li',{hasText:name}).count(),'token revoked');
 await p.goto(U+'/test/team/stats'); ok(await vis(p.getByText('Downloads per day')),'statistics'); await noScroll('statistics'); await p.screenshot({path:S+'/admin-stats.png'});
 // The team pages need no second login
 await p.goto(U+'/test/team/settings/testers'); ok(await vis(p.getByLabel('For whom?')),'team pages open');

 // Clean up
 await p.goto(U+'/test/team/settings/users'); await u.getByRole('button',{name:/^Delete/}).click(); await u.getByRole('button',{name:/^Really/}).click(); await p.waitForTimeout(800); ok(!await u.count(),'user deleted');
 await p.goto(U+'/test/team/settings/images'); const im=p.locator('li',{hasText:name+' image'}); await im.getByRole('button',{name:/^Delete/}).click(); await im.getByRole('button',{name:/^Really/}).click(); await p.waitForTimeout(800); ok(!await im.count(),'image deleted');
 await p.goto(U+'/test/team/settings/lists'); const li=p.locator('article',{hasText:name+' list'}); await li.getByRole('button',{name:'Delete'}).click(); await li.getByRole('button',{name:/Really/}).click(); await p.waitForTimeout(800); ok(!await li.count(),'list deleted');
 await p.goto(U+'/test/team/settings/categories'); await cat.getByRole('button',{name:/^Delete/}).click(); await cat.getByRole('button',{name:/^Really/}).click(); await p.waitForTimeout(800); ok(!await cat.count(),'category deleted');
 await btn('You').click(); await p.getByRole('menuitem',{name:'Sign out'}).click(); await p.waitForURL('**/test/admin/login'); await p.goto(U+'/test/team/settings/images'); ok(await p.waitForURL('**/test/admin/login?next=**').then(()=>true,()=>false),'signed out');
 await b.close(); console.log(bad?bad+' FAILED':'all ok'); process.exit(bad?1:0);
})().catch(e=>{console.log('FAIL',e.message);process.exit(1)});
