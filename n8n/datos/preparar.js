// Arma el pedido a partir del webhook (imita la API REST de Airtable).
const TABLAS = ['Leads', 'Suscripciones', 'Pagos', 'Catalogo', 'Cambios', 'Reclamos'];
const metodo = ($prevNode && $prevNode.name ? $prevNode.name : 'GET').split(' ')[0].toUpperCase();
const q = Object.assign({}, $json.query || {});
let t = String(q.t || '');
delete q.t;
// t puede traer "Tabla", "Tabla/recXXX" o "Tabla?param=..." (URLs armadas en código)
const iq = t.indexOf('?');
if (iq >= 0) {
  for (const par of t.slice(iq + 1).split('&')) {
    const k = decodeURIComponent((par.split('=')[0] || '').replace(/\+/g, ' '));
    const v = decodeURIComponent((par.split('=').slice(1).join('=') || '').replace(/\+/g, ' '));
    if (k) q[k] = v;
  }
  t = t.slice(0, iq);
}
const partes = decodeURIComponent(t).split('/').filter(Boolean);
const tabla = partes[0] || '';
const rec = partes[1] || '';
// sort: viene como sort[0][field] o ya armado como arreglo
let sort = [];
if (Array.isArray(q.sort)) sort = q.sort;
else if (q.sort && typeof q.sort === 'object') sort = Object.values(q.sort);
for (let n = 0; n < 5; n++) if (q[`sort[${n}][field]`]) sort.push({ field: q[`sort[${n}][field]`], direction: q[`sort[${n}][direction]`] || 'asc' });
let campos = q['fields[]'] || q.fields || [];
if (!Array.isArray(campos)) campos = [campos];
const ok = TABLAS.includes(tabla) && ['GET', 'POST', 'PATCH'].includes(metodo);
return [{ json: {
  ok, metodo, tabla, rec, sort, campos,
  formula: q.filterByFormula || '',
  maxRecords: Number(q.maxRecords) || 0,
  pageSize: Math.min(Number(q.pageSize) || 100, 100),
  offset: Number(q.offset) || 0,
  body: $json.body || {},
  rango: `'${tabla}'!A1:BZ`,
  error: ok ? null : { error: { type: 'NOT_FOUND', message: 'tabla o método no soportado: ' + tabla + ' ' + metodo } },
} }];
