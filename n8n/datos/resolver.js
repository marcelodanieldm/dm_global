// Lee la hoja, resuelve la consulta o arma las escrituras y la respuesta con el formato de Airtable.
const P = $('Preparar').first().json;
const valores = ($json.values || []);
//__FORMULA__
let header = (valores[0] || []).map(h => String(h).trim());
if (!header.length) header = ['id', 'creado'];
if (!header.includes('id')) header.unshift('id');
if (!header.includes('creado')) header.splice(1, 0, 'creado');
const largoOriginal = (valores[0] || []).length;
const decodificar = (v) => { if (typeof v === 'string' && /^[\[{]/.test(v.trim())) { try { return JSON.parse(v); } catch (e) {} } return v; };
const codificar = (v) => v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : v);
const registros = [];
valores.slice(1).forEach((fila, k) => {
  const fields = {}; let id = '', creado = '';
  header.forEach((h, j) => { const v = fila[j]; if (v === undefined || v === null || v === '') return;
    if (h === 'id') id = String(v); else if (h === 'creado') creado = String(v); else fields[h] = decodificar(v); });
  if (!id && !Object.keys(fields).length) return;
  registros.push({ id: id || ('fila' + (k + 2)), createdTime: creado, fields, _fila: k + 2, _sinId: !id });
});
const publico = (r, campos) => { const f = {}; for (const [k, v] of Object.entries(r.fields)) if (!campos || !campos.length || campos.includes(k)) f[k] = v; return { id: r.id, createdTime: r.createdTime || '', fields: f }; };
const nuevoId = () => 'rec' + Array.from({ length: 14 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 62)]).join('');
const colLetra = (n) => { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const asegurarCampos = (fields) => { for (const k of Object.keys(fields || {})) if (k !== 'id' && k !== 'creado' && !header.includes(k)) header.push(k); };
const fila = (r) => header.map(h => h === 'id' ? r.id : h === 'creado' ? (r.createdTime || '') : codificar(r.fields[h]));
const T = P.tabla, rango = (f) => `'${T}'!A${f}:${colLetra(header.length)}${f}`;
const updates = [], appends = [];
let respuesta, status = 200;
const fallar = (m, s = 422) => { respuesta = { error: { type: 'INVALID_REQUEST', message: m } }; status = s; };
try {
  if (P.metodo === 'GET') {
    let lista = registros.filter(r => evaluar(P.formula, r));
    for (const s of [...P.sort].reverse()) {
      const dir = String(s.direction || 'asc').toLowerCase() === 'desc' ? -1 : 1;
      lista.sort((a, b) => { const x = a.fields[s.field], y = b.fields[s.field];
        if (x === y) return 0; if (x === undefined || x === '') return 1; if (y === undefined || y === '') return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir; });
    }
    if (P.rec) lista = registros.filter(r => r.id === P.rec);
    if (P.maxRecords) lista = lista.slice(0, P.maxRecords);
    const pagina = lista.slice(P.offset, P.offset + P.pageSize);
    respuesta = P.rec ? (pagina[0] ? publico(pagina[0]) : null) : { records: pagina.map(r => publico(r, P.campos)) };
    if (P.rec && !respuesta) fallar('registro no encontrado', 404);
    if (!P.rec && P.offset + P.pageSize < lista.length) respuesta.offset = String(P.offset + P.pageSize);
  } else {
    const B = P.body || {};
    const lote = Array.isArray(B.records) ? B.records : (B.fields ? [{ id: P.rec || undefined, fields: B.fields }] : []);
    if (!lote.length) throw new Error('sin registros en el pedido');
    if (lote.length > 10) throw new Error('máximo 10 registros por pedido');
    const ahora = new Date().toISOString();
    const salida = [], creados = [], actualizados = [];
    const crear = (fields) => { asegurarCampos(fields); const r = { id: nuevoId(), createdTime: ahora, fields: { ...fields } }; registros.push(r); appends.push(r); creados.push(r.id); salida.push(r); };
    const actualizar = (r, fields) => { asegurarCampos(fields); for (const [k, v] of Object.entries(fields || {})) { if (v === null || v === undefined || v === '') delete r.fields[k]; else r.fields[k] = v; }
      if (r._sinId) { r.id = nuevoId(); r._sinId = false; } if (!updates.includes(r)) updates.push(r); actualizados.push(r.id); salida.push(r); };
    if (P.metodo === 'POST') for (const x of lote) crear(x.fields || {});
    else {
      const merge = (B.performUpsert && B.performUpsert.fieldsToMergeOn) || null;
      for (const x of lote) {
        const id = x.id || (lote.length === 1 ? P.rec : '');
        if (id) { const r = registros.find(z => z.id === id); if (!r) throw new Error('registro no encontrado: ' + id); actualizar(r, x.fields); continue; }
        if (merge) { const f = x.fields || {};
          const r = registros.find(z => merge.every(c => String(z.fields[c] ?? '') === String(f[c] ?? '')));
          if (r) actualizar(r, f); else crear(f); continue; }
        throw new Error('falta el id del registro a actualizar');
      }
    }
    const pub = salida.map(r => publico(r));
    respuesta = Array.isArray(B.records) ? { records: pub } : pub[0];
    if (Array.isArray(B.records) && B.performUpsert) { respuesta.createdRecords = creados; respuesta.updatedRecords = actualizados; }
  }
} catch (e) { fallar(String(e.message || e)); }
const data = [];
if (status === 200 && header.length !== largoOriginal) data.push({ range: `'${T}'!A1:${colLetra(header.length)}1`, values: [header] });
if (status === 200) for (const r of updates) data.push({ range: rango(r._fila), values: [fila(r)] });
return [{ json: {
  respuesta, status,
  hayUpdates: status === 200 && data.length > 0,
  batch: { valueInputOption: 'RAW', data },
  hayAppends: status === 200 && appends.length > 0,
  append: { values: appends.map(fila) },
  rangoAppend: `'${T}'!A1`,
} }];
