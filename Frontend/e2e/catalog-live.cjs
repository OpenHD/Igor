// The catalog against a running test cluster: storage, upload in parts, checksums, mirror, take over, feed, download, delete.
// Needs playwright-core, PW=<admin password>, S3KEY=<secret of the test S3>, FILE=<an .img.xz>, SHA=<sha256 of it unpacked>,
// OLDSHA=<sha256 of old/Downloader/release/OpenHD-live-old.img.gz unpacked>. Removes what it creates.
const {chromium}=require('playwright-core'); const crypto=require('crypto'),path=require('path');
const U=process.env.URL||'http://igor.localhost:8088',S=process.env.SHOTS||'.';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
 const c=await b.newContext({viewport:{width:1400,height:900},locale:'en-US'}),p=await c.newPage(); p.setDefaultTimeout(15000);
 p.on('pageerror',e=>ok(false,'page error '+e.message));
 const f=()=>p.locator('form'),vis=l=>l.first().waitFor().then(()=>true,()=>false),btn=n=>p.getByRole('button',{name:n,exact:true}),stamp=Date.now(),file=path.basename(process.env.FILE);
 const until=async(f,ms=180000)=>{for(const end=Date.now()+ms;Date.now()<end;){await p.reload();await p.locator('main').waitFor();if(await f())return true;await p.waitForTimeout(3000);}return false;};
 await p.goto(U+'/test/admin/login?next=/test/team/settings/storage'); await p.getByLabel('Username').fill('admin'); await p.getByLabel('Password').fill(process.env.PW); await btn('Sign in').click(); await p.waitForURL('**/test/team/settings/storage');
 ok(await vis(p.locator('li',{hasText:'Primary'})),'primary storage taken over from the settings');

 // Mirror and old bucket: folders in the same bucket
 for(const [name,role,prefix] of [['E2E mirror','MIRROR','mirror'],['E2E old','SOURCE','old']]){
  await btn('New storage').click(); await f().getByLabel('Name',{exact:true}).fill(name); await f().getByLabel('Role').selectOption(role);
  await f().getByLabel('S3 address').fill('http://s3:8333'); await f().getByLabel('Bucket',{exact:true}).fill('igor-images'); await f().getByLabel(/Folder in the bucket/).fill(prefix);
  await f().getByLabel('Download address').fill('http://s3.igor.localhost:8088/igor-images'); await f().getByLabel('Access key').fill('igor'); await f().getByLabel('Secret key').fill(process.env.S3KEY); await btn('Save').click();
  const row=p.locator('li',{hasText:name}); ok(await vis(row),name+' added'); await row.getByRole('button',{name:'Test'}).click(); ok(await vis(row.getByText('Works.')),name+' works');
 }

 // Upload in parts through the page
 await p.goto(U+'/test/team/downloads'); await btn('Upload').click(); await f().getByLabel('File').setInputFiles(process.env.FILE);
 await f().getByLabel('Version').fill('e2e-'+stamp); await f().getByLabel('Channel').selectOption('RELEASE'); await f().getByLabel('Device').selectOption('raspberry-pi-5'); await f().getByRole('button',{name:'Upload',exact:true}).click();
 const row=()=>p.locator('li',{hasText:file});
 ok(await vis(row()),'uploaded');
 ok(await until(async()=>await row().count()&&!await row().getByText(/Being checked|Not published/).count()&&await row().locator('.t-yes',{hasText:'E2E mirror'}).count()),'checked, published and on the mirror');
 await p.screenshot({path:S+'/catalog-live.png',fullPage:true});

 // Take over from the old bucket
 await btn('From a bucket').click(); await f().getByLabel('Bucket').selectOption({label:'E2E old (source)'});
 await f().getByLabel('Folder').fill('Downloader/release/'); await btn('Show').click();
 const old=p.locator('.a-objects li',{hasText:'OpenHD-live-old.img.gz'}); ok(await vis(old),'old bucket listed'); await old.getByRole('button',{name:'Choose'}).click();
 await f().getByLabel('Version').fill('e2e-old-'+stamp); await f().getByLabel('Channel').selectOption('RELEASE'); await f().getByLabel('Device').selectOption('raspberry-pi-2-4'); await btn('Take over').click();
 const orow=()=>p.locator('li',{hasText:'OpenHD-live-old.img.gz'}).filter({hasText:'e2e-old-'});
 ok(await until(async()=>await orow().count()&&!await orow().getByText(/Being checked|Not published/).count()&&await orow().locator('.t-yes',{hasText:'E2E mirror'}).count()),'taken over, checked, copied');

 // What the ImageWriter gets
 const feed=await (await p.request.get(U+'/api/imagewriter/catalog')).json();
 const mine=feed.images.find(i=>i.url.endsWith('/'+file)),theirs=feed.images.find(i=>i.version==='e2e-old-'+stamp);
 ok(mine&&mine.extract_sha256===process.env.SHA&&mine.manufacturer==='raspberry-pi'&&mine.channel==='stable','feed has the upload with the checksum of the unpacked image');
 ok(theirs&&theirs.extract_sha256===process.env.OLDSHA&&theirs.platform==='raspberry-pi-2-4','feed has the old image');
 const got=await p.request.get(mine.url); const sha=crypto.createHash('sha256').update(await got.body()).digest('hex');
 ok(got.ok()&&sha===crypto.createHash('sha256').update(require('fs').readFileSync(process.env.FILE)).digest('hex'),'download leads to the same bytes');
 const legacy=await (await p.request.get(U+'/image_lists/release')).json();
 ok(JSON.stringify(legacy).includes(file),'older ImageWriters see it in /image_lists/release');

 // Delete for good, storage removed again
 for(const r of [row,orow]){ await r().getByRole('button',{name:/^Into the trash/}).click(); await p.waitForTimeout(500); }
 await p.getByRole('button',{name:/^Trash/}).click();
 for(const n of [file,'OpenHD-live-old.img.gz']){ const t=p.locator('li',{hasText:n}).filter({hasText:'e2e'}); await t.getByRole('button',{name:'Delete for good'}).click(); await t.getByRole('button',{name:/Really/}).click(); await p.waitForTimeout(800); }
 ok(!await p.locator('li',{hasText:'e2e-'+stamp}).count(),'deleted for good');
 await p.goto(U+'/test/team/settings/storage');
 for(const n of ['E2E mirror','E2E old']){ const r=p.locator('li',{hasText:n}); await await r.getByRole('button',{name:'Remove: '+n}).click(); await r.getByRole('button',{name:'Really remove: '+n}).click(); await p.waitForTimeout(500); }
 ok(!await p.locator('li',{hasText:'E2E'}).count(),'test storage removed');
 await b.close(); console.log(bad?bad+' failed':'all ok'); process.exit(bad?1:0);
})();
