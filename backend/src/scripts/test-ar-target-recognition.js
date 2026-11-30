// Real SDK and QR decoder, synthetic camera input. This tests recognition, not physical world-tracking stability.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const directory=path.resolve(__dirname,'../../../.tmp/ar-target-'+Date.now());fs.mkdirSync(directory,{recursive:true});
Object.assign(process.env,{DATABASE_URL:'',DATABASE_PATH:path.join(directory,'test.db'),AUTO_SEED_DEMO_DATA:'false',MQTT_BRIDGE_ENABLED:'false',EXPO_PUSH_ENABLED:'false',EMAIL_ENABLED:'false'});
test('Official image tracker and QR decoder accept the same room and reject a different room',{timeout:90000},async()=>{
  require('../db/database').initDb();require('../db/seed').seedDatabase();const server=http.createServer(require('../app').app);await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  try{
    const base='http://127.0.0.1:'+server.address().port;
    async function create(name){return(await(await fetch(base+'/api/ar/environments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,unit:'Teste',sector:'Teste'})})).json()).data;}
    const first=await create('Sala correta'),second=await create('Outra sala'),{chromium}=require('playwright');browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    for(const [source,shouldMatch]of [[first,true],[second,false]]){
      const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/ar/experience.js',async route=>{const response=await route.fetch(),body=(await response.text()).replace('function receiveImage(detail){','function receiveImage(detail){globalThis.__TEST_RECOGNIZED=detail?.name;');await route.fulfill({response,body});});
      await page.addInitScript(({imageId})=>{
        Object.defineProperty(navigator,'xr',{configurable:true,value:undefined});
        for(const type of[DeviceOrientationEvent,DeviceMotionEvent])Object.defineProperty(type,'requestPermission',{configurable:true,value:async()=>'granted'});
        navigator.mediaDevices.getUserMedia=async()=>{
          const canvas=document.createElement('canvas');canvas.width=960;canvas.height=1280;const ctx=canvas.getContext('2d'),image=new Image();image.src='/api/ar/environments/'+imageId+'/target.png';await image.decode();let stream;
          function draw(t){ctx.fillStyle='#8f9aa5';ctx.fillRect(0,0,960,1280);ctx.save();ctx.translate(480+Math.sin(t/2500)*15,640+Math.cos(t/2900)*10);const scale=1+Math.sin(t/3000)*.025;ctx.scale(scale,scale);ctx.drawImage(image,-300,-400,600,800);ctx.restore();if(!stream||stream.getVideoTracks()[0].readyState!=='ended')requestAnimationFrame(draw);}
          draw(0);stream=canvas.captureStream(30);return stream;
        };
      },{imageId:source.id});
      await page.goto(base+'/ar/ambiente/'+first.id+'?mode=map');await page.locator('#start:enabled').waitFor();await page.locator('#start').click();
      if(shouldMatch){await page.waitForFunction(()=>!!window.__TEST_RECOGNIZED,{},{timeout:30000});assert.equal(await page.evaluate(()=>window.__TEST_RECOGNIZED),'idvida-'+first.reference.id);}
      else{await page.waitForTimeout(12000);assert.equal(await page.evaluate(()=>!!window.__TEST_RECOGNIZED),false);}
      assert.equal(await page.locator('#capture-reference').isVisible(),false);await page.locator('#end').click();assert.deepEqual(errors,[]);await context.close();
    }
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
