// Fechas y horas en la zona horaria de cada negocio, sin librerías externas.
// Formato "local" en todo el sistema: "AAAA-MM-DDTHH:MM" (hora del negocio, sin zona).

const LOCALES = { es: 'es-AR', pt: 'pt-BR', en: 'en-US' };

function partes(date, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  });
  const o = {};
  for (const p of f.formatToParts(date)) o[p.type] = p.value;
  return o;
}

/** Desfase de la zona en minutos para un instante (ej. Buenos Aires = -180). */
export function desfaseMin(date, tz) {
  const p = partes(date, tz);
  const comoUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((comoUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** "2026-12-15T10:30" en la zona tz → Date (instante UTC). */
export function localADate(local, tz) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(String(local).trim());
  if (!m) throw new Error(`Fecha inválida: ${local}`);
  const [, y, mo, d, h = '0', mi = '0'] = m;
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi);
  let off = desfaseMin(new Date(guess), tz);
  let ts = guess - off * 60000;
  const off2 = desfaseMin(new Date(ts), tz);
  if (off2 !== off) ts = guess - off2 * 60000;
  return new Date(ts);
}

/** Date → "2026-12-15T10:30" en la zona tz. */
export function dateALocal(date, tz) {
  const p = partes(date, tz);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Día de la semana 0=domingo … 6=sábado para una fecha "AAAA-MM-DD". */
export function diaSemana(fechaYmd) {
  const [y, m, d] = fechaYmd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function sumarDias(fechaYmd, n) {
  const [y, m, d] = fechaYmd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

export function hoyLocal(tz, ahora = new Date()) {
  return dateALocal(ahora, tz).slice(0, 10);
}

/** Texto para decir en voz alta: "martes 15 de diciembre, 10:30". */
export function textoHablado(date, tz, idioma = 'es') {
  const loc = LOCALES[idioma] || LOCALES.es;
  const dia = new Intl.DateTimeFormat(loc, { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' }).format(date);
  const hora = new Intl.DateTimeFormat(loc, { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: idioma === 'en' ? 'h12' : 'h23' }).format(date);
  const union = idioma === 'en' ? ' at ' : idioma === 'pt' ? ' às ' : ' a las ';
  return `${dia}${union}${hora}`;
}

export function hmAMin(hm) {
  const [h, m] = String(hm).split(':').map(Number);
  return h * 60 + (m || 0);
}

export function minAHm(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** Date → "2026-12-15T10:30:00.000-03:00" (formato que pide Mercado Pago). */
export function isoConZona(date, tz) {
  const off = desfaseMin(date, tz);
  const signo = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  const local = new Date(date.getTime() + off * 60000).toISOString().slice(0, 23);
  return `${local}${signo}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
