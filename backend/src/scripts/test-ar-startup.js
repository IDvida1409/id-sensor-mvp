const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const directory=path.resolve(__dirname,'../../../.tmp/ar-startup-'+Date.now());fs.mkdirSync(directory,{recursive:true});
Object.assign(process.env,{DATABASE_URL:'',DATABASE_PATH:path.join(directory,'test.db'),AUTO_SEED_DEMO_DATA:'false',MQTT_BRIDGE_ENABLED:'false',EXPO_PUSH_ENABLED:'false',EMAIL_ENABLED:'false'});
test('Actual SLAM pipeline starts camera-first mapping without A/B/C and keeps unreliable frames hidden',{timeout:90000},async()=>{
  require('../db/database').initDb();require('../db/seed').seedDatabase();const server=http.createServer(require('../app').app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
  try{
    const base='http://127.0.0.1:'+server.address().port;
    const {chromium}=require('playwright');browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,permissions:['camera'],userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'});
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'xr',{configurable:true,value:undefined});
      for(const type of [DeviceOrientationEvent,DeviceMotionEvent])Object.defineProperty(type,'requestPermission',{configurable:true,value:async()=>'granted'});
      window.__TEST_TRACKS=[];const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia=async options=>{const stream=await original(options);window.__TEST_TRACKS.push(...stream.getTracks());return stream;};
    });
    await page.goto(base+'/ar');await page.getByRole('button',{name:'Criar ambiente',exact:true}).click();
    for(const [field,value]of Object.entries({name:'Teste de inicialização',unit:'Teste',sector:'Teste'}))await page.locator('#'+field).fill(value);
    await page.getByRole('button',{name:'Salvar',exact:true}).click();await page.getByRole('link',{name:'Mapear ambiente',exact:true}).click();await page.locator('#start:enabled').waitFor();await page.locator('#start').click();
    await page.waitForFunction(()=>!document.getElementById('map-controls').hidden||document.getElementById('xr-tracking').textContent.includes('Preparando a posição'),{},{timeout:45000});
    assert.equal(await page.locator('#capture-reference').isVisible(),false);
    if(await page.locator('#tracking-preparation').isVisible())assert.match(await page.locator('#tracking-preparation').textContent(),/Aproxime e afaste/);else assert(await page.locator('#device').isVisible());
    assert.equal(await page.locator('#view-controls').isVisible(),false);
    const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'idvida.master',password:'idvida816'})});const token=(await login.json()).data.token;
    assert.equal((await fetch(base+'/api/ar/tracking-status')).status,403);
    let reports;const deadline=Date.now()+20000;
    do{reports=await(await fetch(base+'/api/ar/tracking-status',{headers:{Authorization:'Bearer '+token}})).json();if(reports.data.some(report=>['LIMITED','NORMAL'].includes(report.status)))break;await new Promise(resolve=>setTimeout(resolve,500));}while(Date.now()<deadline);
    assert(reports.data.some(report=>report.status==='NORMAL'&&report.pose===true||report.status==='LIMITED'&&report.pose===false),JSON.stringify(reports));
    assert(!JSON.stringify(reports).includes('intrinsics'));assert(!JSON.stringify(reports).includes('rotation'));
    await page.locator('#recalibrate').isVisible().then(async visible=>{if(visible)await page.locator('#recalibrate').click();else await page.locator('#retry-tracking').click();});assert.equal(await page.locator('#capture-reference').isVisible(),false);
    await page.locator('#end').click();assert.equal(await page.locator('#xr-canvas').count(),0);
    assert(await page.evaluate(()=>window.__TEST_TRACKS.length>0&&window.__TEST_TRACKS.every(track=>track.readyState==='ended')));
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
