const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const spatial=require('../../../painel-original/ar/spatial-math');
test('Automatic QR reference recovers saved positions in another scaled and rotated tracking session',async()=>{
  const {imageTransform,rebaseAnchors,ImageSamples}=await import(require('node:url').pathToFileURL(path.resolve(__dirname,'../../../painel-original/ar/image-registration.js')).href),THREE=await import('three');
  const reference={id:'fixed-reference',width:.16,height:.16*640/480};
  function transform(position,yaw,units){const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw);return imageTransform(THREE,{name:'idvida-'+reference.id,position:{x:position[0],y:position[1],z:position[2]},rotation:{x:q.x,y:q.y,z:q.z,w:q.w},scale:units*reference.height,scaledHeight:1,scaledWidth:.75},reference);}
  const first=transform([2,1,-3],.4,3),second=transform([-1,.8,4],-1.1,.8),local=new THREE.Vector3(.6,1.2,-.5),world=local.clone().applyMatrix4(first.matrix),q=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(first.matrix));
  const saved=rebaseAnchors(THREE,[{id:'anchor',position:world.toArray(),orientation:q.toArray(),displayOffset:[0,.3,.3]}],new THREE.Matrix4(),first.matrix)[0];
  saved.position.forEach((n,i)=>assert(Math.abs(n-local.toArray()[i])<1e-9));assert(Math.abs(saved.displayOffset[1]-.1)<1e-9);
  const recovered=new THREE.Vector3(...saved.position).applyMatrix4(second.matrix);assert(recovered.distanceTo(local.clone().applyMatrix4(second.matrix))<1e-9);
  assert.equal(imageTransform(THREE,{name:'wrong'},reference),null);
  const samples=new ImageSamples();for(let i=0;i<4;i++)assert.equal(samples.push(first,i*80),null);assert(samples.push(first,320));samples.reset();assert.equal(samples.push(first,1000),null);
});
test('Cross-platform SLAM adapter accepts actual NORMAL poses and rejects limited or invalid tracking',async()=>{
  const runtime=await import(require('node:url').pathToFileURL(path.resolve(__dirname,'../../../painel-original/ar/slam-runtime.js')).href),THREE=require('three');
  const nav={userAgent:'iPhone',mediaDevices:{getUserMedia(){}}};assert.equal(runtime.mobileCameraAvailable(nav,true),true);assert.equal(runtime.mobileCameraAvailable({...nav,userAgent:'Android'},true),true);assert.equal(runtime.mobileCameraAvailable(nav,false),false);
  const position={x:1,y:1.5,z:2},rotation={x:0,y:0,z:0,w:1},intrinsics=new Float32Array(new THREE.PerspectiveCamera().projectionMatrix.elements),reality={position,rotation,intrinsics,trackingStatus:'NORMAL'};
  const hit={type:'FEATURE_POINT',position:{x:1,y:0,z:1},rotation,distance:2};
  const valid=runtime.trackingFrame(THREE,reality,[hit]);assert.deepEqual(valid.getViewerPose().transform.position,position);assert.equal(valid.getHitTestResults().length,1);assert.equal(valid.getHitTestResults()[0].getPose().transform.matrix[13],0);
  for(const invalid of [{...reality,trackingStatus:'LIMITED'},{...reality,position:{x:NaN,y:0,z:0}},{...reality,intrinsics:[]},undefined]){const frame=runtime.trackingFrame(THREE,invalid,[hit]);assert.equal(frame.getViewerPose(),null);assert.deepEqual(frame.getHitTestResults(),[]);}
});
test('Registration recovers saved points across independent translated and rotated XR sessions',()=>{
  const first=spatial.register([[2,1,3],[2.3,1,3],[2,1,3.2]]);
  const second=spatial.register([[-4,.8,5],[-4,.8,4.7],[-3.8,.8,5]]);
  const saved=[1.2,.9,-2.4],world1=spatial.toWorld(first,saved),world2=spatial.toWorld(second,saved);
  for(const [ref,world]of [[first,world1],[second,world2]])spatial.toLocal(ref,world).forEach((n,i)=>assert(Math.abs(n-saved[i])<1e-10));
  assert.notDeepEqual(world1,world2);
  for(const points of [[[0,0,0],[.1,0,0],[0,0,.2]],[[0,0,0],[.3,.2,0],[0,0,.2]],[[0,0,0],[.3,0,0],[0,0,-.2]],[[0,0,0],[.3,0,0],[.2,0,.2]]])assert.throws(()=>spatial.register(points));
});
test('Tracking loss, emulated position, backgrounding and missing anchor require explicit recalibration',()=>{
  const gate=new spatial.TrackingGate();assert.equal(gate.update({hasPose:true}),false);
  for(const lost of [{hasPose:false},{hasPose:true,emulated:true},{hasPose:true,visible:false},{hasPose:true,anchorTracked:false}]){gate.calibrate();assert.equal(gate.update({hasPose:true}),true);assert.equal(gate.update(lost),false);assert.equal(gate.update({hasPose:true}),false);}
});
const directory=path.resolve(__dirname,'../../../.tmp/ar-tests-'+Date.now());fs.mkdirSync(directory,{recursive:true});
Object.assign(process.env,{DATABASE_URL:'',DATABASE_PATH:path.join(directory,'ar.db'),AUTO_SEED_DEMO_DATA:'false',MQTT_BRIDGE_ENABLED:'false',EXPO_PUSH_ENABLED:'false',EMAIL_ENABLED:'false'});
test('Independent spatial module persists maps without login, serves one QR, and uses panel readings',{timeout:150000},async()=>{
  const {initDb,getDb}=require('../db/database');initDb();require('../db/seed').seedDatabase();
  const {app}=require('../app'),server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;let browser,cookie='';
  async function request(url,body,method='POST',useOwner=true){const response=await fetch(base+url,{method:body?method:'GET',headers:{'Content-Type':'application/json',...(cookie&&useOwner?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});if(useOwner&&response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];return{status:response.status,body:await response.json()};}
  try{
    assert.equal((await request('/api/ar/environments',{name:'Sala'},'POST',false)).status,400);
    const created=await request('/api/ar/environments',{name:'Farmácia de testes',unit:'Hospital de demonstração',sector:'Farmácia',description:'Teste automatizado, sem mapeamento físico.'});assert.equal(created.status,201);let env=created.body.data;
    const sensors=(await request('/api/ar/devices')).body.data;assert(sensors.length>=3);
    const anchors=sensors.slice(0,3).map((d,i)=>({id:'anchor-'+i,deviceId:d.id,position:[i*.8,1,-2],orientation:[0,0,0,1],displayOffset:[0,.15,.15]}));
    const payload={revision:env.revision,referenceId:env.reference.id,calibration:{method:env.reference.method,targetName:'idvida-'+env.reference.id,samples:6,dispersion:.001,unitsPerMeter:1,seenAt:new Date().toISOString()},anchors};
    const endpoint='/api/ar/environments/'+env.id;
    assert.equal((await request(endpoint+'/mapping',payload,'PUT',false)).status,403,'A different browser cannot overwrite another person’s map.');
    assert.equal((await request(endpoint,{revision:env.revision,name:'Alterado',unit:'Unidade',sector:'Setor'},'PATCH',false)).status,403);
    assert.equal((await request(endpoint,{},'DELETE',false)).status,403);
    assert.deepEqual((await request('/api/ar/environments',null,'GET',false)).body.data,[]);
    assert.equal((await request(endpoint+'/mapping',{...payload,referenceId:'other'},'PUT')).status,400);
    assert.equal((await request(endpoint+'/mapping',{...payload,calibration:{...payload.calibration,dispersion:.5}},'PUT')).status,400);
    assert.equal((await request(endpoint+'/mapping',{...payload,anchors:[...anchors,anchors[0]]},'PUT')).status,400);
    assert.equal((await request(endpoint+'/mapping',{...payload,anchors:[{...anchors[0],position:[NaN,0,0]}]},'PUT')).status,400);
    const saved=await request(endpoint+'/mapping',payload,'PUT');assert.equal(saved.status,200);env=saved.body.data;assert.equal(env.anchors.length,3);assert.equal(env.revision,2);
    assert.equal((await request(endpoint+'/mapping',payload,'PUT')).status,409);
    const reread=(await request(endpoint)).body.data;assert.deepEqual(reread.anchors,env.anchors);assert(reread.mappedAt);
    // A fresh service read recovers reference-relative coordinates, never a temporary XR reference space.
    const {DatabaseSync}=require('node:sqlite'),secondDb=new DatabaseSync(path.join(directory,'ar.db'));
    assert.deepEqual(require('../services/spatialAr').read(secondDb,env.id).anchors,env.anchors);secondDb.close();
    const data=(await request(endpoint+'/readings')).body.data,panel=(await request('/devices')).body.data;
    assert.equal(data.devices.length,3);for(const d of data.devices){assert(d.available);const a=env.anchors.find(a=>a.id===d.anchorId),c=panel.find(c=>c.backendId===a.deviceId);assert.equal(d.temperature,c.temp);assert.equal(d.humidity,c.hum1);assert.equal(d.sensorId,c.sensor.mac);assert.equal(d.demonstration,true);}
    const demo=require('../services/qrDemo'),a=env.anchors[0];demo.save(getDb(),a.deviceId,{sensor:demo.catalog[0],stabilizing:false});
    const changed=(await request(endpoint+'/readings')).body.data.devices.find(d=>d.anchorId===a.id);assert.equal(changed.available,false);assert.match(changed.reason,/Sensor alterado/);getDb().prepare('DELETE FROM qr_demo_replacements WHERE device_id = ?').run(a.deviceId);
    assert.equal((await fetch(base+endpoint+'/label.svg')).status,400,'Nunca exportar uma etiqueta que aponta para loopback.');
    const publicHeaders={'x-forwarded-proto':'https','x-forwarded-host':'id-sensor-mvp.onrender.com'};
    const svgResponse=await fetch(base+endpoint+'/label.svg',{headers:publicHeaders}),svg=await svgResponse.text();assert(svg.includes('width="160mm"'));assert(svg.includes('height="230mm"'));assert(!svg.includes('A → B'));assert(!svg.includes('A → C'));assert(!svg.includes('<image'));
    for(const file of ['/ar','/ar/ar.css','/ar/admin.js','/ar/experience.js','/ar/slam-runtime.js','/ar/spatial-math.js','/ar/vendor/three.module.js','/ar/vendor/three.core.js','/ar/engine/xr.js','/ar/engine/xr-slam.js','/ar/engine/LICENSE','/ar/engine/resources/powered-by.svg','/ar/ambiente/'+env.id])assert.equal((await fetch(base+file)).status,200,file);
    const playwright=require('playwright');browser=await playwright.chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});const context=await browser.newContext({viewport:{width:390,height:900},extraHTTPHeaders:publicHeaders});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await context.addCookies([{name:'idvida_ar_owner',value:cookie.split('=')[1],domain:'127.0.0.1',path:'/api/ar',httpOnly:true,sameSite:'Strict',secure:false}]);
    await page.goto(base+'/ar');await page.getByRole('heading',{name:'Farmácia de testes',exact:true}).waitFor();assert.equal(await page.locator('.environment').count(),1);assert.equal(await page.locator('#login-form').count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('idsensor.panel.session.v2')),null);
    await page.getByRole('button',{name:'Gerar QR Code'}).click();await page.locator('#label-image').evaluate(img=>img.decode());assert(await page.locator('#label-dialog').evaluate(d=>d.matches(':modal')));
    const output=path.resolve(__dirname,'../../../output/webar');fs.mkdirSync(output,{recursive:true});
    await page.screenshot({path:path.join(output,'etiqueta-ambiente.png'),fullPage:true});
    // Decode the actual rasterized QR from the single physical room label.
    const target=await fetch(base+endpoint+'/target.png',{headers:publicHeaders});const png=require('pngjs').PNG.sync.read(Buffer.from(await target.arrayBuffer()));const decoded=require('jsqr')(new Uint8ClampedArray(png.data),png.width,png.height);assert.equal(decoded?.data,'https://id-sensor-mvp.onrender.com/ar/ambiente/'+env.id);
    for(let i=0;i<6;i++){
      const url='https://id-sensor-mvp.onrender.com/ar/ambiente/'+require('node:crypto').randomUUID();
      const artwork=require('../spatialArRoutes').label(env,url);
      const raster=await page.evaluate(async svg=>{const blob=new Blob([svg],{type:'image/svg+xml'}),url=URL.createObjectURL(blob),img=new Image();img.src=url;await img.decode();const c=document.createElement('canvas');c.width=1200;c.height=780;const ctx=c.getContext('2d');ctx.drawImage(img,0,0,1200,780);const data=Array.from(ctx.getImageData(330,120,540,540).data);URL.revokeObjectURL(url);return data;},artwork);
      assert.equal(require('jsqr')(new Uint8ClampedArray(raster),540,540)?.data,url,'A etiqueta deve ler também a URL pública com diferentes IDs de ambiente.');
    }
    const downloadPromise=page.waitForEvent('download');await page.locator('#download-label').click();const download=await downloadPromise;await download.saveAs(path.join(output,'etiqueta-teste.png'));assert.equal(download.suggestedFilename(),'IDvida-AR-'+env.id+'.png');
    await page.locator('#label-dialog [data-close]').click();
    await page.screenshot({path:path.join(output,'administracao-celular.png'),fullPage:true});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.goto(base+'/ar/ambiente/'+env.id);await page.waitForFunction(()=>!document.getElementById('compatibility').textContent.includes('Verificando'));assert(await page.locator('#start').isDisabled());assert.match(await page.locator('#compatibility').textContent(),/indisponível/);assert.equal(await page.locator('#xr-canvas').count(),0);
    await page.screenshot({path:path.join(output,'compatibilidade-desktop.png'),fullPage:true});
    // Test denial only; this is not a simulated camera or evidence of physical tracking.
    await page.addInitScript(()=>Object.defineProperty(navigator,'xr',{configurable:true,value:{isSessionSupported:async()=>true,requestSession:async()=>{throw new DOMException('Denied','NotAllowedError');}}}));
    await page.reload();assert.equal(await page.locator('#xr-canvas').count(),0);
    assert.deepEqual(errors,[]);
    const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',extraHTTPHeaders:publicHeaders});
    await mobile.addCookies([{name:'idvida_ar_owner',value:cookie.split('=')[1],domain:'127.0.0.1',path:'/api/ar',httpOnly:true,sameSite:'Strict',secure:false}]);
    const phone=await mobile.newPage();await phone.addInitScript(()=>{Object.defineProperty(navigator,'xr',{configurable:true,value:undefined});Object.defineProperty(DeviceOrientationEvent,'requestPermission',{configurable:true,value:async()=>'denied'});});
    await phone.goto(base+'/ar/ambiente/'+env.id+'?mode=map');await phone.locator('#start:enabled').waitFor();assert.match(await phone.locator('#compatibility').textContent(),/iPhone e Android/);
    await phone.locator('#start').click();await phone.locator('#intro-error:not([hidden])').waitFor();assert.match(await phone.locator('#intro-error').textContent(),/movimento não foi autorizado/);assert.equal(await phone.locator('#xr-canvas').count(),0);
    // Load and compile the official SLAM engine in the real browser. This is not a hardware tracking test.
    const engine=await phone.evaluate(async()=>{globalThis.THREE=await import('/ar/vendor/three.module.js');const {loadEngine}=await import('/ar/slam-runtime.js');const xr=await loadEngine();await xr.loadChunk('slam');await xr.initialize();return{controller:typeof xr.XrController.hitTest,tracking:typeof xr.XrController.pipelineModule,initialized:xr.isInitialized()};});
    assert.equal(engine.controller,'function');assert.equal(engine.tracking,'function');assert.equal(engine.initialized,true);
    await phone.screenshot({path:path.join(output,'iphone-permissao.png'),fullPage:true});await mobile.close();
    await page.setViewportSize({width:1280,height:900});await page.goto(base+'/ar');await page.getByRole('heading',{name:'Farmácia de testes',exact:true}).waitFor();await page.screenshot({path:path.join(output,'administracao-desktop.png'),fullPage:true});
    assert.equal((await request(endpoint,{revision:2,name:'Sala editada',unit:'Hospital',sector:'Farmácia',description:'Atualização'},'PATCH')).body.data.revision,3);
    assert.equal((await request(endpoint,{},'DELETE')).status,200);assert.equal((await request(endpoint)).status,404);
    const old=(await request('/api/ar/environments',{name:'Cadastro antigo vazio',unit:'Teste',sector:'Teste',description:''})).body.data;
    const oldDocument={...old,reference:{id:old.reference.id,method:'manual-three-point-horizontal-v1',ab:.3,ac:.2,labelWidth:.4,labelHeight:.26}};
    getDb().prepare('UPDATE ar_environments SET document_json = ? WHERE id = ?').run(JSON.stringify(oldDocument),old.id);
    const upgradeUrl='/api/ar/environments/'+old.id+'/automatic-reference';
    assert.equal((await request(upgradeUrl,{revision:1},'POST',false)).status,403);
    const upgraded=(await request(upgradeUrl,{revision:1})).body.data;assert.equal(upgraded.reference.method,'image-target-v2');assert.equal(upgraded.revision,2);assert.notEqual(upgraded.reference.id,old.reference.id);
    const preserved={...upgraded,reference:oldDocument.reference,anchors:env.anchors,mappedAt:new Date().toISOString()};getDb().prepare('UPDATE ar_environments SET document_json = ? WHERE id = ?').run(JSON.stringify(preserved),old.id);
    assert.equal((await request(upgradeUrl,{revision:2})).status,409,'Previously saved coordinates must not be reinterpreted as a different reference.');
    assert.deepEqual((await request('/api/ar/environments/'+old.id)).body.data.anchors,env.anchors);
    await request('/api/ar/environments/'+old.id,{},'DELETE');
    fs.writeFileSync(path.join(output,'testes.json'),JSON.stringify({automated:'passed',physicalValidation:'pending',equipmentFixtures:3,qr:'decoded',persistentMapping:true,independentSessionTransforms:true,worldTrackingOnHardware:'not tested',browserErrors:errors},null,2));
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
