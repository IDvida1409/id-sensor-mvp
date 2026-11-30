const sharp=require('sharp');
const {renderLabel}=require('./qrLabel');
const cache=new Map();
function artwork(environment,base){
  const source=renderLabel(base+'/ar/ambiente/'+environment.id,'',{markFraction:.25,protectPatterns:true});
  const qr=source.replace(/^<svg[^>]*>/,'<svg x="20" y="90" width="440" height="440" viewBox="'+/viewBox="([^"]+)"/.exec(source)[1]+'">');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640" viewBox="0 0 480 640"><rect width="480" height="640" fill="white"/><g font-family="Arial,sans-serif" fill="#103d63"><text x="240" y="48" text-anchor="middle" font-size="34" font-weight="bold">IDVIDA</text><text x="240" y="74" text-anchor="middle" font-size="15">CONSULTA DO AMBIENTE</text>${qr}<text x="240" y="566" text-anchor="middle" font-size="14">${environment.id}</text><text x="240" y="592" text-anchor="middle" font-size="15">Enquadre esta imagem para localizar a sala</text><text x="240" y="617" text-anchor="middle" font-size="12">Referência ${environment.reference.id.slice(0,8)}</text></g></svg>`;
}
function label(environment,base){
  const inner=artwork(environment,base).replace(/^<svg[^>]*>/,'<svg x="0" y="50" width="480" height="640" viewBox="0 0 480 640">');
  const escaped=environment.name.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="160mm" height="230mm" viewBox="0 0 480 690"><rect width="480" height="690" fill="white"/><text x="240" y="30" text-anchor="middle" font-family="Arial,sans-serif" font-size="20" fill="#103d63">${escaped}</text>${inner}</svg>`;
}
function metadata(environment,base){return{type:'PLANAR',name:'idvida-'+environment.reference.id,properties:{top:0,left:0,width:480,height:640,isRotated:false,originalWidth:480,originalHeight:640},imagePath:'/api/ar/environments/'+environment.id+'/target.png',metadata:{referenceId:environment.reference.id,url:base+'/ar/ambiente/'+environment.id,width:.16,height:.16*640/480}};}
async function png(environment,base){
  const key=environment.id+':'+environment.reference.id+':'+base;
  if(cache.has(key))return cache.get(key);
  const pending=sharp(Buffer.from(artwork(environment,base))).resize(480,640).grayscale().png().toBuffer();cache.set(key,pending);
  if(cache.size>32)cache.delete(cache.keys().next().value);
  try{return await pending;}catch(error){cache.delete(key);throw error;}
}
module.exports={label,metadata,png,artwork};
