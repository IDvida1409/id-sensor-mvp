const fs = require('node:fs'), path = require('node:path');
const spatial = require('./services/spatialAr');
const crypto = require('node:crypto');
const { renderLabel } = require('./services/qrLabel');
const escapeXml = value => String(value).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
function label(environment, url) {
  const source = renderLabel(url, '', { markFraction: .25, protectPatterns: true });
  const qr = source.replace(/^<svg[^>]*>/, '<svg x="115" y="48" width="160" height="160" viewBox="'+ /viewBox="([^"]+)"/.exec(source)[1] +'">');
  const cross = (x,y,name) => `<g stroke="#102f50" stroke-width=".7"><circle cx="${x}" cy="${y}" r="5" fill="white"/><path d="M${x-9},${y}h18 M${x},${y-9}v18"/></g><text x="${x+11}" y="${y+2}" font-size="6" font-weight="bold">${name}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400mm" height="260mm" viewBox="0 0 400 260"><rect width="400" height="260" fill="white"/><g font-family="Arial,sans-serif" fill="#102f50"><text x="200" y="15" text-anchor="middle" font-size="7" font-weight="bold">IDvida · ${escapeXml(environment.name)}</text><text x="200" y="25" text-anchor="middle" font-size="4">Realidade Aumentada · referência fixa horizontal</text>${cross(40,40,'A')}${cross(340,40,'B')}${cross(40,240,'C')}<path d="M50 40H330 M40 50V230" stroke="#8294a7" stroke-dasharray="2 2" fill="none"/><text x="200" y="37" text-anchor="middle" font-size="4">A → B = 300 mm</text><text x="55" y="145" font-size="4" transform="rotate(-90 55 145)">A → C = 200 mm</text>${qr}<text x="200" y="219" text-anchor="middle" font-size="4">Escaneie o QR. Na câmera, confirme os centros A, B e C.</text><text x="200" y="229" text-anchor="middle" font-size="3.5">${escapeXml(environment.id)}</text><text x="200" y="252" text-anchor="middle" font-size="4">Imprimir em A3 paisagem, escala 100%. Fixar plana. Não mover após mapear.</text></g></svg>`;
}
function register({ addRoute, getDb, getDeviceById, getCard, ok, fail, html, requestPublicBase, advance, verifyPanelSessionToken }) {
  const root = path.resolve(__dirname, '../../painel-original/ar');
  const card = id => { const row = getDeviceById(id); return row ? getCard(getDb(), row) : null; };
  const trackingReports=new Map();
  // No account or password is required. Each browser receives a private management capability
  // for its own demo environments; public consultation never grants modification rights.
  function owner(req,res,create=false){
    const match=String(req.headers.cookie||'').match(/(?:^|;\s*)idvida_ar_owner=([a-f0-9]{64})(?:;|$)/);
    let secret=match?.[1];
    if(!secret&&create){secret=crypto.randomBytes(32).toString('hex');const secure=requestPublicBase(req).startsWith('https:');res.setHeader('Set-Cookie','idvida_ar_owner='+secret+'; HttpOnly; SameSite=Strict; Path=/api/ar; Max-Age=2592000'+(secure?'; Secure':''));}
    return secret?crypto.createHash('sha256').update(secret).digest('hex'):null;
  }
  const master=req=>verifyPanelSessionToken?.(req)?.role==='master';
  addRoute('POST','/api/ar/environments/:id/tracking-status',async({params,body,res})=>{
    spatial.read(getDb(),params.id);
    if(!/^[a-f0-9-]{36}$/.test(body.session||'')||!['slam','webxr'].includes(body.provider)||!['NORMAL','LIMITED','UNAVAILABLE','NO_POSE'].includes(body.status)||!['INITIALIZING','UNSPECIFIED','UNDEFINED','MISSING_FIELDS'].includes(body.reason)||typeof body.pose!=='boolean'||typeof body.motion!=='boolean')return fail(res,400,'Estado de rastreamento inválido.');
    const now=Date.now();for(const [key,report]of trackingReports)if(now-report.received>600000)trackingReports.delete(key);
    const key=params.id+':'+body.session,previous=trackingReports.get(key);
    if(!previous||now-previous.received>=5000){if(trackingReports.size>=200)trackingReports.delete(trackingReports.keys().next().value);trackingReports.set(key,{environment:params.id,session:body.session,provider:body.provider,status:body.status,reason:body.reason,pose:body.pose,motion:body.motion,received:now});}
    ok(res,{received:true});
  });
  addRoute('GET','/api/ar/tracking-status',async({req,res})=>{if(!master(req))return fail(res,403,'Acesso restrito.');ok(res,[...trackingReports.values()].filter(report=>Date.now()-report.received<600000));});
  function mayEdit(req,res,id){
    spatial.read(getDb(),id);
    if(master(req))return true;
    const hash=owner(req,res),access=getDb().prepare('SELECT owner_hash FROM ar_environment_access WHERE environment_id = ?').get(id);
    if(hash&&access?.owner_hash===hash)return true;
    fail(res,403,'Abra este ambiente no navegador em que ele foi criado para editar ou mapear. A consulta pelo QR continua disponível.');return false;
  }
  addRoute('GET', '/ar', async ({res}) => html(res, 200, fs.readFileSync(path.join(root,'admin.html'),'utf8')));
  addRoute('GET', '/ar/ambiente/:id', async ({params,res}) => { spatial.read(getDb(),params.id); html(res,200,fs.readFileSync(path.join(root,'experience.html'),'utf8')); });
  // Serve the pinned Three.js package locally, loaded only by the AR experience.
  for (const file of ['three.module.js','three.core.js']) addRoute('GET','/ar/vendor/'+file,async({res})=>{res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'public, max-age=86400'});fs.createReadStream(path.resolve(__dirname,'../../node_modules/three/build',file)).pipe(res);});
  addRoute('GET','/ar/vendor/jsQR.js',async({res})=>{res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'public, max-age=86400'});fs.createReadStream(path.resolve(__dirname,'../../node_modules/jsqr/dist/jsQR.js')).pipe(res);});
  // Serve official, unmodified engine artifacts and their notices from the installed, pinned package.
  const engineRoot=path.resolve(__dirname,'../../node_modules/@8thwall/engine-binary/dist');
  function engineFiles(directory,prefix='') { for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
    const name=prefix+entry.name,absolute=path.join(directory,entry.name);
    if(entry.isDirectory()){engineFiles(absolute,name+'/');continue;}
    const mime={'.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.glb':'model/gltf-binary','.wasm':'application/wasm','.tflite':'application/octet-stream'}[path.extname(name)]||'text/plain; charset=utf-8';
    addRoute('GET','/ar/engine/'+name,async({res})=>{res.writeHead(200,{'Content-Type':mime,'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff'});fs.createReadStream(absolute).pipe(res);});
  }}
  engineFiles(engineRoot);
  addRoute('GET','/api/ar/environments',async({req,res})=>{const all=spatial.list(getDb());if(master(req))return ok(res,all);const hash=owner(req,res,true),ids=new Set(getDb().prepare('SELECT environment_id FROM ar_environment_access WHERE owner_hash = ?').all(hash).map(row=>row.environment_id));ok(res,all.filter(env=>ids.has(env.id)));});
  addRoute('POST','/api/ar/environments',async({req,res,body})=>{const environment=spatial.create(getDb(),body),hash=owner(req,res,true);getDb().prepare('INSERT INTO ar_environment_access (environment_id, owner_hash) VALUES (?, ?)').run(environment.id,hash);ok(res,environment,201);});
  addRoute('PATCH','/api/ar/environments/:id',async({req,res,params,body})=>{if(!mayEdit(req,res,params.id))return;const current=spatial.read(getDb(),params.id);ok(res,spatial.save(getDb(),current,body,{...current,...spatial.metadata(body)}));});
  addRoute('DELETE','/api/ar/environments/:id',async({req,res,params})=>{if(!mayEdit(req,res,params.id))return;getDb().prepare('DELETE FROM ar_environments WHERE id = ?').run(params.id);getDb().prepare('DELETE FROM ar_environment_access WHERE environment_id = ?').run(params.id);ok(res,{deleted:true});});
  addRoute('GET','/api/ar/devices',async({req,res})=>{ok(res,getDb().prepare('SELECT id FROM dispositivos ORDER BY nome ASC').all().map(row=>card(row.id)).filter(Boolean).map(c=>({id:c.backendId,name:c.name,sensorId:c.sensor?.mac||c.qrCode,sector:c.sector,unit:c.unitName})));});
  addRoute('PUT','/api/ar/environments/:id/mapping',async({req,res,params,body})=>{if(!mayEdit(req,res,params.id))return;ok(res,spatial.map(getDb(),params.id,body,card));});
  addRoute('POST','/api/ar/environments/:id/automatic-reference',async({req,res,params,body})=>{if(!mayEdit(req,res,params.id))return;ok(res,spatial.upgrade(getDb(),params.id,body));});
  addRoute('GET','/api/ar/environments/:id/target.json',async({params,req,res})=>{const environment=spatial.read(getDb(),params.id);if(environment.reference.method!=='image-target-v2')return fail(res,409,'Este ambiente ainda usa o mapeamento anterior.');ok(res,require('./services/arImageTarget').metadata(environment,requestPublicBase(req)));});
  addRoute('GET','/api/ar/environments/:id/target.png',async({params,req,res})=>{const environment=spatial.read(getDb(),params.id),buffer=await require('./services/arImageTarget').png(environment,requestPublicBase(req));res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store','Content-Length':buffer.length});res.end(buffer);});
  addRoute('GET','/api/ar/environments/:id',async({params,res})=>ok(res,spatial.read(getDb(),params.id)));
  addRoute('GET','/api/ar/environments/:id/readings',async({params,res})=>{
    const environment=spatial.read(getDb(),params.id);advance(getDb());
    ok(res,{revision:environment.revision,source:'Painel de testes — demonstração',fetchedAt:new Date().toISOString(),devices:environment.anchors.map(anchor=>{
      const c=card(anchor.deviceId);
      if(!c)return{anchorId:anchor.id,available:false,reason:'Equipamento removido do painel.'};
      const sensorId=c.sensor?.mac||c.qrCode;
      if(sensorId!==anchor.sensorId)return{anchorId:anchor.id,available:false,reason:'Sensor alterado. Revise o vínculo no mapeamento.'};
      return{anchorId:anchor.id,available:true,name:c.name,sensorId,temperature:c.temp,humidity:c.hum1,status:!c.online?'offline':c.stabilizing?'atencao':c.rawStatus,updatedAt:c.updated,model:c.sensor?.model||null,manufacturer:c.sensor?.manufacturer||null,calibration:{date:c.sensor?.calibrated_on||null,expires:c.sensor?.expires_on||null},range:{min:c.min,max:c.max},history:c.chart,certificateUrl:'/api/qr/'+encodeURIComponent(c.qrCode)+'/certificate',stabilizing:!!c.stabilizing,demonstration:true};
    })});
  });
  addRoute('GET','/api/ar/environments/:id/label.svg',async({params,req,res})=>{const environment=spatial.read(getDb(),params.id),base=requestPublicBase(req),url=new URL(base);if(url.protocol!=='https:'||['127.0.0.1','localhost','[::1]'].includes(url.hostname))return fail(res,400,'Gere a etiqueta no endereço público HTTPS do painel. Um QR com 127.0.0.1 ou localhost não abre no celular.');res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'});res.end(environment.reference.method==='image-target-v2'?require('./services/arImageTarget').label(environment,base):label(environment,base+'/ar/ambiente/'+environment.id));});
}
module.exports={register,label};
