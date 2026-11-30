// Real 8th Wall SLAM adapter. No camera pose, depth, or tracking state is synthesized.
let enginePromise;
let decoderPromise;
function loadQrDecoder(){if(globalThis.jsQR)return Promise.resolve(globalThis.jsQR);if(decoderPromise)return decoderPromise;decoderPromise=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='/ar/vendor/jsQR.js';script.onload=()=>resolve(globalThis.jsQR);script.onerror=()=>{decoderPromise=null;reject(new Error('Não foi possível carregar o reconhecimento do QR da sala.'));};document.head.append(script);});return decoderPromise;}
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
export async function runWorldTracking({THREE,canvas,onStart,onFrame,onError,onInterrupted,onEnd,signal,targetData,onImage,scale='absolute'}){
  globalThis.THREE=THREE;
  const XR8=await loadEngine();if(signal?.aborted)throw new DOMException('Cancelado','AbortError');await XR8.loadChunk('slam');const decode=targetData?await loadQrDecoder():null;if(signal?.aborted)throw new DOMException('Cancelado','AbortError');let active=true;
  XR8.clearCameraPipelineModules();
  XR8.XrController.configure({disableWorldTracking:false,enableWorldPoints:false,scale,imageTargetData:targetData?[targetData]:[]});
  let motionSamples=0,scanRequested=!!targetData,pixelActive=false,lastImageAt=0,lastDecode=0,lastImage=null;const startedAt=performance.now();
  const pixelModule=targetData?XR8.CameraPixelArray.pipelineModule({luminance:false,maxDimension:640}):null;
  function pixels(enabled){if(!pixelModule||pixelActive===enabled)return;pixelActive=enabled;if(enabled)XR8.addCameraPipelineModule(pixelModule);else XR8.removeCameraPipelineModule(pixelModule.name);}
  function imageEvent(event){if(!active||!scanRequested)return;lastImageAt=performance.now();lastImage=event.detail;pixels(true);}
  function readCode({processGpuResult}){
    if(!decode||!scanRequested)return;const now=performance.now(),image=processGpuResult?.camerapixelarray;if(now-lastDecode<750||!image?.pixels)return;lastDecode=now;
    const {rows,cols,rowBytes,pixels:source}=image;if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<=0||cols<=0||rows>1280||cols>1280||rowBytes<cols*4||source.length<rows*rowBytes)return;
    const rgba=new Uint8ClampedArray(rows*cols*4);for(let y=0;y<rows;y++)rgba.set(source.subarray(y*rowBytes,y*rowBytes+cols*4),y*cols*4);
    let code=decode(rgba,cols,rows,{inversionAttempts:'attemptBoth'});
    if(!code){const flipped=new Uint8ClampedArray(rgba.length);for(let y=0;y<rows;y++)flipped.set(rgba.subarray(y*cols*4,(y+1)*cols*4),(rows-1-y)*cols*4);code=decode(flipped,cols,rows,{inversionAttempts:'attemptBoth'});}
    if(code?.data===targetData.metadata.url&&lastImage&&performance.now()-lastImageAt<500)onImage?.(lastImage);
  }
  const motion=event=>{if(event.rotationRate?.alpha!=null||event.accelerationIncludingGravity?.x!=null)motionSamples++;};
  window.addEventListener('devicemotion',motion);
  const handle={provider:'slam',visibilityState:'visible',enabledFeatures:[],setReferenceScanning:enabled=>{scanRequested=!!enabled;lastImage=null;lastImageAt=0;if(!enabled)pixels(false);},recenter:()=>XR8.XrController.recenter(),end:async()=>{if(!active)return;active=false;window.removeEventListener('devicemotion',motion);signal?.removeEventListener('abort',handle.end);document.removeEventListener('visibilitychange',visibility);XR8.stop();XR8.clearCameraPipelineModules();onEnd?.();}};
  signal?.addEventListener('abort',handle.end,{once:true});
  function visibility(){handle.visibilityState=document.hidden?'hidden':'visible';if(document.hidden){onInterrupted();XR8.pause();}else XR8.resume();}
  document.addEventListener('visibilitychange',visibility);
  XR8.addCameraPipelineModules([
    XR8.GlTextureRenderer.pipelineModule(),XR8.Threejs.pipelineModule(),XR8.XrController.pipelineModule(),
    {name:'idvida-world-tracking',
      listeners:targetData?[
        {event:'reality.imagefound',process:imageEvent},
        {event:'reality.imageupdated',process:imageEvent},
        {event:'reality.imagelost',process:()=>{}},
      ]:[],
      onProcessCpu:readCode,
      onStart:()=>{if(!active)return;const xr=XR8.Threejs.xrScene();xr.camera.position.set(0,1.5,0);XR8.XrController.updateCameraProjectionMatrix({origin:xr.camera.position,facing:xr.camera.quaternion,cam:{nearClipPlane:scale==='responsive'?.0001:.01,farClipPlane:scale==='responsive'?1000000:1000}});onStart(xr,handle);},
      onUpdate:({processCpuResult})=>{if(!active)return;const reality=processCpuResult?.reality;let hits=[];if(reality?.trackingStatus==='NORMAL'){try{hits=XR8.XrController.hitTest(.5,.5,['FEATURE_POINT']);if(!hits.length)hits=XR8.XrController.hitTest(.5,.5);}catch{}}
        if(pixelActive&&performance.now()-lastImageAt>2500)pixels(false);
        const frame=trackingFrame(THREE,reality,hits);frame.trackingState.motionAvailable=motionSamples>0;frame.trackingState.elapsedSeconds=Math.floor((performance.now()-startedAt)/1000);onFrame(performance.now(),frame);},
      onPaused:()=>onInterrupted(),
      onCameraStatusChange:({status})=>{if(status==='failed')onError(Object.assign(new Error('Não foi possível acessar a câmera traseira. Verifique a permissão no navegador.'),{name:'NotAllowedError'}));},
      onException:exception=>onError(exception instanceof Error?exception:new Error(exception?.message||'O rastreamento foi interrompido.')),
    }
  ]);
  try{await XR8.run({canvas,allowedDevices:XR8.XrConfig.device().MOBILE,cameraConfig:{direction:XR8.XrConfig.camera().BACK},sessionConfiguration:{defaultEnvironment:{disabled:true}}});}catch(error){await handle.end();throw error;}
  return handle;
}
