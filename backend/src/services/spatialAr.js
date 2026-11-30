const { randomUUID } = require('node:crypto');
const initialized = new WeakSet();
const bad = message => { throw Object.assign(new Error(message), { statusCode: 400 }); };
function init(db) {
  if (initialized.has(db)) return;
  db.exec(`CREATE TABLE IF NOT EXISTS ar_environments (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, document_json TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ar_environment_access (
    environment_id TEXT PRIMARY KEY, owner_hash TEXT NOT NULL
  )`);
  initialized.add(db);
}
function text(value, label, required = true, max = 120) {
  const result = String(value ?? '').trim();
  if ((required && !result) || result.length > max) bad(`${label}: preencha até ${max} caracteres.`);
  return result;
}
function read(db, id) {
  init(db);
  const row = db.prepare('SELECT * FROM ar_environments WHERE id = ?').get(id);
  if (!row) throw Object.assign(new Error('Ambiente não encontrado.'), { statusCode: 404 });
  return { ...JSON.parse(row.document_json), revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at };
}
function list(db) {
  init(db);
  return db.prepare('SELECT id FROM ar_environments ORDER BY created_at DESC').all().map(row => read(db, row.id));
}
function metadata(body) {
  return { name: text(body.name, 'Nome'), unit: text(body.unit, 'Unidade'), sector: text(body.sector, 'Setor'), description: text(body.description, 'Descrição', false, 1000) };
}
function imageReference(){return{id:randomUUID(),method:'image-target-v2',width:.16,height:.16*640/480,labelWidth:.16,labelHeight:.23};}
function create(db, body) {
  init(db);
  const now = new Date().toISOString(), id = randomUUID();
  const document = { id, ...metadata(body), reference:imageReference(), anchors: [], mappedAt: null };
  db.prepare('INSERT INTO ar_environments (id, revision, document_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, 1, JSON.stringify(document), now, now);
  return read(db, id);
}
function save(db, current, body, document) {
  if (!Number.isInteger(body.revision) || body.revision !== current.revision) throw Object.assign(new Error('O ambiente foi alterado em outra sessão. Reabra antes de salvar.'), { statusCode: 409 });
  const result = db.prepare('UPDATE ar_environments SET revision = ?, document_json = ?, updated_at = ? WHERE id = ? AND revision = ?').run(current.revision + 1, JSON.stringify(document), new Date().toISOString(), current.id, current.revision);
  if (result.changes !== 1) throw Object.assign(new Error('Conflito de edição. Reabra o ambiente.'), { statusCode: 409 });
  return read(db, current.id);
}
function vector(value, label, max = 50) {
  if (!Array.isArray(value) || value.length !== 3 || value.some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > max)) bad(`${label}: coordenadas inválidas.`);
  return value;
}
function quaternion(value) {
  if (!Array.isArray(value) || value.length !== 4 || value.some(n => typeof n !== 'number' || !Number.isFinite(n))) bad('Orientação inválida.');
  const length = Math.hypot(...value);
  if (Math.abs(length - 1) > .01) bad('Orientação deve ser normalizada.');
  return value.map(n => n / length);
}
function map(db, id, body, getCard) {
  const current = read(db, id);
  if (body.referenceId !== current.reference.id || body.calibration?.method !== current.reference.method) bad('Recalibre usando a etiqueta original deste ambiente.');
  // Save measured geometry, not the temporary XR world origin. Every new session registers the physical label again.
  const c = body.calibration;
  if(current.reference.method==='image-target-v2'){
    if(c.targetName!=='idvida-'+current.reference.id||!Number.isInteger(c.samples)||c.samples<5||!Number.isFinite(c.dispersion)||c.dispersion<0||c.dispersion>.02||!Number.isFinite(c.unitsPerMeter)||c.unitsPerMeter<=0||c.unitsPerMeter>10000||!Number.isFinite(Date.parse(c.seenAt))||Math.abs(Date.now()-Date.parse(c.seenAt))>120000)bad('Enquadre o QR da sala e aguarde seu reconhecimento antes de salvar.');
  }else if (![c.ab, c.ac, c.orthogonality, c.heightError].every(Number.isFinite) || Math.abs(c.ab - .3) > .025 || Math.abs(c.ac - .2) > .025 || Math.abs(c.orthogonality) > .15 || Math.abs(c.heightError) > .02) bad('Referência física fora da tolerância. Refaça a calibração.');
  if (!Array.isArray(body.anchors) || body.anchors.length < 1 || body.anchors.length > 100) bad('Cadastre de 1 a 100 equipamentos.');
  const devices = new Set(), ids = new Set();
  const anchors = body.anchors.map(a => {
    const deviceId = text(a.deviceId, 'Equipamento'), card = getCard(deviceId);
    if (!card) bad('Equipamento inexistente no painel.');
    if (devices.has(deviceId)) bad('Um equipamento não pode ocupar duas posições no mesmo ambiente.');
    devices.add(deviceId);
    const anchorId = a.id || randomUUID();
    if (typeof anchorId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(anchorId) || ids.has(anchorId)) bad('Identificador de âncora inválido.');
    ids.add(anchorId);
    return { id: anchorId, deviceId, sensorId: card.sensor?.mac || card.qrCode, environmentId: id, position: vector(a.position, 'Posição'), orientation: quaternion(a.orientation), displayOffset: vector(a.displayOffset, 'Posição de exibição', 3), referenceId: current.reference.id, createdAt: current.anchors.find(old => old.id === anchorId)?.createdAt || new Date().toISOString() };
  });
  const calibration=current.reference.method==='image-target-v2'?{method:c.method,targetName:c.targetName,samples:c.samples,dispersion:c.dispersion,seenAt:c.seenAt}:{method:c.method,ab:c.ab,ac:c.ac,orthogonality:c.orthogonality,heightError:c.heightError};
  return save(db, current, body, { ...current, anchors, calibration, mappedAt: new Date().toISOString() });
}
function upgrade(db,id,body){const current=read(db,id);if(current.reference.method==='image-target-v2')return current;if(current.anchors.length||current.mappedAt)throw Object.assign(new Error('O mapeamento anterior foi preservado. Use um novo ambiente para o cadastro automático.'),{statusCode:409});return save(db,current,body,{...current,reference:imageReference()});}
module.exports = { init, read, list, create, metadata, save, map, upgrade };
