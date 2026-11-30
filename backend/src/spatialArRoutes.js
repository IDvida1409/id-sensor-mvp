const fs = require('node:fs'), path = require('node:path');
const spatial = require('./services/spatialAr');
const { renderLabel } = require('./services/qrLabel');
const escapeXml = value => String(value).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
function label(environment, url) {
  const source = renderLabel(url, '', { markFraction: .25, protectPatterns: true });
  const qr = source.replace(/^<svg[^>]*>/, '<svg x="115" y="48" width="160" height="160" viewBox="'+ /viewBox="([^"]+)"/.exec(source)[1] +'">');
  const cross = (x,y,name) => `<g stroke="#102f50" stroke-width=".7"><circle cx="${x}" cy="${y}" r="5" fill="white"/><path d="M${x-9},${y}h18 M${x},${y-9}v18"/></g><text x="${x+11}" y="${y+2}" font-size="6" font-weight="bold">${name}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400mm" height="260mm" viewBox="0 0 400 260"><rect width="400" height="260" fill="white"/><g font-family="Arial,sans-serif" fill="#102f50"><text x="200" y="15" text-anchor="middle" font-size="7" font-weight="bold">IDvida · ${escapeXml(environment.name)}</text><text x="200" y="25" text-anchor="middle" font-size="4">Realidade Aumentada · referência fixa horizontal</text>${cross(40,40,'A')}${cross(340,40,'B')}${cross(40,240,'C')}<path d="M50 40H330 M40 50V230" stroke="#8294a7" stroke-dasharray="2 2" fill="none"/><text x="200" y="37" text-anchor="middle" font-size="4">A → B = 300 mm</text><text x="55" y="145" font-size="4" transform="rotate(-90 55 145)">A → C = 200 mm</text>${qr}<text x="200" y="219" text-anchor="middle" font-size="4">Escaneie o QR. Na câmera, confirme os centros A, B e C.</text><text x="200" y="229" text-anchor="middle" font-size="3.5">${escapeXml(environment.id)}</text><text x="200" y="252" text-anchor="middle" font-size="4">Imprimir em A3 paisagem, escala 100%. Fixar plana. Não mover após mapear.</text></g></svg>`;
}
function register({ addRoute, getDb, getDeviceById, getCard, ok, fail, html, requestPublicBase, requirePanelMaster, advance }) {
  const root = path.resolve(__dirname, '../../painel-original/ar');
  const card = id => { const row = getDeviceById(id); return row ? getCard(getDb(), row) : null; };
  addRoute('GET', '/ar', async ({res}) => html(res, 200, fs.readFileSync(path.join(root,'admin.html'),'utf8')));
  addRoute('GET', '/ar/ambiente/:id', async ({params,res}) => { spatial.read(getDb(),params.id); html(res,200,fs.readFileSync(path.join(root,'experience.html'),'utf8')); });
  // Serve the pinned Three.js package locally, loaded only by the AR experience.
  for (const file of ['three.module.js','three.core.js']) addRoute('GET','/ar/vendor/'+file,async({res})=>{res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8','Cache-Control':'public, max-age=86400'});fs.createReadStream(path.resolve(__dirname,'../../node_modules/three/build',file)).pipe(res);});
  addRoute('GET','/api/ar/environments',async({req,res})=>{if(!requirePanelMaster(req,res))return;ok(res,spatial.list(getDb()));});
  addRoute('POST','/api/ar/environments',async({req,res,body})=>{if(!requirePanelMaster(req,res))return;ok(res,spatial.create(getDb(),body),201);});
  addRoute('PATCH','/api/ar/environments/:id',async({req,res,params,body})=>{if(!requirePanelMaster(req,res))return;const current=spatial.read(getDb(),params.id);ok(res,spatial.save(getDb(),current,body,{...current,...spatial.metadata(body)}));});
  addRoute('DELETE','/api/ar/environments/:id',async({req,res,params})=>{if(!requirePanelMaster(req,res))return;spatial.read(getDb(),params.id);getDb().prepare('DELETE FROM ar_environments WHERE id = ?').run(params.id);ok(res,{deleted:true});});
  addRoute('GET','/api/ar/devices',async({req,res})=>{if(!requirePanelMaster(req,res))return;ok(res,getDb().prepare('SELECT id FROM dispositivos ORDER BY nome ASC').all().map(row=>card(row.id)).filter(Boolean).map(c=>({id:c.backendId,name:c.name,sensorId:c.sensor?.mac||c.qrCode,sector:c.sector,unit:c.unitName})));});
  addRoute('PUT','/api/ar/environments/:id/mapping',async({req,res,params,body})=>{if(!requirePanelMaster(req,res))return;ok(res,spatial.map(getDb(),params.id,body,card));});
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
  addRoute('GET','/api/ar/environments/:id/label.svg',async({params,req,res})=>{const environment=spatial.read(getDb(),params.id),base=requestPublicBase(req),url=new URL(base);if(url.protocol!=='https:'||['127.0.0.1','localhost','[::1]'].includes(url.hostname))return fail(res,400,'Gere a etiqueta no endereço público HTTPS do painel. Um QR com 127.0.0.1 ou localhost não abre no celular.');res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'});res.end(label(environment,base+'/ar/ambiente/'+environment.id));});
}
module.exports={register,label};
