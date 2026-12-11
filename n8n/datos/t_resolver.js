const fs = require('fs');
const formula = fs.readFileSync('formula.js', 'utf8').replace('module.exports = { evaluar };', '');
const prep = fs.readFileSync('preparar.js', 'utf8');
const res = fs.readFileSync('resolver.js', 'utf8').replace('//__FORMULA__', formula);
const AF = Object.getPrototypeOf(async function () {}).constructor;
const run = (src, json, nodes, prevName) => new AF('$json', '$', '$prevNode', src)(json, (n) => ({ first: () => ({ json: nodes[n] }) }), { name: prevName });
let f = 0; const ok = (c, m) => { console.log((c ? 'ok - ' : 'FALLA - ') + m); if (!c) f++; };
// hoja simulada (aplica batch y append como Google)
let hoja = { Leads: [['id', 'creado', 'ContactoId', 'Nombre', 'Score', 'OptInWhatsApp']], Pagos: [['id', 'creado', 'Referencia', 'Estado', 'Vence']] };
const col = (L) => L.split('').reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0);
async function pedido(metodo, query, body) {
  const P = (await run(prep, { query, body }, {}, metodo + ' datos'))[0].json;
  if (!P.ok) return { status: 404, respuesta: P.error };
  const T = P.tabla; const vals = (hoja[T] || []).map(r => r.slice());
  const R = (await run(res, { values: vals }, { Preparar: P }))[0].json;
  for (const d of R.batch.data) { const m = /!A(\d+):/.exec(d.range); const fi = Number(m[1]) - 1; hoja[T][fi] = d.values[0]; }
  for (const v of R.append.values) hoja[T].push(v);
  return R;
}
(async () => {
  let r = await pedido('POST', { t: 'Leads' }, { records: [{ fields: { ContactoId: 'web:a', Nombre: 'Ana', Score: 50 } }], typecast: true });
  ok(r.status === 200 && r.respuesta.records[0].id.startsWith('rec') && r.respuesta.records[0].fields.Nombre === 'Ana', 'crear lead');
  const idAna = r.respuesta.records[0].id;
  r = await pedido('PATCH', { t: 'Leads' }, { performUpsert: { fieldsToMergeOn: ['ContactoId'] }, typecast: true, records: [{ fields: { ContactoId: 'web:a', Score: 80, Pais: 'AR' } }] });
  ok(r.respuesta.updatedRecords[0] === idAna && hoja.Leads[0].includes('Pais'), 'upsert actualiza y agrega columna nueva');
  r = await pedido('PATCH', { t: 'Leads' }, { performUpsert: { fieldsToMergeOn: ['ContactoId'] }, records: [{ fields: { ContactoId: 'web:b', Nombre: 'Beto', OptInWhatsApp: true } }] });
  ok(r.respuesta.createdRecords.length === 1 && hoja.Leads.length === 3, 'upsert crea si no existe');
  r = await pedido('GET', { t: 'Leads', filterByFormula: "{ContactoId}='web:a'", maxRecords: '1' });
  ok(r.respuesta.records.length === 1 && r.respuesta.records[0].fields.Score === 80 && r.respuesta.records[0].fields.Pais === 'AR', 'buscar por fórmula');
  r = await pedido('GET', { t: "Leads?maxRecords=1&sort%5B0%5D%5Bfield%5D=Score&sort%5B0%5D%5Bdirection%5D=desc&filterByFormula=" + encodeURIComponent("{ContactoId}!=''") });
  ok(r.respuesta.records.length === 1 && r.respuesta.records[0].fields.Nombre === 'Ana', 'URL armada en código (OPS-11) con orden');
  r = await pedido('GET', { t: 'Leads', 'sort[0][field]': 'Score', 'sort[0][direction]': 'asc' });
  ok(r.respuesta.records[0].fields.Nombre === 'Ana María' || r.respuesta.records[0].fields.Nombre === 'Ana', 'orden asc: el que no tiene Score va al final') ;
  r = await pedido('PATCH', { t: 'Leads/' + idAna }, { fields: { Nombre: 'Ana María' }, typecast: true });
  ok(r.respuesta.id === idAna && r.respuesta.fields.Nombre === 'Ana María' && r.respuesta.fields.Score === 80, 'PATCH por id conserva el resto');
  r = await pedido('GET', { t: 'Leads', filterByFormula: '{OptInWhatsApp}' });
  ok(r.respuesta.records.length === 1, 'checkbox');
  for (let k = 0; k < 120; k++) hoja.Pagos.push(['recP' + k, '2026-12-10T00:00:00Z', 'DMG-' + k, 'Pendiente', '2026-12-20']);
  r = await pedido('GET', { t: 'Pagos', pageSize: '100' });
  ok(r.respuesta.records.length === 100 && r.respuesta.offset === '100', 'paginación 1');
  r = await pedido('GET', { t: 'Pagos', pageSize: '100', offset: '100' });
  ok(r.respuesta.records.length === 20 && !r.respuesta.offset, 'paginación 2');
  r = await pedido('GET', { t: 'Hackeo' });
  ok(r.status === 404, 'tabla no permitida');
  r = await pedido('PATCH', { t: 'Pagos/recNOEXISTE' }, { fields: { Estado: 'Aprobado' } });
  ok(r.status === 422, 'actualizar inexistente da error');
  r = await pedido('POST', { t: 'Pagos' }, { fields: { Referencia: 'DMG-X', Monto: 745.5, Detalle: { a: 1 } } });
  ok(r.respuesta.id && hoja.Pagos[0].includes('Monto'), 'crear simple con campo nuevo');
  r = await pedido('GET', { t: 'Pagos', filterByFormula: "{Referencia}='DMG-X'" });
  ok(r.respuesta.records[0].fields.Monto === 745.5 && r.respuesta.records[0].fields.Detalle.a === 1, 'número y objeto vuelven bien');
  r = await pedido('GET', { t: 'Leads', filterByFormula: 'FOO()' });
  ok(r.status === 422 && /no soportada/.test(r.respuesta.error.message), 'fórmula inválida → error');
  console.log(f ? f + ' fallas' : 'Todo ok');
})();
