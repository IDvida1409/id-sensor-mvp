// UI/API fixture test only. The tracking fixture is injected by Playwright and never shipped to the AR page.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const dir=path.resolve(__dirname,'../../../.tmp/ar-auto-'+Date.now());fs.mkdirSync(dir,{recursive:true});
Object.assign(process.env,{DATABASE_URL:'',DATABASE_PATH:path.join(dir,'test.db'),AUTO_SEED_DEMO_DATA:'false',MQTT_BRIDGE_ENABLED:'false',EXPO_PUSH_ENABLED:'false',EMAIL_ENABLED:'false'});
const fixture=`
import * as real from '/ar/slam-runtime.js?original=1';
export const mobileCameraAvailable=real.mobileCameraAvailable,requestMotionPermission=real.requestMotionPermission;
export async function runWorldTracking({THREE,canvas,onStart,onFrame,onImage,onEnd,targetData}){
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(60,canvas.width/canvas.height,.01,1000),renderer=new THREE.WebGLRenderer({canvas,alpha:true});camera.position.set(0,1.5,0);camera.lookAt(0,0,-2);window.__FIXTURE_SCENE=scene;let timer;
 const handle={provider:'slam',visibilityState:'visible',enabledFeatures:[],recenter(){},async end(){clearInterval(timer);onEnd();}};
 onStart({scene,camera,renderer},handle);
 timer=setInterval(()=>{const q=camera.quaternion,p=camera.position;
  const reality={trackingStatus:window.__FIXTURE_LIMITED?'LIMITED':'NORMAL',trackingReason:'INITIALIZING',position:{x:p.x,y:p.y,z:p.z},rotation:{x:q.x,y:q.y,z:q.z,w:q.w},intrinsics:camera.projectionMatrix.elements};
  if(window.__FIXTURE_IMAGE)onImage({name:targetData.name,position:{x:0,y:0,z:-1},rotation:{x:0,y:0,z:0,w:1},scale:targetData.metadata.height*2,scaledHeight:1,scaledWidth:.75});
  const frame=real.trackingFrame(THREE,reality,[{type:'ESTIMATED_SURFACE',position:{x:0,y:0,z:-2},rotation:{x:0,y:0,z:0,w:1},distance:2.5}]);onFrame(performance.now(),frame);renderer.render(scene,camera);
 },50);return handle;
}`;
test('Camera-first UI positions equipment before QR, saves only after automatic registration, and relocalizes without A/B/C',{timeout:60000},async()=>{
  require('../db/database').initDb();require('../db/seed').seedDatabase();const server=http.createServer(require('../app').app);await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  try{
    const base='http://127.0.0.1:'+server.address().port,{chromium}=require('playwright');browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',extraHTTPHeaders:{'x-forwarded-proto':'https','x-forwarded-host':'id-sensor-mvp.onrender.com'}});
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/ar/slam-runtime.js',route=>route.fulfill({contentType:'text/javascript',body:fixture}));
    await page.addInitScript(()=>{Object.defineProperty(navigator,'xr',{configurable:true,value:undefined});});
    await page.goto(base+'/ar');await page.getByRole('button',{name:'Criar ambiente',exact:true}).click();for(const [field,value]of Object.entries({name:'Cadastro automático',unit:'Teste',sector:'Teste'}))await page.locator('#'+field).fill(value);
    await page.getByRole('button',{name:'Salvar',exact:true}).click();await page.getByRole('link',{name:'Mapear ambiente',exact:true}).click();const id=new URL(page.url()).pathname.split('/').pop();
    await page.locator('#start:enabled').waitFor();await page.locator('#start').click();await page.locator('#map-controls:not([hidden])').waitFor();assert.equal(await page.locator('#capture-reference').isVisible(),false);
    await page.locator('#add-equipment:enabled').waitFor();await page.locator('#add-equipment').click();await page.locator('#mapping-list li').waitFor();
    await page.locator('#save-map').click();await page.locator('#reference-controls:not([hidden])').waitFor();assert.equal((await(await fetch(base+'/api/ar/environments/'+id)).json()).data.mappedAt,null,'The first placements alone must never count as recoverable mapping.');
    await page.evaluate(()=>window.__FIXTURE_IMAGE=true);await page.getByRole('button',{name:'Salvar mapeamento',exact:true}).waitFor();await page.locator('#save-map').click();await page.waitForFunction(()=>document.getElementById('xr-instruction').textContent.includes('Mapeamento salvo'));
    const saved=(await(await fetch(base+'/api/ar/environments/'+id)).json()).data;assert.equal(saved.reference.method,'image-target-v2');assert(saved.mappedAt);assert.equal(saved.anchors.length,1);assert.equal(saved.calibration.targetName,'idvida-'+saved.reference.id);assert(saved.calibration.samples>=5);
    await page.locator('#end').click();await page.goto(base+'/ar/ambiente/'+id);await page.locator('#start:enabled').waitFor();await page.locator('#start').click();await page.waitForFunction(()=>window.__FIXTURE_SCENE?.children.some(x=>x.isGroup));
    assert.equal(await page.evaluate(()=>window.__FIXTURE_SCENE.children.find(x=>x.isGroup).visible),false,'A new session must not display saved coordinates before recognizing the reference.');
    await page.evaluate(()=>window.__FIXTURE_IMAGE=true);await page.locator('#view-controls:not([hidden])').waitFor();assert(await page.evaluate(()=>window.__FIXTURE_SCENE.children.find(x=>x.isGroup).visible));
    await page.evaluate(()=>window.__FIXTURE_IMAGE=false);await page.waitForTimeout(800);assert(await page.evaluate(()=>window.__FIXTURE_SCENE.children.find(x=>x.isGroup).visible),'Marker may leave the camera while world tracking remains reliable.');
    await page.evaluate(()=>window.__FIXTURE_LIMITED=true);await page.waitForFunction(()=>!window.__FIXTURE_SCENE.children.find(x=>x.isGroup).visible);await page.evaluate(()=>window.__FIXTURE_LIMITED=false);await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>window.__FIXTURE_SCENE.children.find(x=>x.isGroup).visible),false,'Recovered tracking alone does not replace relocalization.');
    assert.equal(await page.locator('#capture-reference').isVisible(),false);await page.locator('#end').click();assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
