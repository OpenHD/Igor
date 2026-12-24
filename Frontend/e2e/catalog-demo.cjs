// The catalog pages in the demo (ng serve): upload, take over, trash, move, rules, storage, devices. Needs playwright-core.
const {chromium,devices}=require('playwright-core');
const U=process.env.URL||'http://127.0.0.1:4201',S=process.env.SHOTS||'.';
let bad=0; const ok=(c,m)=>{if(!c)bad++;console.log(c?'ok  ':'FAIL',m)};
(async()=>{
 const b=await chromium.launch({executablePath:'/usr/bin/google-chrome'});
 for(const [kind,opts] of [['phone',{...devices['Pixel 7'],deviceScaleFactor:1}],['desktop',{viewport:{width:1400,height:900}}]]){
  const c=await b.newContext(opts),p=await c.newPage(); p.setDefaultTimeout(8000);
  p.on('pageerror',e=>ok(false,kind+' page error '+e.message));
  const vis=l=>l.first().waitFor().then(()=>true,()=>false),gone=l=>l.first().waitFor({state:'detached'}).then(()=>true,()=>false),btn=n=>p.getByRole('button',{name:n,exact:true});
  const noScroll=async m=>ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),kind+' '+m+' fits');
  await p.goto(U+'/test/admin/catalog',{waitUntil:'networkidle'}); await p.waitForURL('**/test/team/downloads'); ok(true,kind+' the old address leads to the downloads'); await noScroll('catalog');
  // Versions first, their files on request
  const v264=p.locator('.a-version',{hasText:'2.6.4'}).first();
  ok(await vis(v264.getByText(/2 files/)),kind+' one row per version'); ok(!(await p.getByText('OpenHD-image-x20-2.6.4.img.xz').count()),kind+' files are folded away');
  await v264.locator('.a-open').click(); ok(await vis(v264.getByText('OpenHD-image-x20-2.6.4.img.xz')),kind+' opens the files of a version'); await noScroll('version');
  ok(await p.getByLabel('Channel: 2.6.4').inputValue()==='RELEASE',kind+' the channel belongs to the version');
  await p.getByLabel('Channel: 2.6.4').selectOption('TESTING'); ok(await vis(p.getByText(/Move version 2\.6\.4 \(2 files\) to Testing\?/)),kind+' moving a version says how many files');
  await btn('Cancel').click(); ok(await p.getByLabel('Channel: 2.6.4').inputValue()==='RELEASE',kind+' cancel leaves it');
  await p.getByLabel('Search',{exact:true}).fill('x20-2.6.4'); ok(await vis(p.locator('.a-entries li',{hasText:'OpenHD-image-x20-2.6.4.img.xz'})),kind+' a search shows the files at once'); await p.getByLabel('Search',{exact:true}).fill('');
  await btn('By device').click();
  ok(await vis(p.getByRole('heading',{name:/Raspberry Pi – Raspberry Pi 5/})),kind+' grouped by device');
  // Filters are in the address, and each file leads to its release
  await p.getByLabel('Filter by device').selectOption({label:'Raspberry Pi – Raspberry Pi 5'}); await p.waitForURL('**/downloads?device=raspberry-pi-5');
  ok(!(await p.getByRole('heading',{name:/X20/}).count()),kind+' filtered by device');
  await p.getByLabel('Filter by device').selectOption(''); await p.waitForURL(/\/downloads$/);
  ok(await vis(p.locator('li',{hasText:'OpenHD-image-x20-2.6.4.img.xz'}).locator('a.w-chip',{hasText:'2.6.4'})),kind+' a file links to its release');

  // Upload
  await btn('Upload').click(); ok(await btn('Upload').nth(1).isDisabled(),kind+' upload needs file, version and device');
  await p.getByLabel('File').setInputFiles({name:'openhd-test.img.xz',mimeType:'application/octet-stream',buffer:Buffer.alloc(2000)});
  await p.getByLabel('Version').fill('2.8.0'); await p.locator('form.a-edit').getByLabel('Device').selectOption({label:'Radxa – ZERO 3W'}); await btn('Upload').nth(1).click();
  ok(await vis(p.getByRole('status').filter({hasText:'openhd-test.img.xz'})),kind+' shows the progress');
  ok(await vis(p.locator('li',{hasText:'openhd-test.img.xz'}).getByText('Being checked')),kind+' uploaded file is checked'); await noScroll('upload');

  // Take over from an old bucket
  await btn('From a bucket').click(); await btn('Show').click();
  const obj=p.locator('li',{hasText:'OpenHD-image-rock5b-dev.img.xz'}); ok(await vis(obj),kind+' lists the bucket'); await obj.getByRole('button',{name:'Choose'}).click();
  await p.getByLabel('Version').fill('2.6.0-dev'); await p.locator('form.a-edit').getByLabel('Device').selectOption({label:'Raspberry Pi – Raspberry Pi 5'}); await btn('Take over').click();
  ok(await vis(p.locator('li.off',{hasText:'OpenHD-image-rock5b-dev.img.xz'})),kind+' taken over, marked in the bucket'); await noScroll('bucket');
  await btn('From a bucket').click();

  // Trash and back
  const x20=p.locator('li',{hasText:'OpenHD-image-x20-2.6.4.img.xz'});
  await x20.getByRole('button',{name:/^Into the trash/}).click(); ok(await gone(p.locator('li',{hasText:'OpenHD-image-x20-2.6.4.img.xz'})),kind+' gone from the list');
  await p.getByRole('button',{name:/^Trash/}).click(); ok(await vis(p.locator('li',{hasText:'OpenHD-image-x20-2.6.4.img.xz'})),kind+' in the trash');
  await p.locator('li',{hasText:'OpenHD-image-x20-2.6.4.img.xz'}).getByRole('button',{name:'Restore'}).click();
  await p.getByRole('button',{name:/^All/}).click(); ok(await vis(p.locator('li',{hasText:'OpenHD-image-x20-2.6.4.img.xz'})),kind+' restored');
  // Delete for good asks first
  await p.getByRole('button',{name:/^Trash/}).click(); const old=p.locator('li',{hasText:'20261201'}); await old.getByRole('button',{name:'Delete for good'}).click();
  ok(await vis(old.getByRole('button',{name:/Really/})),kind+' asks before deleting for good'); await old.getByRole('button',{name:/Really/}).click(); ok(await gone(p.locator('li',{hasText:'20261201'})),kind+' deleted for good');

  // Move to another channel asks first
  await p.getByRole('button',{name:/^All/}).click();
  await p.getByLabel('Channel: OpenHD-image-pi5-2.7.0-rc1.img.xz').selectOption('RELEASE'); ok(await vis(p.getByText(/to Release\?/)),kind+' asks before moving');
  await btn('Yes, move').click(); await p.getByRole('button',{name:/^Release/}).click(); ok(await vis(p.locator('li',{hasText:'OpenHD-image-pi5-2.7.0-rc1.img.xz'})),kind+' moved to Release');
  await p.screenshot({path:`${S}/catalog-${kind}.png`,fullPage:true});

  // Pin
  await p.getByRole('button',{name:/^All/}).click(); const zero=p.locator('li',{hasText:'OpenHD-image-zero3w-20261209.img.xz'});
  await zero.getByRole('button',{name:/^Pin:/}).click(); ok(await vis(zero.getByRole('button',{name:/^Unpin:/})),kind+' pinned');

  // Rules
  await p.goto(U+'/test/admin/retention'); await btn('Show').click(); ok(await vis(p.locator('.a-plan li')),kind+' shows what goes into the trash'); await noScroll('rules');
  await btn('New rule').click(); await p.getByLabel('Channel').selectOption('RELEASE'); await p.getByLabel('Keep the newest').fill('10'); await btn('Save').click();
  ok(await vis(p.getByText('Release · all devices')),kind+' rule added');

  // Storage
  await p.goto(U+'/test/admin/storage'); await btn('New storage').click();
  await p.getByLabel('Name',{exact:true}).fill('Backup'); await p.getByLabel('S3 address').fill('https://s3.example.net'); await p.getByLabel('Bucket',{exact:true}).fill('backup');
  await p.getByLabel('Download address').fill('https://s3.example.net/backup'); await p.getByLabel('Access key').fill('key'); await p.getByLabel('Secret key').fill('secret'); await btn('Save').click();
  ok(await vis(p.locator('li',{hasText:'Backup'})),kind+' storage added'); await p.locator('li',{hasText:'Backup'}).getByRole('button',{name:'Test'}).click(); ok(await vis(p.getByText('Works.')),kind+' storage tested'); await noScroll('storage');
  ok(await p.locator('li',{hasText:'Igor'}).getByRole('button',{name:/^Remove/}).isDisabled(),kind+' primary cannot be removed');

  // Devices
  await p.goto(U+'/test/admin/devices'); await btn('New device').click(); await p.getByLabel('Name',{exact:true}).fill('Test board'); await p.getByLabel('Short name for CI').fill('test-board');
  await p.getByLabel('Manufacturer',{exact:true}).fill('Radxa'); ok(await p.getByLabel('Short name of the manufacturer').inputValue()==='radxa',kind+' known manufacturer fills its short name');
  await btn('Save').click(); ok(await vis(p.locator('li',{hasText:'test-board'})),kind+' device added'); await noScroll('devices');
  ok(await p.locator('li',{hasText:'raspberry-pi-5'}).getByRole('button',{name:/^Delete/}).isDisabled(),kind+' devices with files cannot be deleted');
  await c.close();
 }
 await b.close(); console.log(bad?bad+' failed':'all ok'); process.exit(bad?1:0);
})();
