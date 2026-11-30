// Real 8th Wall SLAM adapter. No camera pose, depth, or tracking state is synthesized.
let enginePromise;
export function mobileCameraAvailable(nav=globalThis.navigator,secure=globalThis.isSecureContext){
  const mobile=/iPhone|iPad|iPod|Android/i.test(nav?.userAgent||'')||(nav?.platform==='MacIntel'&&nav?.maxTouchPoints>1);
  return !!(secure&&mobile&&nav?.mediaDevices?.getUserMedia&&globalThis.WebAssembly);
}
export function requestMotionPermission(){
  // iOS requires these calls directly inside the user's tap, before awaiting script loading.
  return Promise.all([globalThis.DeviceOrientationEvent,globalThis.DeviceMotionEvent].map(type=>typeof type?.requestPermission==='function'?type.requestPermission():Promise.resolve('granted'))).then(results=>{
    if(results.some(result=>result!=='granted'))throw Object.assign(new Error('Autorize o acesso ao movimento para acompanhar a posição da câmera.'),{name:'NotAllowedError'});
  });
}
export function loadEngine(){
  if(globalThis.XR8)return Promise.resolve(globalThis.XR8);
  if(enginePromise)return enginePromise;
  enginePromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');let timer;
    function finish(error){clearTimeout(timer);window.removeEventListener('xrloaded',ready);if(error){enginePromise=null;script.remove();reject(error);}else resolve(globalThis.XR8);}
    function ready(){if(globalThis.XR8)finish();}
    script.src='/ar/engine/xr.js';script.async=true;script.dataset.preloadChunks='slam';script.onerror=()=>finish(new Error('Não foi possível carregar o rastreamento. Confira a conexão e tente novamente.'));
    window.addEventListener('xrloaded',ready);timer=setTimeout(()=>finish(new Error('O rastreamento demorou para carregar. Tente novamente com conexão estável.')),45000);document.head.append(script);
  });return enginePromise;
}
export function trackingFrame(THREE,reality,hits){
  const validVector=value=>value&&['x','y','z'].every(k=>Number.isFinite(value[k]));
  const normal=reality?.trackingStatus==='NORMAL'&&validVector(reality.position)&&validVector(reality.rotation)&&Number.isFinite(reality.rotation.w)&&(Array.isArray(reality.intrinsics)||ArrayBuffer.isView(reality.intrinsics))&&reality.intrinsics.length===16&&reality.intrinsics.every(Number.isFinite);
  const pose=normal?{emulatedPosition:false,transform:{position:reality.position,orientation:reality.rotation}}:null;
  return {
    trackingState:{status:reality?.trackingStatus||'UNAVAILABLE',reason:reality?.trackingReason||'UNSPECIFIED'},
    getViewerPose:()=>pose,
    getHitTestResults:()=>!normal?[]:(hits||[]).filter(hit=>['FEATURE_POINT','DETECTED_SURFACE','ESTIMATED_SURFACE'].includes(hit.type)&&validVector(hit.position)&&validVector(hit.rotation)&&Number.isFinite(hit.rotation.w)).map(hit=>({
      getPose:()=>({transform:{position:hit.position,matrix:new THREE.Matrix4().compose(new THREE.Vector3(hit.position.x,hit.position.y,hit.position.z),new THREE.Quaternion(hit.rotation.x,hit.rotation.y,hit.rotation.z,hit.rotation.w),new THREE.Vector3(1,1,1)).toArray()}})
    }))
  };
}
export async function runWorldTracking({THREE,canvas,onStart,onFrame,onError,onInterrupted,onEnd,signal}){
  globalThis.THREE=THREE;
  const XR8=await loadEngine();if(signal?.aborted)throw new DOMException('Cancelado','AbortError');await XR8.loadChunk('slam');if(signal?.aborted)throw new DOMException('Cancelado','AbortError');let active=true;
  XR8.clearCameraPipelineModules();
  XR8.XrController.configure({disableWorldTracking:false,enableWorldPoints:false,scale:'absolute'});
  let motionSamples=0;const startedAt=performance.now();
  const motion=event=>{if(event.rotationRate?.alpha!=null||event.accelerationIncludingGravity?.x!=null)motionSamples++;};
  window.addEventListener('devicemotion',motion);
  const handle={provider:'slam',visibilityState:'visible',enabledFeatures:[],recenter:()=>XR8.XrController.recenter(),end:async()=>{if(!active)return;active=false;window.removeEventListener('devicemotion',motion);signal?.removeEventListener('abort',handle.end);document.removeEventListener('visibilitychange',visibility);XR8.stop();XR8.clearCameraPipelineModules();onEnd?.();}};
  signal?.addEventListener('abort',handle.end,{once:true});
  function visibility(){handle.visibilityState=document.hidden?'hidden':'visible';if(document.hidden){onInterrupted();XR8.pause();}else XR8.resume();}
  document.addEventListener('visibilitychange',visibility);
  XR8.addCameraPipelineModules([
    XR8.GlTextureRenderer.pipelineModule(),XR8.Threejs.pipelineModule(),XR8.XrController.pipelineModule(),
    {name:'idvida-world-tracking',
      onStart:()=>{if(!active)return;const xr=XR8.Threejs.xrScene();xr.camera.position.set(0,1.5,0);XR8.XrController.updateCameraProjectionMatrix({origin:xr.camera.position,facing:xr.camera.quaternion});onStart(xr,handle);},
      onUpdate:({processCpuResult})=>{if(!active)return;const reality=processCpuResult?.reality;let hits=[];if(reality?.trackingStatus==='NORMAL'){try{hits=XR8.XrController.hitTest(.5,.5,['FEATURE_POINT']);}catch{}}
        const frame=trackingFrame(THREE,reality,hits);frame.trackingState.motionAvailable=motionSamples>0;frame.trackingState.elapsedSeconds=Math.floor((performance.now()-startedAt)/1000);onFrame(performance.now(),frame);},
      onPaused:()=>onInterrupted(),
      onCameraStatusChange:({status})=>{if(status==='failed')onError(Object.assign(new Error('Não foi possível acessar a câmera traseira. Verifique a permissão no navegador.'),{name:'NotAllowedError'}));},
      onException:exception=>onError(exception instanceof Error?exception:new Error(exception?.message||'O rastreamento foi interrompido.')),
    }
  ]);
  try{await XR8.run({canvas,allowedDevices:XR8.XrConfig.device().MOBILE,cameraConfig:{direction:XR8.XrConfig.camera().BACK},sessionConfiguration:{defaultEnvironment:{disabled:true}}});}catch(error){await handle.end();throw error;}
  return handle;
}
