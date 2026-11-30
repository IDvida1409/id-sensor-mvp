export function imageTransform(THREE,detail,reference){
  const finiteVector=v=>v&&['x','y','z'].every(k=>Number.isFinite(v[k]));
  if(!reference||![reference.width,reference.height].every(n=>Number.isFinite(n)&&n>0))return null;
  if(detail?.name!=='idvida-'+reference.id||!finiteVector(detail.position)||!finiteVector(detail.rotation)||!Number.isFinite(detail.rotation.w)||Math.abs(Math.hypot(detail.rotation.x,detail.rotation.y,detail.rotation.z,detail.rotation.w)-1)>.02||![detail.scale,detail.scaledWidth,detail.scaledHeight].every(n=>Number.isFinite(n)&&n>0))return null;
  if(Math.abs(detail.scaledWidth/detail.scaledHeight-reference.width/reference.height)>.02)return null;
  const unitsPerMeter=detail.scale*detail.scaledHeight/reference.height;
  if(unitsPerMeter<.001||unitsPerMeter>10000)return null;
  const position=new THREE.Vector3(detail.position.x,detail.position.y,detail.position.z),rotation=new THREE.Quaternion(detail.rotation.x,detail.rotation.y,detail.rotation.z,detail.rotation.w).normalize();
  return{matrix:new THREE.Matrix4().compose(position,rotation,new THREE.Vector3(unitsPerMeter,unitsPerMeter,unitsPerMeter)),position,rotation,unitsPerMeter};
}
export function rebaseAnchors(THREE,anchors,oldMatrix,newMatrix){
  const inverse=newMatrix.clone().invert(),oldQ=new THREE.Quaternion(),newQ=new THREE.Quaternion(),oldScale=new THREE.Vector3(),newScale=new THREE.Vector3(),unused=new THREE.Vector3();
  oldMatrix.decompose(unused,oldQ,oldScale);newMatrix.decompose(unused,newQ,newScale);
  return anchors.map(a=>({...a,position:new THREE.Vector3(...a.position).applyMatrix4(oldMatrix).applyMatrix4(inverse).toArray(),orientation:newQ.clone().invert().multiply(oldQ).multiply(new THREE.Quaternion(...a.orientation)).normalize().toArray(),displayOffset:a.displayOffset.map(n=>n*oldScale.x/newScale.x)}));
}
export class ImageSamples{
  constructor(){this.samples=[];}
  reset(){this.samples=[];}
  push(transform,time){
    const first=this.samples[0];
    if(first&&(time-this.samples.at(-1).time>1500||transform.position.distanceTo(first.transform.position)/transform.unitsPerMeter>.02||transform.rotation.angleTo(first.transform.rotation)>.06||Math.abs(transform.unitsPerMeter/first.transform.unitsPerMeter-1)>.05))this.reset();
    this.samples.push({transform,time});if(this.samples.length>24)this.samples.shift();
    if(this.samples.length<5||time-this.samples[0].time<300)return null;
    const dispersion=Math.max(...this.samples.map(s=>s.transform.position.distanceTo(transform.position)/transform.unitsPerMeter));
    if(dispersion>.02||this.samples.some(s=>s.transform.rotation.angleTo(transform.rotation)>.06))return null;
    return{samples:this.samples.length,dispersion,unitsPerMeter:transform.unitsPerMeter,seenAt:new Date().toISOString()};
  }
}
