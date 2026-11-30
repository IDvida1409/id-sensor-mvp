(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.IDSpatial=api;})(globalThis,()=>{
  const sub=(a,b)=>a.map((n,i)=>n-b[i]), dot=(a,b)=>a.reduce((s,n,i)=>s+n*b[i],0), norm=a=>Math.hypot(...a);
  function register(points, reference={ab:.3,ac:.2}) {
    if(!Array.isArray(points)||points.length!==3||points.some(p=>!Array.isArray(p)||p.length!==3||p.some(n=>!Number.isFinite(n))))throw Error('Confirme os três pontos físicos A, B e C.');
    const [a,b,c]=points,ab=sub(b,a),ac=sub(c,a),lengthB=norm(ab),lengthC=norm(ac);
    const heightError=Math.max(Math.abs(ab[1]),Math.abs(ac[1]));
    const orthogonality=dot(ab,ac)/(lengthB*lengthC);
    if(Math.abs(lengthB-reference.ab)>.025||Math.abs(lengthC-reference.ac)>.025||heightError>.02||Math.abs(orthogonality)>.15)throw Error('Os pontos não correspondem à etiqueta: A–B deve medir 30 cm e A–C, 20 cm. Confira a impressão em 100% e repita.');
    const h=Math.hypot(ab[0],ab[2]),x=[ab[0]/h,0,ab[2]/h],y=[0,1,0],z=[-x[2],0,x[0]];
    if(dot(ac,z)<=0)throw Error('Pontos invertidos. Confirme A, B e C na ordem impressa.');
    return {origin:[...a],x,y,z,quality:{method:'manual-three-point-horizontal-v1',ab:lengthB,ac:lengthC,orthogonality,heightError}};
  }
  function toWorld(reference,point){return reference.origin.map((n,i)=>n+reference.x[i]*point[0]+reference.y[i]*point[1]+reference.z[i]*point[2]);}
  function toLocal(reference,point){const p=sub(point,reference.origin);return[dot(p,reference.x),dot(p,reference.y),dot(p,reference.z)];}
  class TrackingGate {
    constructor(){this.calibrated=false;this.reason='Calibre a referência da sala.';}
    calibrate(){this.calibrated=true;this.reason='';}
    invalidate(reason='Rastreamento perdido. Recalibre a etiqueta da sala.'){this.calibrated=false;this.reason=reason;}
    update({hasPose,emulated=false,visible=true,anchorTracked=true}){if(!hasPose||emulated||!visible||!anchorTracked)this.invalidate();return this.calibrated;}
  }
  return {register,toWorld,toLocal,TrackingGate};
});
