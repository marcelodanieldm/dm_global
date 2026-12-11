// Evaluador mínimo de fórmulas de Airtable (las que usan Angie y Olivia).
function evaluar(formula, rec) {
  const s = String(formula || '').trim();
  if (!s) return true;
  let i = 0;
  const err = (m) => { throw new Error('fórmula: ' + m + ' en posición ' + i); };
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const toDate = (v) => {
    if (v instanceof Date) return v;
    if (v === '' || v === null || v === undefined) return null;
    if (typeof v === 'number') return new Date(v);
    const t = String(v);
    const d = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(t + 'T00:00:00Z') : new Date(t);
    return isNaN(d) ? null : d;
  };
  const isNum = (v) => typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)));
  const verdad = (v) => !(v === '' || v === 0 || v === false || v === null || v === undefined || (Array.isArray(v) && !v.length));
  const hoy = () => { const n = new Date(); return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate())); };
  const unidades = { milliseconds: 1, seconds: 1e3, minutes: 6e4, hours: 36e5, days: 864e5, weeks: 6048e5 };
  const uni = (u) => { u = String(u || 'days').toLowerCase(); if (!u.endsWith('s')) u += 's'; return u; };
  const dateAdd = (d, n, u) => { d = toDate(d); if (!d) return ''; u = uni(u); const r = new Date(d);
    if (u === 'months') r.setUTCMonth(r.getUTCMonth() + Number(n)); else if (u === 'years') r.setUTCFullYear(r.getUTCFullYear() + Number(n));
    else r.setTime(r.getTime() + Number(n) * (unidades[u] || 864e5)); return r; };
  const cmp = (a, b, op) => {
    let x = a, y = b;
    if (a instanceof Date || b instanceof Date) { const da = toDate(a), db = toDate(b); if (!da || !db) { x = a instanceof Date ? 'd' : String(a ?? ''); y = b instanceof Date ? 'd' : String(b ?? ''); if (op === '=') return false; if (op === '!=') return true; return false; } x = da.getTime(); y = db.getTime(); }
    else if (typeof a === 'boolean' || typeof b === 'boolean') { x = verdad(a) ? 1 : 0; y = verdad(b) ? 1 : 0; }
    else if (isNum(a) && isNum(b)) { x = Number(a); y = Number(b); }
    else { x = String(a ?? ''); y = String(b ?? ''); }
    switch (op) { case '=': return x === y; case '!=': case '<>': return x !== y; case '<': return x < y; case '>': return x > y; case '<=': return x <= y; case '>=': return x >= y; }
  };
  const F = {
    AND: (...a) => a.every(verdad), OR: (...a) => a.some(verdad), NOT: (a) => !verdad(a),
    IF: (c, a, b) => verdad(c) ? a : (b === undefined ? '' : b), TRUE: () => true, FALSE: () => false, BLANK: () => '',
    LOWER: (a) => String(a ?? '').toLowerCase(), UPPER: (a) => String(a ?? '').toUpperCase(), TRIM: (a) => String(a ?? '').trim(),
    LEN: (a) => String(a ?? '').length, CONCATENATE: (...a) => a.map(x => String(x ?? '')).join(''),
    FIND: (n, h) => String(h ?? '').indexOf(String(n ?? '')) + 1, SEARCH: (n, h) => String(h ?? '').toLowerCase().indexOf(String(n ?? '').toLowerCase()) + 1,
    VALUE: (a) => Number(a) || 0, ISERROR: () => false, RECORD_ID: () => rec.id || '',
    TODAY: () => hoy(), NOW: () => new Date(), CREATED_TIME: () => toDate(rec.createdTime) || '', LAST_MODIFIED_TIME: () => toDate(rec.createdTime) || '',
    DATEADD: dateAdd, DATETIME_PARSE: (a) => toDate(a) || '',
    DATETIME_DIFF: (a, b, u) => { const da = toDate(a), db = toDate(b); if (!da || !db) return 0; u = uni(u); const ms = da - db;
      if (u === 'months') return (da.getUTCFullYear() - db.getUTCFullYear()) * 12 + da.getUTCMonth() - db.getUTCMonth();
      if (u === 'years') return da.getUTCFullYear() - db.getUTCFullYear(); return Math.trunc(ms / (unidades[u] || 864e5)); },
    IS_BEFORE: (a, b) => { const da = toDate(a), db = toDate(b); return !!(da && db && da < db); },
    IS_AFTER: (a, b) => { const da = toDate(a), db = toDate(b); return !!(da && db && da > db); },
    IS_SAME: (a, b, u) => { const da = toDate(a), db = toDate(b); if (!da || !db) return false; u = uni(u || 'milliseconds');
      if (u === 'days') return da.toISOString().slice(0, 10) === db.toISOString().slice(0, 10); return da.getTime() === db.getTime(); },
    DATETIME_FORMAT: (a) => { const d = toDate(a); return d ? d.toISOString().slice(0, 10) : ''; },
  };
  const primario = () => {
    ws(); const c = s[i];
    if (c === '(') { i++; const v = expr(); ws(); if (s[i] !== ')') err('falta )'); i++; return v; }
    if (c === '-') { i++; return -Number(primario()); }
    if (c === "'" || c === '"') { const q = c; i++; let out = '';
      while (i < s.length && s[i] !== q) { if (s[i] === '\\' && i + 1 < s.length) { out += s[i + 1]; i += 2; } else out += s[i++]; }
      if (s[i] !== q) err('texto sin cerrar'); i++; return out; }
    if (c === '{') { const j = s.indexOf('}', i); if (j < 0) err('campo sin cerrar'); const nom = s.slice(i + 1, j); i = j + 1;
      const v = (rec.fields || {})[nom]; return v === undefined || v === null ? '' : v; }
    const mNum = /^\d+(\.\d+)?/.exec(s.slice(i)); if (mNum) { i += mNum[0].length; return Number(mNum[0]); }
    const mId = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (mId) { const nom = mId[0].toUpperCase(); i += mId[0].length; ws();
      if (s[i] === '(') { i++; const args = []; ws();
        if (s[i] !== ')') { for (;;) { args.push(expr()); ws(); if (s[i] === ',') { i++; continue; } break; } }
        ws(); if (s[i] !== ')') err('falta ) en ' + nom); i++;
        if (!F[nom]) err('función no soportada ' + nom); return F[nom](...args); }
      if (nom === 'TRUE') return true; if (nom === 'FALSE') return false; err('identificador ' + nom); }
    err('inesperado ' + JSON.stringify(c));
  };
  const mul = () => { let v = primario(); for (;;) { ws(); const c = s[i]; if (c === '*' || c === '/') { i++; const b = primario(); v = c === '*' ? Number(v) * Number(b) : Number(v) / Number(b); } else return v; } };
  const add = () => { let v = mul(); for (;;) { ws(); const c = s[i]; if (c === '+' || (c === '-' )) { i++; const b = mul(); v = c === '+' ? Number(v) + Number(b) : Number(v) - Number(b); } else return v; } };
  const concat = () => { let v = add(); for (;;) { ws(); if (s[i] === '&') { i++; v = String(v ?? '') + String(add() ?? ''); } else return v; } };
  const expr = () => { let v = concat(); for (;;) { ws(); const m = /^(!=|<>|<=|>=|=|<|>)/.exec(s.slice(i)); if (!m) return v; i += m[0].length; v = cmp(v, concat(), m[0]); } };
  const v = expr(); ws(); if (i < s.length) err('sobra texto');
  return verdad(v);
}
module.exports = { evaluar };
