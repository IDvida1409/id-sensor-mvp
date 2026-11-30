import * as THREE from '/ar/vendor/three.module.js';
import {mobileCameraAvailable,requestMotionPermission,runWorldTracking} from '/ar/slam-runtime.js';
import {imageTransform,rebaseAnchors,ImageSamples} from '/ar/image-registration.js';
const $=id=>document.getElementById(id),spatial=globalThis.IDSpatial;
const environmentId=decodeURIComponent(location.pathname.split('/').filter(Boolean).pop());
const mapping=new URLSearchParams(location.search).get('mode')==='map';
const gate=new spatial.TrackingGate();
let environment,devices=[],readings=new Map(),draft=[],session,renderer,scene,camera,space,hitSource,reticle,room,reference,points=[],latestHit=null,stableHits=[],quality=null,anchor=null,anchorOffset=null,referenceCandidate=null,pollTimer=null,requestInFlight=false,lastPoll=0,selected=null,saving=false,lost=false,ended=false;
let panels=new Map(),lastPose=null,poseReady=false,stableSince=0,anchorPending=false,anchorAttempted=false,calibrationEpoch=0,nativeAvailable=false,startEpoch=0;
let automatic=false,targetData=null,boundReference=false,waitingImage=false,draftInvalid=false,latestImage=null,lastAppliedImage=0;const imageSamples=new ImageSamples();
const raycaster=new THREE.Raycaster(),tempMatrix=new THREE.Matrix4(),up=new THREE.Vector3(0,1,0);
const COLORS={normal:'#219b65',atencao:'#c58a14',critico:'#c8413d',offline:'#778494',manutencao:'#778494'};
const trackingSession=crypto.randomUUID();let lastTrackingReport=0,reportPending=false;
function reportTracking(frame,reliable){
  if(reportPending||Date.now()-lastTrackingReport<10000)return;
  const state=frame.trackingState||{},status=['NORMAL','LIMITED','UNAVAILABLE'].includes(state.status)?state.status:(reliable?'NORMAL':'NO_POSE'),reason=['INITIALIZING','UNSPECIFIED','UNDEFINED'].includes(state.reason)?state.reason:'MISSING_FIELDS';
  lastTrackingReport=Date.now();reportPending=true;
  // Only short-lived state flags are sent. No camera frames, audio, positions or device identifiers.
  api('/api/ar/environments/'+environmentId+'/tracking-status',{session:trackingSession,provider:session.provider==='slam'?'slam':'webxr',status,reason,pose:!!reliable,motion:!!state.motionAvailable},'POST').catch(()=>{}).finally(()=>{reportPending=false;});
}
function sessionToken(){try{return JSON.parse(localStorage.getItem('idsensor.panel.session.v2')||'null')?.token||'';}catch{return'';}}
async function api(url,body,method='PUT'){
  const response=await fetch(url,{method:body?method:'GET',cache:'no-store',headers:{'Content-Type':'application/json',...(mapping&&sessionToken()?{Authorization:'Bearer '+sessionToken()}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const result=await response.json();if(!response.ok)throw Error(result.message||'Falha na comunicação.');return result.data;
}
function error(text){$('xr-error').hidden=!text;$('xr-error').textContent=text;}
function notice(text){$('intro-error').hidden=!text;$('intro-error').textContent=text;}
const vector=point=>new THREE.Vector3(...point);
function matrixFromReference(ref){return new THREE.Matrix4().makeBasis(vector(ref.x),vector(ref.y),vector(ref.z)).setPosition(vector(ref.origin));}
function clearPanels(){for(const item of panels.values()){item.mesh.geometry.dispose();item.mesh.material.map.dispose();item.mesh.material.dispose();room?.remove(item.mesh);}panels.clear();}
function invalidate(reason){
  if(automatic&&mapping&&!boundReference&&draft.length&&gate.calibrated)draftInvalid=true;
  calibrationEpoch++;gate.invalidate(reason);lost=true;poseReady=false;room&&(room.visible=false);reticle&&(reticle.visible=false);points=[];reference=null;quality=null;stableHits=[];stableSince=0;latestHit=null;
  anchor?.delete();anchor=null;anchorOffset=null;referenceCandidate=null;anchorPending=false;anchorAttempted=false;
  latestImage=null;imageSamples.reset();
  if(automatic)session?.setReferenceScanning?.(true);
  $('tracking-preparation').hidden=false;$('calibration-controls').hidden=true;$('map-controls').hidden=true;$('view-controls').hidden=true;$('recalibrate').hidden=true;
  $('xr-title').textContent='Reconhecer o espaço';$('xr-instruction').textContent=reason;$('capture-reference').textContent='Confirmar ponto A';$('capture-reference').disabled=true;
  if(selected){selected=null;$('detail-controls').hidden=true;}
  if(automatic){$('calibration-controls').hidden=true;$('reset-draft').hidden=!draftInvalid;}
}
function resumeCalibration(){invalidate('Aponte para uma superfície com detalhes e movimente o celular suavemente para a frente e para trás.');error('');}
function showMode(){
  $('calibration-controls').hidden=true;$('map-controls').hidden=!mapping;$('view-controls').hidden=mapping;$('recalibrate').hidden=false;
  $('xr-title').textContent=mapping?'Mapear equipamentos':'Consultar equipamentos';
  $('xr-instruction').textContent=mapping?'Posicione os cards na frente dos equipamentos físicos.':'Movimente a câmera pela sala. A etiqueta não precisa permanecer visível.';
  updateList();
}
function refreshOptions(){
  const previous=$('device').value;$('device').replaceChildren();
  for(const d of devices){const option=document.createElement('option');option.value=d.id;option.textContent=d.name+' · '+d.sensorId+(draft.some(a=>a.deviceId===d.id)?' · mapeado':'');$('device').append(option);}
  if(devices.some(d=>d.id===previous))$('device').value=previous;
  $('remove-equipment').hidden=!draft.some(a=>a.deviceId===$('device').value);
}
function updateList(){
  $('mapping-list').replaceChildren();for(const a of draft){const li=document.createElement('li');li.textContent=devices.find(d=>d.id===a.deviceId)?.name||a.deviceId;$('mapping-list').append(li);}refreshOptions();$('add-equipment').textContent=draft.some(a=>a.deviceId===$('device').value)?'Reposicionar equipamento':'Adicionar equipamento';
  if(automatic)$('save-map').textContent=boundReference?'Salvar mapeamento':'Concluir e gerar QR';
}
function receiveImage(detail){
  if(!automatic||!room)return;const transform=imageTransform(THREE,detail,environment.reference);if(!transform)return;
  const now=performance.now(),stats=imageSamples.push(transform,now);if(stats)latestImage={transform,stats,time:now};
}
function applyImageReference(){
  if(!latestImage||performance.now()-latestImage.time>500||latestImage.time===lastAppliedImage)return false;lastAppliedImage=latestImage.time;
  const {transform,stats}=latestImage;
  if(boundReference&&gate.calibrated){quality={method:environment.reference.method,targetName:targetData.name,...stats};if(waitingImage){waitingImage=false;$('reference-controls').hidden=true;session?.setReferenceScanning?.(false);$('xr-instruction').textContent='Referência reconhecida. Confira as posições e salve o mapeamento.';}return true;}
  if(!boundReference){if(draftInvalid)return false;draft=rebaseAnchors(THREE,draft,room.matrix,transform.matrix);}
  if(!boundReference||!gate.calibrated)room.matrix.copy(transform.matrix);
  boundReference=true;waitingImage=false;quality={method:environment.reference.method,targetName:targetData.name,...stats};gate.calibrate();session?.setReferenceScanning?.(false);$('tracking-preparation').hidden=true;$('reference-controls').hidden=true;showMode();redraw();return true;
}
function fitText(ctx,value,x,y,width,size=30){ctx.font=`600 ${size}px "Segoe UI",Arial`;let text=String(value??'—');while(ctx.measureText(text).width>width&&text.length>1)text=text.slice(0,-2)+'…';ctx.fillText(text,x,y);}
function textureFor(a,data,expanded=false,tab='history'){
  const canvas=document.createElement('canvas');canvas.width=960;canvas.height=expanded?1120:550;const ctx=canvas.getContext('2d');
  const stale=Date.now()-lastPoll>30000,status=!data?.available||stale?'offline':data.status,color=COLORS[status]||COLORS.atencao;
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,960,canvas.height);ctx.fillStyle=color;ctx.fillRect(0,0,960,16);
  ctx.fillStyle='#193454';fitText(ctx,data?.name||devices.find(d=>d.id===a.deviceId)?.name||'Equipamento',35,80,890,42);
  ctx.fillStyle='#60788d';fitText(ctx,data?.sensorId||a.sensorId,35,130,890,27);
  ctx.fillStyle=color;ctx.font='700 105px "Segoe UI",Arial';ctx.fillText(data?.available&&Number.isFinite(data.temperature)?data.temperature.toFixed(1)+' °C':'— °C',35,265);
  ctx.fillStyle='#193454';ctx.font='32px "Segoe UI",Arial';ctx.fillText('Umidade: '+(Number.isFinite(data?.humidity)?data.humidity+' %':'indisponível'),35,330);
  const statusText=stale?'DADOS DESATUALIZADOS':!data?.available?'VÍNCULO INDISPONÍVEL':data.stabilizing?'EM ESTABILIZAÇÃO':({normal:'NORMAL',atencao:'ATENÇÃO',critico:'CRÍTICO',offline:'SEM COMUNICAÇÃO',manutencao:'MANUTENÇÃO'}[data.status]||'ATENÇÃO');
  ctx.fillStyle=color;fitText(ctx,statusText,35,390,890,32);ctx.fillStyle='#60788d';ctx.font='26px "Segoe UI",Arial';ctx.fillText('Última leitura: '+(data?.updatedAt?new Date(data.updatedAt).toLocaleTimeString('pt-BR'):'—'),35,435);
  ctx.font='25px "Segoe UI",Arial';ctx.fillText('Painel de testes · dados de demonstração',35,485);ctx.fillText(expanded?'Toque para recolher':'Toque para consultar detalhes',35,525);
  if(expanded){ctx.fillStyle='#e1e8f1';ctx.fillRect(30,557,900,2);ctx.fillStyle='#193454';const titles={history:'Histórico de temperatura',technical:'Dados técnicos',certificate:'Certificado de calibração',maintenance:'Histórico de manutenção',components:'Componentes substituídos'};fitText(ctx,titles[tab],35,620,890,36);
    const lines=[];
    if(tab==='history'){
      const values=(data?.history||[]).filter(Number.isFinite);if(values.length){const low=Math.min(...values)-.2,high=Math.max(...values)+.2;ctx.strokeStyle=color;ctx.lineWidth=6;ctx.beginPath();values.forEach((v,i)=>{const x=60+i*840/Math.max(1,values.length-1),y=900-(v-low)/(high-low)*210;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();lines.push('Série do painel de testes · demonstração',`Mínima: ${Math.min(...values).toFixed(1)} °C · Máxima: ${Math.max(...values).toFixed(1)} °C`);}else lines.push('Sem série disponível no painel.');
    }else if(tab==='technical')lines.push('Modelo: '+(data?.model||'Não informado'),'Sensor: '+a.sensorId,'Faixa configurada: '+(data?.range?data.range.min+' a '+data.range.max+' °C':'—'),'Posição vinculada a este equipamento.');
    else if(tab==='certificate')lines.push('Calibração: '+(data?.calibration?.date||'Não informada'),'Vencimento: '+(data?.calibration?.expires||'Não informado'),'Use “Visualizar certificado” para abrir o PDF.','Ao voltar, recalibre a etiqueta da sala.');
    else if(tab==='maintenance')lines.push('EXEMPLO FICTÍCIO · DEMONSTRAÇÃO','Inspeção preventiva: sem pendências.','Sem integração com manutenção nesta POC.');
    else lines.push('EXEMPLO FICTÍCIO · DEMONSTRAÇÃO','Nenhum componente registrado neste exemplo.','Sem integração com manutenção nesta POC.');
    ctx.fillStyle='#4b637b';lines.forEach((line,i)=>fitText(ctx,line,35,685+i*55,890,28));
  }
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;return texture;
}
function redraw(){
  if(!room)return;clearPanels();for(const a of draft){const data=readings.get(a.id),expanded=selected===a.id,texture=textureFor(a,data,expanded,$('detail-tab').value),width=automatic&&!boundReference?(a.previewWidthUnits||.65):.65;const mesh=new THREE.Mesh(new THREE.PlaneGeometry(width,width*(expanded?1120:550)/960),new THREE.MeshBasicMaterial({map:texture,transparent:false,side:THREE.FrontSide}));mesh.position.copy(vector(a.position));mesh.quaternion.fromArray(a.orientation);mesh.position.add(vector(a.displayOffset).applyQuaternion(mesh.quaternion));mesh.userData.anchorId=a.id;room.add(mesh);panels.set(a.id,{mesh,anchor:a});}
}
async function poll(){if(requestInFlight||!session||ended)return;clearTimeout(pollTimer);requestInFlight=true;try{
  const revisionAtRequest=environment.revision,payload=await api('/api/ar/environments/'+environmentId+'/readings');if(environment.revision!==revisionAtRequest)return;
  if(payload.revision!==environment.revision){invalidate('O mapeamento foi alterado. Saia e reabra o ambiente para usar a versão atual.');$('capture-reference').disabled=true;ended=true;return;}
  lastPoll=Date.now();const next=new Map(payload.devices.map(d=>[d.anchorId,d]));if(mapping&&automatic)for(const a of draft)if(!next.has(a.id)&&readings.has(a.id))next.set(a.id,readings.get(a.id));readings=next;redraw();
  if(payload.devices.some(d=>!d.available))error('Um sensor foi alterado ou removido. Seu card ficará oculto até o responsável revisar o mapeamento.');
}catch(e){error('Sem atualização do painel. Os cards serão ocultados após 30 segundos sem resposta.');}finally{requestInFlight=false;if(session&&!ended)pollTimer=setTimeout(poll,10000);}}
function selectPanel(inputSource,frame){
  if(mapping||!gate.calibrated||!room.visible||!inputSource)return;const pose=frame.getPose(inputSource.targetRaySpace,space);if(!pose)return;
  tempMatrix.fromArray(pose.transform.matrix);raycaster.ray.origin.setFromMatrixPosition(tempMatrix);raycaster.ray.direction.set(0,0,-1).transformDirection(tempMatrix);
  selectRay();
}
function selectRay(){
  if(mapping||!gate.calibrated||!room?.visible)return;scene.updateMatrixWorld(true);
  const hits=raycaster.intersectObjects([...panels.values()].map(p=>p.mesh).filter(m=>m.visible),false);if(!hits.length)return;
  selected=selected===hits[0].object.userData.anchorId?null:hits[0].object.userData.anchorId;$('detail-controls').hidden=!selected;$('certificate').hidden=$('detail-tab').value!=='certificate'||!selected;redraw();
}
function stableHit(frame,time){
  latestHit=null;reticle.visible=false;
  const hit=frame.getHitTestResults(hitSource)[0],pose=hit?.getPose(space);if(!pose){stableHits=[];stableSince=0;return;}
  const p=[pose.transform.position.x,pose.transform.position.y,pose.transform.position.z];
  const distance=lastPose?Math.hypot(p[0]-lastPose.transform.position.x,p[1]-lastPose.transform.position.y,p[2]-lastPose.transform.position.z):1;
  const tolerance=automatic?(boundReference?new THREE.Vector3().setFromMatrixScale(room.matrix).x*.012:Math.max(.001,distance*.01)):.012;
  // Calibration requires a horizontal, upward facing physical surface.
  if(!gate.calibrated&&pose.transform.matrix[5]<.95){stableHits=[];stableSince=0;return;}
  if(stableHits.length&&Math.hypot(...p.map((n,i)=>n-stableHits[0][i]))>tolerance){stableHits=[];stableSince=time;}
  if(!stableHits.length)stableSince=time;
  stableHits.push(p);if(stableHits.length>45)stableHits.shift();
  reticle.matrix.fromArray(pose.transform.matrix);if(automatic)reticle.matrix.scale(new THREE.Vector3().setScalar(distance*.015/.018));reticle.visible=true;
  if(time-stableSince>=(automatic?600:800)&&stableHits.length>=(automatic?6:12)){latestHit={hit,position:p,pose};reticle.material.color.set('#27b77d');}else reticle.material.color.set('#d5a233');
}
async function captureReference(){
  if(!latestHit||!poseReady||ended)return;const captured=latestHit;
  points.push([...captured.position]);if(points.length===1)referenceCandidate=captured.hit;
  stableHits=[];latestHit=null;$('capture-reference').disabled=true;
  if(points.length<3){const name=['A','B','C'][points.length];$('capture-reference').textContent='Confirmar ponto '+name;$('xr-instruction').textContent='Aponte para o centro do ponto '+name+' da mesma etiqueta.';return;}
  try{
    reference=spatial.register(points,environment.reference);quality=reference.quality;const matrix=matrixFromReference(reference);room.matrix.copy(matrix);
    // XR anchors are session-only. Persistent recovery is supplied by physical A/B/C registration, never by serializing XR coordinates.
    // Creation is deferred to an active XR animation frame. Old hit results cannot be reused across frames.
    anchorPending=true;anchorAttempted=false;
    if(!session||ended||!poseReady){anchor?.delete();anchor=null;return;}
    gate.calibrate();lost=false;room.visible=true;showMode();error('');redraw();
  }catch(e){invalidate('A calibração não foi aceita. Recomece pelo ponto A.');error(e.message);}
}
function addEquipment(){
  if(!gate.calibrated||!latestHit||!poseReady||ended)return;
  const device=devices.find(d=>d.id===$('device').value);if(!device)return;
  const frontAngle=Number($('front-angle').value),height=Number($('display-height').value),front=Number($('display-front').value);
  if(!Number.isFinite(frontAngle)||Math.abs(frontAngle)>180||!Number.isFinite(height)||Math.abs(height)>2||!Number.isFinite(front)||front<.05||front>2){error('Confira os ajustes de frente e de posição do card.');return;}
  const worldPoint=vector(latestHit.position),direction=new THREE.Vector3(lastPose.transform.position.x,lastPose.transform.position.y,lastPose.transform.position.z).sub(worldPoint);direction.y=0;if(direction.length()<.1){error('Afaste um pouco a câmera e aponte frontalmente para o equipamento.');return;}
  direction.normalize();const yaw=Math.atan2(direction.x,direction.z)+THREE.MathUtils.degToRad(frontAngle),worldQ=new THREE.Quaternion().setFromAxisAngle(up,yaw);
  const roomQ=new THREE.Quaternion().setFromRotationMatrix(room.matrix),localQ=roomQ.clone().invert().multiply(worldQ),local=worldPoint.applyMatrix4(room.matrix.clone().invert());
  const distance=Math.hypot(latestHit.position[0]-lastPose.transform.position.x,latestHit.position[1]-lastPose.transform.position.y,latestHit.position[2]-lastPose.transform.position.z),previewWidthUnits=automatic&&!boundReference?Math.max(.01,distance*.35):.65,factor=previewWidthUnits/.65;
  const old=draft.find(a=>a.deviceId===device.id),a={id:old?.id||crypto.randomUUID(),deviceId:device.id,sensorId:device.sensorId,position:local.toArray(),orientation:localQ.toArray(),displayOffset:[0,height*factor,front*factor],previewWidthUnits,referenceId:environment.reference.id};
  draft=draft.filter(a=>a.deviceId!==device.id);draft.push(a);error('');updateList();redraw();
  if(automatic)api('/devices/'+encodeURIComponent(device.id)).then(c=>{readings.set(a.id,{available:true,name:c.name,sensorId:c.sensor?.mac||c.qrCode,temperature:c.temp,humidity:c.hum1,status:c.online?c.rawStatus:'offline',updatedAt:c.updated,model:c.sensor?.model,range:{min:c.min,max:c.max},history:c.chart,demonstration:true});redraw();}).catch(()=>{});
}
async function saveMap(){
  if(automatic&&!draft.length){error('Adicione pelo menos um equipamento pela câmera.');return;}
  if(automatic&&!boundReference){waitingImage=true;$('reference-controls').hidden=false;$('xr-title').textContent='Concluir o cadastro';$('xr-instruction').textContent='O posicionamento está nesta sessão. Para salvar e recuperar em outro acesso, fixe o QR da sala e enquadre sua imagem inteira.';$('xr-tracking').textContent='Aguardando reconhecimento automático do QR.';return;}
  if(automatic&&Date.now()-Date.parse(quality?.seenAt||0)>90000){waitingImage=true;imageSamples.reset();session?.setReferenceScanning?.(true);$('reference-controls').hidden=false;error('Enquadre novamente o QR da sala antes de salvar.');return;}
  if(!gate.calibrated||!quality||saving||!draft.length){error('Calibre a sala e adicione pelo menos um equipamento antes de salvar.');return;}
  saving=true;$('save-map').disabled=true;try{
    const saved=await api('/api/ar/environments/'+environmentId+'/mapping',{revision:environment.revision,referenceId:environment.reference.id,calibration:quality,anchors:draft});environment=saved;draft=structuredClone(saved.anchors);error('');$('xr-instruction').textContent='Mapeamento salvo. Feche a sessão e teste o QR em outro aparelho. Recalibre A, B e C ao reabrir.';updateList();await poll();
  }catch(e){error(e.message);}finally{saving=false;$('save-map').disabled=false;}
}
function frameLoop(time,frame){
  if(!frame||!session||ended){if(room)room.visible=false;return;}
  const pose=frame.getViewerPose(space),wasCalibrated=gate.calibrated,reliable=!!pose&&!pose.emulatedPosition&&session.visibilityState==='visible';
  reportTracking(frame,reliable);
  gate.update({hasPose:!!pose,emulated:!!pose?.emulatedPosition,visible:session.visibilityState==='visible'});
  poseReady=reliable;lastPose=pose;
  if(!reliable){if(wasCalibrated||points.length||!$('calibration-controls').hidden)invalidate('O rastreamento foi interrompido. Reconheça o espaço novamente antes de alinhar a etiqueta.');room.visible=false;reticle.visible=false;
    const state=frame.trackingState;$('xr-tracking').textContent=state?.reason==='INITIALIZING'?'Preparando a posição: aproxime e afaste o celular lentamente.':'Aguardando reconhecimento do espaço.';
    $('tracking-detail').textContent=state?.motionAvailable===false&&state.elapsedSeconds>=8?'Ainda não recebemos dados de movimento do navegador. Confira a permissão de movimento no Safari.':state?.elapsedSeconds>=25?'O rastreador ainda não conseguiu iniciar. Tente uma superfície com mais detalhes ou use “Reiniciar reconhecimento”.':'';
    $('retry-tracking').hidden=session.provider!=='slam';$('capture-reference').disabled=true;$('add-equipment').disabled=true;if(session.provider!=='slam')renderer.render(scene,camera);return;}
  if(automatic){
    if(latestImage)applyImageReference();
    if(!gate.calibrated){
      if(mapping&&!environment.mappedAt&&!boundReference&&!waitingImage&&!draftInvalid){room.matrix.identity();gate.calibrate();$('tracking-preparation').hidden=true;showMode();$('xr-title').textContent='Posicionar equipamentos';$('xr-instruction').textContent='Selecione o equipamento e aponte a câmera para onde seu card deve aparecer.';}
      else{room.visible=false;reticle.visible=false;$('calibration-controls').hidden=true;$('xr-tracking').textContent=draftInvalid?'A sessão foi interrompida. Recomece as posições que ainda não foram salvas.':'Enquadre a imagem inteira do QR da sala para reconhecer a referência automaticamente.';$('reset-draft').hidden=!draftInvalid;if(session.provider!=='slam')renderer.render(scene,camera);return;}
    }
  }else if(!gate.calibrated&&!$('tracking-preparation').hidden){$('tracking-preparation').hidden=true;$('calibration-controls').hidden=false;$('xr-title').textContent='Alinhar a etiqueta';$('xr-instruction').textContent='Posição reconhecida. Agora aponte para o centro do ponto A da etiqueta fixa da sala.';}
  if(anchor&&gate.calibrated){const anchorPose=frame.getPose(anchor.anchorSpace,space);if(!anchorPose||!frame.trackedAnchors?.has(anchor)){invalidate('A referência espacial foi perdida. Recalibre a etiqueta.');}else{
    const current=new THREE.Matrix4().fromArray(anchorPose.transform.matrix);if(!anchorOffset)anchorOffset=current.clone().invert().multiply(room.matrix);room.matrix.copy(current.multiply(anchorOffset));
  }}
  if(!gate.calibrated||mapping||anchorPending)stableHit(frame,time);else reticle.visible=false;
  $('capture-reference').disabled=!latestHit;$('add-equipment').disabled=!latestHit||!gate.calibrated;
  if(anchorPending&&!session.enabledFeatures?.includes('anchors'))anchorPending=false;
  if(anchorPending&&!anchorAttempted&&latestHit?.hit.createAnchor){
    anchorAttempted=true;anchorPending=false;const activeSession=session,epoch=calibrationEpoch;
    try{latestHit.hit.createAnchor().then(created=>{if(session!==activeSession||epoch!==calibrationEpoch||!gate.calibrated||ended){created.delete();return;}anchor=created;anchorOffset=null;}).catch(()=>{});}catch{}
  }
  $('xr-tracking').textContent=gate.calibrated?(mapping?(latestHit?'Posição disponível. Toque em Adicionar equipamento.':'Aponte para uma superfície com detalhes e aguarde o círculo ficar verde.'):'Rastreamento espacial ativo'):latestHit?'Referência estável. Pode confirmar.':'Mova devagar e mantenha a mira sobre a referência.';
  room.visible=gate.calibrated;
  const fresh=Date.now()-lastPoll<30000;
  for(const [id,p]of panels){const d=readings.get(id);p.mesh.visible=mapping||!!d?.available&&fresh;}
  if(!mapping&&room.visible&&!fresh)$('xr-tracking').textContent='Sem dados recentes. Aguardando atualização do painel.';
  if(session.provider!=='slam')renderer.render(scene,camera);
}
function setupSpatialScene(){
  room=new THREE.Group();room.matrixAutoUpdate=false;room.visible=false;scene.add(room);
  reticle=new THREE.Mesh(new THREE.RingGeometry(.012,.018,32).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:'#d5a233',side:THREE.DoubleSide}));reticle.matrixAutoUpdate=false;reticle.visible=false;scene.add(reticle);
}
async function startWebXR(){
  startEpoch++;
  $('start').disabled=true;notice('');let pending;
  try{
    if(!isSecureContext)throw Error('Abra este ambiente por HTTPS.');
    // Required features ensure we never replace world tracking with a camera-only overlay.
    pending=await navigator.xr.requestSession('immersive-ar',{requiredFeatures:['local','hit-test','dom-overlay'],optionalFeatures:['anchors'],domOverlay:{root:$('xr-overlay')}});session=pending;ended=false;
    session.addEventListener('end',cleanup,{once:true});session.addEventListener('visibilitychange',()=>{if(session?.visibilityState!=='visible')invalidate('A sessão foi interrompida. Recalibre a etiqueta para continuar.');});
    $('xr-overlay').hidden=false;
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setSize(innerWidth,innerHeight);renderer.domElement.id='xr-canvas';document.body.prepend(renderer.domElement);renderer.xr.enabled=true;renderer.xr.setReferenceSpaceType('local');
    scene=new THREE.Scene();camera=new THREE.PerspectiveCamera();setupSpatialScene();
    await renderer.xr.setSession(session);space=renderer.xr.getReferenceSpace();space.addEventListener('reset',()=>invalidate('O sistema refez a referência espacial. Recalibre a etiqueta.'));
    const viewer=await session.requestReferenceSpace('viewer');hitSource=await session.requestHitTestSource({space:viewer});
    session.addEventListener('select',event=>selectPanel(event.inputSource,event.frame));
    $('xr-overlay').addEventListener('beforexrselect',event=>{if(event.target.closest('button,input,select,label,.hud'))event.preventDefault();});
    resumeCalibration();renderer.setAnimationLoop(frameLoop);clearTimeout(pollTimer);await poll();
  }catch(e){if(pending){try{await pending.end();}catch{}}cleanup();if(e.name==='NotSupportedError'&&mobileCameraAvailable()){nativeAvailable=false;return startSlam();}notice(e.name==='NotAllowedError'?'A câmera ou a sessão de AR não foi autorizada. Permita o acesso e tente novamente.':e.message);$('start').disabled=false;}
}
async function startSlam(){
  // Request sensor access while this tap still carries user activation in Safari.
  const permission=requestMotionPermission(),epoch=++startEpoch,abort=new AbortController();let cancelled=false,handle=null;
  $('start').disabled=true;notice('');ended=false;$('xr-overlay').hidden=false;$('xr-title').textContent='Iniciar câmera';$('xr-instruction').textContent='Carregando o rastreamento. Autorize a câmera e o movimento quando solicitado.';$('xr-tracking').textContent='Preparando realidade aumentada…';$('calibration-controls').hidden=true;$('map-controls').hidden=true;$('view-controls').hidden=true;
  session={provider:'slam',enabledFeatures:[],visibilityState:'visible',end:async()=>{cancelled=true;abort.abort();if(handle)await handle.end();else if(epoch===startEpoch)cleanup();}};
  try{
    await permission;if(cancelled)return;
    const canvas=document.createElement('canvas');canvas.id='xr-canvas';canvas.width=Math.round(innerWidth*Math.min(devicePixelRatio,2));canvas.height=Math.round(innerHeight*Math.min(devicePixelRatio,2));document.body.prepend(canvas);
    canvas.addEventListener('touchmove',event=>event.preventDefault(),{passive:false});
    canvas.addEventListener('pointerup',event=>{if(!camera||!session||session.provider!=='slam')return;const r=canvas.getBoundingClientRect();raycaster.setFromCamera(new THREE.Vector2((event.clientX-r.left)/r.width*2-1,-(event.clientY-r.top)/r.height*2+1),camera);selectRay();});
    handle=await runWorldTracking({THREE,canvas,signal:abort.signal,targetData,onImage:receiveImage,scale:automatic?'responsive':'absolute',
      onStart:(xr,active)=>{if(cancelled||epoch!==startEpoch){active.end();return;}session=active;scene=xr.scene;camera=xr.camera;renderer=xr.renderer;space=null;setupSpatialScene();resumeCalibration();clearTimeout(pollTimer);poll();},
      onFrame:(time,frame)=>{if(!cancelled&&epoch===startEpoch&&room)frameLoop(time,frame);},
      onInterrupted:()=>{if(room)invalidate('A câmera foi interrompida. Recalibre a etiqueta para continuar.');},
      onEnd:()=>{cancelled=true;if(epoch===startEpoch)cleanup();},
      onError:async exception=>{if(cancelled||epoch!==startEpoch)return;cancelled=true;await session?.end();cleanup();notice(exception.name==='NotAllowedError'?'A câmera ou o movimento não foi autorizado. Permita o acesso e tente novamente.':exception.message);},
    });
    if(cancelled)await handle.end();
  }catch(e){cancelled=true;await handle?.end();if(epoch!==startEpoch)return;cleanup();if(e.name!=='AbortError')notice(e.name==='NotAllowedError'?'A câmera ou o movimento não foi autorizado. Permita o acesso e tente novamente.':e.message);}
}
function cleanup(){
  if(automatic&&mapping&&!boundReference&&draft.length)draftInvalid=true;
  ended=true;clearTimeout(pollTimer);hitSource?.cancel();hitSource=null;anchor?.delete();anchor=null;referenceCandidate=null;session=null;
  renderer?.setAnimationLoop(null);clearPanels();reticle?.geometry.dispose();reticle?.material.dispose();renderer?.dispose();renderer?.domElement.remove();document.getElementById('xr-canvas')?.remove();renderer=null;room=null;scene=null;space=null;points=[];selected=null;gate.invalidate();$('xr-overlay').hidden=true;$('start').disabled=false;
}
$('start').onclick=()=>nativeAvailable?startWebXR():startSlam();$('end').onclick=()=>session?.end();$('capture-reference').onclick=captureReference;$('restart-reference').onclick=resumeCalibration;$('recalibrate').onclick=resumeCalibration;
$('retry-tracking').onclick=()=>{resumeCalibration();session?.recenter?.();};
$('reset-draft').onclick=()=>{if(!mapping||!draftInvalid)return;if(!confirm('Recomeçar as posições desta sessão que ainda não foram salvas?'))return;draft=[];draftInvalid=false;waitingImage=false;boundReference=false;updateList();resumeCalibration();};
$('show-room-qr').onclick=()=>{$('room-qr-image').src='/api/ar/environments/'+environmentId+'/label.svg';$('room-qr-dialog').showModal();};
$('close-room-qr').onclick=()=>$('room-qr-dialog').close();
$('download-room-qr').onclick=async()=>{try{const img=$('room-qr-image');await img.decode();const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=2300;canvas.getContext('2d').drawImage(img,0,0,1600,2300);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png')),url=URL.createObjectURL(blob),a=document.createElement('a');a.download='IDvida-AR-'+environmentId+'.png';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}catch(e){error(e.message);}};
$('add-equipment').onclick=addEquipment;$('save-map').onclick=saveMap;$('device').onchange=updateList;
$('remove-equipment').onclick=()=>{draft=draft.filter(a=>a.deviceId!==$('device').value);updateList();redraw();};
$('detail-tab').onchange=()=>{$('certificate').hidden=$('detail-tab').value!=='certificate'||!selected;redraw();};
$('close-detail').onclick=()=>{selected=null;$('detail-controls').hidden=true;redraw();};
$('certificate').onclick=async()=>{const data=readings.get(selected);if(!data?.certificateUrl)return;const url=data.certificateUrl;await session?.end();location.href=url;};
window.addEventListener('pagehide',()=>{session?.end();cleanup();});
window.addEventListener('resize',()=>{if(renderer&&!renderer.xr.isPresenting)renderer.setSize(innerWidth,innerHeight);});
try{
  environment=await api('/api/ar/environments/'+environmentId);draft=structuredClone(environment.anchors);$('environment-name').textContent=environment.name;$('environment-location').textContent=environment.unit+' · '+environment.sector;
  if(mapping&&environment.reference.method!=='image-target-v2'&&!environment.mappedAt&&!draft.length)environment=await api('/api/ar/environments/'+environmentId+'/automatic-reference',{revision:environment.revision},'POST');
  automatic=environment.reference.method==='image-target-v2';boundReference=automatic&&!!environment.mappedAt;
  if(automatic){targetData=await api('/api/ar/environments/'+environmentId+'/target.json');$('intro-steps').innerHTML=mapping?'<li>Autorize a câmera e movimente o celular lentamente.</li><li>Aponte para cada equipamento, selecione o sensor e posicione seu card.</li><li>Ao concluir, o QR da sala será usado para salvar uma referência que possa ser recuperada depois.</li>':'<li>Autorize a câmera e movimente o celular lentamente.</li><li>Enquadre a imagem inteira do QR da sala para localizar o mapeamento automaticamente.</li><li>Aponte para os equipamentos. O QR pode sair do enquadramento enquanto o rastreamento permanecer confiável.</li>';$('intro-reference-note').textContent=mapping?'Você começa pela câmera, sem confirmar pontos A/B/C. A consulta em outra sessão exige reconhecer a mesma referência fixa ao concluir o cadastro.':'Use o QR original da sala, fixado no mesmo lugar e sem alterar o tamanho. A referência é reconhecida automaticamente.';}
  if(mapping){$('experience-title').textContent='Cadastrar posições';if($('mode-step'))$('mode-step').textContent='Selecione cada equipamento do painel e posicione seu card na frente da superfície física.';devices=await api('/api/ar/devices');refreshOptions();}
  if(!mapping&&!environment.mappedAt)throw Error('Este ambiente ainda não foi mapeado. Peça ao responsável para cadastrar as posições pela câmera.');
  try{nativeAvailable=!automatic&&isSecureContext&&!!navigator.xr&&await navigator.xr.isSessionSupported('immersive-ar');}catch{nativeAvailable=false;}
  const supported=nativeAvailable||mobileCameraAvailable();
  $('compatibility').textContent=nativeAvailable?'Pronto para iniciar pela câmera. Autorize o acesso quando solicitado.':supported?'Disponível para iniciar no iPhone e Android. Autorize a câmera e o movimento; o rastreamento será verificado no aparelho.':'Câmera para AR indisponível neste dispositivo. Abra o endereço HTTPS no celular, usando Safari no iPhone ou Chrome no Android.';
  $('start').disabled=!supported;
}catch(e){$('compatibility').textContent='Não foi possível iniciar este ambiente.';notice(e.message);}
