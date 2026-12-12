// Servidor del agente de voz: botón web, llamadas telefónicas (Twilio) y avisos de pago.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { negocio as buscarNegocio, negocioPorTelefono, negocios, cargarNegocios, validarNegocio } from './config.js';
import { SesionVoz, agendaDe } from './sesion.js';
import { telefonoAGemini, geminiATelefono } from './audio.js';
import { escaparXml, avisarNegocio, emitirEvento } from './avisos.js';
import { verificarPago } from './pagos/index.js';
import { aplicarPago } from './herramientas.js';
import { almacenDe } from './almacen.js';
import { crearSolicitud, solicitud, marcarAprobada, emailsAlta, emailActivacion, listarSolicitudes } from './alta.js';
import { enviarEmail, retirarEmail } from './avisos.js';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUERTO = Number(process.env.PORT || 8080);
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PUERTO}`).replace(/\/$/, '');
const WSS_URL = PUBLIC_URL.replace(/^http/, 'ws');

const activas = new Map(); // negocioId -> Set<SesionVoz>
const tokensTwilio = new Map(); // token -> {negocioId, desde, callSid, vence}
const transferencias = new Map(); // callSid -> numero
const intentosIp = new Map(); // ip -> [timestamps]

// ---------- utilidades HTTP ----------

function leerCuerpo(req, limite = 1e6) {
  return new Promise((ok, mal) => {
    let datos = '';
    req.on('data', c => { datos += c; if (datos.length > limite) { mal(new Error('cuerpo muy grande')); req.destroy(); } });
    req.on('end', () => ok(datos));
    req.on('error', mal);
  });
}

function parsear(texto, tipo = '') {
  if (!texto) return {};
  if (tipo.includes('json')) { try { return JSON.parse(texto); } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(texto));
}

function responder(res, codigo, cuerpo, tipo = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(codigo, { 'content-type': tipo, ...extra });
  res.end(typeof cuerpo === 'string' || Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo));
}

function ipDe(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

/** Firma de Twilio: HMAC-SHA1(url + parámetros ordenados) en base64. */
export function firmaTwilio(token, url, params) {
  const base = url + Object.keys(params).sort().map(k => k + params[k]).join('');
  return crypto.createHmac('sha1', token).update(Buffer.from(base, 'utf8')).digest('base64');
}

function firmaValida(req, n, params) {
  const token = n?.mensajes?.auth_token || process.env.TWILIO_AUTH_TOKEN;
  if (!token) return true; // sin token cargado no se puede validar (solo pruebas)
  const firma = req.headers['x-twilio-signature'] || '';
  const esperada = firmaTwilio(token, PUBLIC_URL + req.url, params);
  return firma.length === esperada.length && crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada));
}

function cupoDisponible(n) {
  const max = n.agente?.max_simultaneas ?? 3;
  return (activas.get(n.id)?.size || 0) < max;
}

function registrarActiva(n, s) {
  if (!activas.has(n.id)) activas.set(n.id, new Set());
  activas.get(n.id).add(s);
}

function soltarActiva(n, s) { activas.get(n.id)?.delete(s); }

function limiteIp(ip, max = 6, ventanaMs = 10 * 60000) {
  const ahora = Date.now();
  const lista = (intentosIp.get(ip) || []).filter(t => ahora - t < ventanaMs);
  if (lista.length >= max) return false;
  lista.push(ahora);
  intentosIp.set(ip, lista);
  return true;
}

// ---------- rutas HTTP ----------

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, PUBLIC_URL);
  try {
    if (req.method === 'OPTIONS') return responder(res, 204, '', 'text/plain', cors());

    if (url.pathname === '/salud') {
      return responder(res, 200, { ok: true, negocios: negocios().map(n => n.id), llamadas_activas: [...activas.values()].reduce((a, s) => a + s.size, 0) });
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = fs.readFileSync(path.join(RAIZ, 'public', 'promo.html'));
      return responder(res, 200, html, 'text/html; charset=utf-8', { 'cache-control': 'public, max-age=300' });
    }

    if (req.method === 'POST' && url.pathname === '/angie') return await puenteAngie(req, res);

    const correo = /^\/correo\/([\w-]{20,})$/.exec(url.pathname);
    if (correo && req.method === 'GET') {
      const e = retirarEmail(correo[1]);
      return e ? responder(res, 200, e) : responder(res, 404, { error: 'no existe o ya se envió' });
    }

    const n8nJson = /^\/n8n\/(VOZ-\d\d-[\w-]+\.json)$/.exec(url.pathname);
    if (n8nJson && fs.existsSync(path.join(RAIZ, 'n8n', n8nJson[1]))) {
      return responder(res, 200, fs.readFileSync(path.join(RAIZ, 'n8n', n8nJson[1])), 'application/json; charset=utf-8');
    }

    if (url.pathname === '/alta' && req.method === 'GET') {
      const html = fs.readFileSync(path.join(RAIZ, 'public', 'alta.html'));
      return responder(res, 200, html, 'text/html; charset=utf-8', { 'cache-control': 'no-store' });
    }
    if (url.pathname === '/alta' && req.method === 'POST') return await recibirAlta(req, res);
    const apr = /^\/alta\/aprobar\/([\w-]{20,})$/.exec(url.pathname);
    if (apr) return await aprobarAlta(req, res, apr[1]);

    if (url.pathname === '/widget.js') {
      const js = fs.readFileSync(path.join(RAIZ, 'public', 'widget.js'));
      return responder(res, 200, js, 'application/javascript; charset=utf-8', { ...cors(), 'cache-control': 'public, max-age=300' });
    }

    const demo = /^\/demo\/([a-z0-9-]+)$/.exec(url.pathname);
    if (demo) {
      const n = buscarNegocio(demo[1]);
      if (!n) return responder(res, 404, 'No existe', 'text/plain; charset=utf-8');
      const html = fs.readFileSync(path.join(RAIZ, 'public', 'demo.html'), 'utf8')
        .replaceAll('{{NEGOCIO_ID}}', n.id).replaceAll('{{NEGOCIO_NOMBRE}}', escaparXml(n.nombre))
        .replaceAll('{{AGENTE}}', escaparXml(n.agente?.nombre || 'Asistente')).replaceAll('{{SERVIDOR}}', PUBLIC_URL);
      return responder(res, 200, html, 'text/html; charset=utf-8');
    }

    const admin = /^\/admin\/clientes(?:\/([a-z0-9-]+))?$/.exec(url.pathname);
    if (admin) return await administrar(req, res, admin[1]);

    if (req.method === 'POST' && url.pathname === '/twilio/voz') return await twilioVoz(req, res, url);
    if (req.method === 'POST' && url.pathname === '/twilio/despues') return await twilioDespues(req, res);

    const pago = /^\/pagos\/(mp|dlocal)\/([a-z0-9-]+)$/.exec(url.pathname);
    if (pago && req.method === 'POST') return await notificacionPago(req, res, url, pago[1], pago[2]);

    return responder(res, 404, { error: 'no encontrado' });
  } catch (e) {
    console.error(`[http] ${req.method} ${url.pathname}: ${e.stack || e.message}`);
    if (!res.headersSent) responder(res, 500, { error: 'error interno' });
  }
});

// ---------- chat con Angie desde la página de promoción ----------
// El webhook de Angie solo acepta navegadores desde dmglobal.tech (CORS), así que la página
// le habla a este servidor y este se lo pasa a n8n.
const ANGIE_WEBHOOK = process.env.ANGIE_WEBHOOK || 'https://n8n.dmglobal.tech/webhook/ventas-agente';
const intentosAngie = new Map();

async function puenteAngie(req, res) {
  const ip = ipDe(req);
  const ahora = Date.now();
  const lista = (intentosAngie.get(ip) || []).filter(t => ahora - t < 10 * 60000);
  if (lista.length >= 25) return responder(res, 429, { reply: 'Demasiados mensajes seguidos. Escríbenos a hola@dmglobal.tech' });
  lista.push(ahora); intentosAngie.set(ip, lista);
  let p;
  try { p = parsear(await leerCuerpo(req, 8000), req.headers['content-type'] || ''); } catch { return responder(res, 400, { reply: '' }); }
  const mensaje = String(p.mensaje || '').slice(0, 1200).trim();
  const sessionId = String(p.sessionId || '').replace(/[^\w-]/g, '').slice(0, 60);
  const idioma = ['es', 'pt', 'en'].includes(p.idioma) ? p.idioma : 'es';
  if (!mensaje || !sessionId) return responder(res, 400, { reply: '' });
  try {
    const r = await fetch(ANGIE_WEBHOOK, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip, 'x-origen': 'voz.dmglobal.tech' },
      body: new URLSearchParams({ canal: 'web', sessionId, mensaje, idioma }),
      signal: AbortSignal.timeout(45000),
    });
    const j = await r.json().catch(() => ({}));
    return responder(res, 200, { reply: typeof j.reply === 'string' ? j.reply : '' });
  } catch (e) {
    console.error(`[angie] ${e.message}`);
    return responder(res, 502, { reply: '' });
  }
}

// ---------- puesta en marcha (formulario de Olivia) ----------

const intentosAlta = new Map();

async function recibirAlta(req, res) {
  const ip = ipDe(req);
  const ahora = Date.now();
  const lista = (intentosAlta.get(ip) || []).filter(t => ahora - t < 3600000);
  if (lista.length >= 5) return responder(res, 429, { error: 'demasiados_intentos' });
  let datos;
  try { datos = JSON.parse(await leerCuerpo(req, 120000)); } catch { return responder(res, 400, { error: 'datos_invalidos' }); }
  if (datos.web_empresa) return responder(res, 200, { ok: true }); // trampa para robots
  lista.push(ahora); intentosAlta.set(ip, lista);
  const r = crearSolicitud(datos, { baseUrl: PUBLIC_URL });
  if (r.error) return responder(res, 422, r);
  cargarNegocios();
  const sol = solicitud(r.clave);
  for (const e of emailsAlta(r.negocio, r, sol)) await enviarEmail(e);
  emitirEvento(r.negocio, 'alta_recibida', { negocio_id: r.id, plan: r.negocio.plan, contacto: r.negocio.contacto });
  return responder(res, 200, { ok: true, id: r.id, demo: r.demo });
}

function paginaSimple(titulo, cuerpo) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escaparXml(titulo)}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f3f5fa;color:#1b1f3b;display:grid;place-items:center;min-height:100vh}main{background:#fff;border:1px solid #dfe3ee;border-radius:24px;padding:32px;max-width:520px;margin:16px}h1{margin:0 0 12px;font-size:26px}p{line-height:1.55;color:#5c6280}button,a.b{display:inline-block;background:#2d4bf0;color:#fff;border:0;border-radius:14px;padding:14px 20px;font:inherit;font-weight:700;cursor:pointer;text-decoration:none;margin-top:12px}</style></head><body><main>${cuerpo}</main></body></html>`;
}

async function aprobarAlta(req, res, clave) {
  const sol = solicitud(clave);
  const dir = process.env.CLIENTES_DIR || 'clientes';
  const archivo = sol && path.join(dir, `${sol.negocio_id}.json`);
  if (!sol || !fs.existsSync(archivo)) return responder(res, 404, paginaSimple('No encontrado', '<h1>Enlace no válido</h1><p>Esta solicitud no existe o ya no está disponible.</p>'), 'text/html; charset=utf-8');
  const n = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  if (sol.estado === 'aprobada' || n.estado === 'activo') {
    return responder(res, 200, paginaSimple('Ya activo', `<h1>${escaparXml(n.nombre)} ya está activo</h1><p>El asistente ya atiende en su web${n.plan === 'voz_total' ? ' (el teléfono se conecta aparte)' : ''}.</p><a class="b" href="/demo/${n.id}">Probar</a>`), 'text/html; charset=utf-8');
  }
  if (req.method !== 'POST') {
    return responder(res, 200, paginaSimple('Activar asistente', `<h1>Activar el asistente de ${escaparXml(n.nombre)}</h1><p>Plan ${n.plan === 'voz_total' ? 'Voz Total' : 'Voz Web'} · ${escaparXml(n.contacto?.nombre || '')} (${escaparXml(n.contacto?.email || '')}).</p><p>Actívalo solo cuando el pago de la implementación esté confirmado. El cliente recibe un email con el código para su web.</p><form method="post"><button type="submit">Activar ahora</button></form><p><a href="/demo/${n.id}">Probar antes en la página de demostración</a></p>`), 'text/html; charset=utf-8');
  }
  n.estado = 'activo';
  n.activado = new Date().toISOString();
  fs.copyFileSync(archivo, `${archivo}.anterior`);
  fs.writeFileSync(archivo, JSON.stringify(n, null, 2));
  marcarAprobada(clave);
  cargarNegocios();
  await enviarEmail(emailActivacion(n, PUBLIC_URL, sol.idioma));
  await enviarEmail({ para: process.env.EMAIL_EQUIPO || 'hola@dmglobal.tech', asunto: `Olivia: activado el agente de voz · ${n.nombre}`, texto: `Se activó el asistente de ${n.nombre} y se le envió al cliente el código para su web.${n.plan === 'voz_total' ? '\n\nFalta: elegir y conectar el número de teléfono (Twilio) con el webhook ' + PUBLIC_URL + '/twilio/voz?negocio=' + n.id : ''}${n.agenda?.pendiente ? '\n\nFalta: conectar la agenda elegida (' + n.agenda.pendiente.tipo + '). Mientras tanto usa la agenda interna con avisos por email.' : ''}` });
  emitirEvento(n, 'alta_activada', { negocio_id: n.id });
  return responder(res, 200, paginaSimple('Activado', `<h1>¡Listo! ${escaparXml(n.nombre)} está activo</h1><p>Le enviamos al cliente el email con el código para su web.${n.plan === 'voz_total' ? ' Falta conectar el número de teléfono.' : ''}</p><a class="b" href="/demo/${n.id}">Probar</a>`), 'text/html; charset=utf-8');
}

// ---------- administración (la usa Olivia desde n8n para dar de alta, cambiar o pausar clientes) ----------

const CLAVES_SECRETAS = /token|secret|key|clave|password|private/i;
function enmascarar(v, k = '') {
  if (typeof v === 'string') return CLAVES_SECRETAS.test(k) && v && !v.startsWith('${') ? v.slice(0, 4) + '…' : v;
  if (Array.isArray(v)) return v.map(x => enmascarar(x, k));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, enmascarar(x, kk)]));
  return v;
}

async function administrar(req, res, id) {
  const token = process.env.ADMIN_TOKEN;
  const enviado = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token || token.length < 24 || enviado.length !== token.length || !crypto.timingSafeEqual(Buffer.from(enviado), Buffer.from(token))) {
    return responder(res, 401, { error: 'no autorizado' });
  }
  const dir = process.env.CLIENTES_DIR || 'clientes';
  if (req.method === 'GET' && id === 'altas') return responder(res, 200, { altas: listarSolicitudes(PUBLIC_URL) });
  if (req.method === 'GET' && !id) return responder(res, 200, { clientes: negocios().map(n => ({ id: n.id, nombre: n.nombre, agenda: n.agenda?.tipo, telefono: n.telefono?.numero || null })) });
  if (!id) return responder(res, 405, { error: 'método no permitido' });
  const archivo = path.join(dir, `${id}.json`);
  if (req.method === 'GET') {
    if (!fs.existsSync(archivo)) return responder(res, 404, { error: 'no existe' });
    return responder(res, 200, enmascarar(JSON.parse(fs.readFileSync(archivo, 'utf8'))));
  }
  if (req.method === 'PUT') {
    let n;
    try { n = JSON.parse(await leerCuerpo(req, 200000)); } catch { return responder(res, 400, { error: 'JSON inválido' }); }
    n.id = id;
    const errores = validarNegocio(n, `${id}.json`);
    if (errores.length) return responder(res, 422, { error: 'configuración incompleta', faltan: errores });
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(archivo)) fs.copyFileSync(archivo, `${archivo}.anterior`);
    fs.writeFileSync(`${archivo}.tmp`, JSON.stringify(n, null, 2));
    fs.renameSync(`${archivo}.tmp`, archivo);
    cargarNegocios();
    return responder(res, 200, { ok: true, id, demo: `${PUBLIC_URL}/demo/${id}`, widget: `<script src="${PUBLIC_URL}/widget.js" data-negocio="${id}" async></script>`, twilio_webhook: `${PUBLIC_URL}/twilio/voz?negocio=${id}` });
  }
  if (req.method === 'DELETE') {
    if (!fs.existsSync(archivo)) return responder(res, 404, { error: 'no existe' });
    const n = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    n.activo = false; // se pausa; los turnos y llamadas quedan guardados
    fs.writeFileSync(archivo, JSON.stringify(n, null, 2));
    cargarNegocios();
    return responder(res, 200, { ok: true, id, activo: false });
  }
  return responder(res, 405, { error: 'método no permitido' });
}

function cors() {
  return { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
}

function twiml(cuerpo) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${cuerpo}</Response>`;
}

async function twilioVoz(req, res, url) {
  const params = parsear(await leerCuerpo(req), req.headers['content-type']);
  const n = buscarNegocio(url.searchParams.get('negocio')) || negocioPorTelefono(params.To);
  if (!n) return responder(res, 200, twiml('<Say language="es-MX">Este número no está configurado.</Say><Hangup/>'), 'text/xml');
  if (!firmaValida(req, n, params)) return responder(res, 403, 'firma inválida', 'text/plain');
  if (n.estado === 'prueba') return responder(res, 200, twiml('<Say language="es-MX">Este asistente todavía no está activo.</Say><Hangup/>'), 'text/xml');
  if (!cupoDisponible(n)) {
    const msg = n.telefono?.mensaje_ocupado || 'En este momento todas nuestras líneas están ocupadas. Por favor, vuelva a llamar en unos minutos.';
    return responder(res, 200, twiml(`<Say language="es-MX">${escaparXml(msg)}</Say><Hangup/>`), 'text/xml');
  }
  const token = crypto.randomBytes(18).toString('base64url');
  tokensTwilio.set(token, { negocioId: n.id, desde: params.From, callSid: params.CallSid, vence: Date.now() + 120000 });
  const cuerpo = `<Connect><Stream url="${escaparXml(`${WSS_URL}/twilio/stream`)}">`
    + `<Parameter name="token" value="${token}"/></Stream></Connect>`
    + `<Redirect method="POST">${escaparXml(`${PUBLIC_URL}/twilio/despues?negocio=${n.id}`)}</Redirect>`;
  return responder(res, 200, twiml(cuerpo), 'text/xml');
}

async function twilioDespues(req, res) {
  const params = parsear(await leerCuerpo(req), req.headers['content-type']);
  const numero = transferencias.get(params.CallSid);
  transferencias.delete(params.CallSid);
  if (numero) return responder(res, 200, twiml(`<Dial timeout="25">${escaparXml(numero)}</Dial>`), 'text/xml');
  return responder(res, 200, twiml('<Hangup/>'), 'text/xml');
}

async function notificacionPago(req, res, url, tipo, negocioId) {
  const cuerpo = parsear(await leerCuerpo(req), req.headers['content-type'] || 'application/json');
  responder(res, 200, { ok: true }); // contestar rápido; se verifica después
  const n = buscarNegocio(negocioId);
  if (!n) return;
  let id;
  if (tipo === 'mp') {
    const tema = cuerpo.type || cuerpo.topic || url.searchParams.get('type') || url.searchParams.get('topic');
    if (tema && tema !== 'payment') return;
    id = cuerpo.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id');
  } else {
    id = cuerpo.payment_id || cuerpo.id || url.searchParams.get('payment_id');
  }
  if (!id) return;
  try {
    const v = await verificarPago({ negocio: n, proveedor: tipo === 'mp' ? 'mercadopago' : 'dlocal', id });
    if (!v.codigo) return;
    await aplicarPago({ negocio: n, almacen: almacenDe(n.id), agenda: agendaDe(n), codigo: v.codigo, estado: v.estado, ref: v.ref, monto: v.monto });
  } catch (e) {
    console.error(`[${negocioId}] notificación de pago ${tipo} ${id}: ${e.message}`);
  }
}

// ---------- WebSockets ----------

const wssWeb = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
const wssTwilio = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

servidor.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, PUBLIC_URL);
  const web = /^\/web\/([a-z0-9-]+)$/.exec(url.pathname);
  if (web) return wssWeb.handleUpgrade(req, socket, head, ws => conexionWeb(ws, req, web[1]));
  if (url.pathname === '/twilio/stream') return wssTwilio.handleUpgrade(req, socket, head, ws => conexionTwilio(ws));
  socket.destroy();
});

function origenPermitido(n, origen) {
  if (!origen) return false;
  if (origen === PUBLIC_URL) return true;
  const lista = n.web?.origenes_permitidos;
  if (!lista || !lista.length) return true;
  return lista.some(o => o === origen || (o.startsWith('*.') && origen.endsWith(o.slice(1))));
}

function conexionWeb(ws, req, negocioId) {
  const n = buscarNegocio(negocioId);
  const enviar = obj => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  if (!n || n.web?.activo === false) { enviar({ tipo: 'error', mensaje: 'Asistente no disponible' }); return ws.close(); }
  const origenOk = n.estado === 'prueba' ? req.headers.origin === PUBLIC_URL : origenPermitido(n, req.headers.origin);
  if (!origenOk) { enviar({ tipo: 'error', mensaje: 'Sitio no autorizado' }); return ws.close(); }
  if (!limiteIp(ipDe(req), n.web?.max_por_ip ?? 6)) { enviar({ tipo: 'error', mensaje: 'Demasiadas conversaciones seguidas. Prueba en unos minutos.' }); return ws.close(); }
  if (!cupoDisponible(n)) { enviar({ tipo: 'error', mensaje: 'El asistente está ocupado. Prueba en un minuto.' }); return ws.close(); }

  let sesion = null;
  const terminar = () => { if (sesion) { soltarActiva(n, sesion); sesion.cerrar('cliente_colgo'); } };
  ws.on('message', async (data, esBinario) => {
    if (esBinario) { sesion?.recibirAudio(Buffer.from(data).toString('base64')); return; }
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (m.tipo === 'hola' && !sesion) {
      sesion = new SesionVoz({
        negocio: n, canal: 'web', baseUrl: PUBLIC_URL,
        alAudio: b64 => { if (ws.readyState === 1) ws.send(Buffer.from(b64, 'base64'), { binary: true }); },
        alEvento: ev => enviar(ev),
        alTerminar: () => {
          enviar({ tipo: 'colgar' }); // el navegador termina de reproducir la despedida y corta
          setTimeout(() => sesion?.cerrar('fin'), 20000).unref(); // por si el navegador no corta
        },
        alCerrada: () => { soltarActiva(n, sesion); setTimeout(() => ws.close(), 1500).unref(); },
      });
      registrarActiva(n, sesion);
      try {
        await sesion.iniciar();
        enviar({ tipo: 'listo', agente: n.agente?.nombre || 'Asistente' });
      } catch (e) {
        console.error(`[${n.id}] no se pudo iniciar: ${e.message}`);
        enviar({ tipo: 'error', mensaje: 'No pude conectarme. Prueba de nuevo en un momento.' });
        soltarActiva(n, sesion); ws.close();
      }
    } else if (m.tipo === 'colgar') {
      terminar();
    }
  });
  ws.on('close', terminar);
}

function conexionTwilio(ws) {
  let sesion = null, n = null, streamSid = null, callSid = null;
  const enviar = obj => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); };
  let accionPendiente = null;

  ws.on('message', async data => {
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (m.event === 'start') {
      streamSid = m.start.streamSid;
      callSid = m.start.callSid;
      const tk = tokensTwilio.get(m.start.customParameters?.token);
      tokensTwilio.delete(m.start.customParameters?.token);
      if (!tk || tk.vence < Date.now()) { console.error('[twilio] stream sin token válido'); return ws.close(); }
      n = buscarNegocio(tk.negocioId);
      if (!n) return ws.close();
      sesion = new SesionVoz({
        negocio: n, canal: 'telefono', llamante: tk.desde, callSid, baseUrl: PUBLIC_URL,
        alAudio: b64 => enviar({ event: 'media', streamSid, media: { payload: geminiATelefono(b64) } }),
        alEvento: ev => { if (ev.tipo === 'interrumpido') enviar({ event: 'clear', streamSid }); },
        alTerminar: accion => {
          // esperar a que el teléfono termine de reproducir la despedida (Twilio devuelve la "mark")
          accionPendiente = accion;
          enviar({ event: 'mark', streamSid, mark: { name: 'fin' } });
          setTimeout(() => ejecutarFinal(), 15000).unref();
        },
        alCerrada: () => { soltarActiva(n, sesion); if (ws.readyState === 1) ws.close(); },
      });
      registrarActiva(n, sesion);
      try {
        await sesion.iniciar();
      } catch (e) {
        console.error(`[${n.id}] no se pudo iniciar la llamada: ${e.message}`);
        avisarNegocio(n, `⚠️ El asistente de voz no pudo atender una llamada de ${tk.desde}: ${e.message}`);
        soltarActiva(n, sesion); ws.close();
      }
    } else if (m.event === 'media' && sesion) {
      if (m.media.track && m.media.track !== 'inbound') return;
      sesion.recibirAudio(telefonoAGemini(m.media.payload));
    } else if (m.event === 'mark' && m.mark?.name === 'fin') {
      ejecutarFinal();
    } else if (m.event === 'stop') {
      sesion?.cerrar('cliente_colgo');
    }
  });

  function ejecutarFinal() {
    if (!accionPendiente) return;
    const a = accionPendiente;
    accionPendiente = null;
    if (a?.transferir && callSid) {
      transferencias.set(callSid, a.transferir);
      emitirEvento(n, 'llamada_transferida', { callSid, numero: a.transferir });
    }
    sesion?.cerrar(a?.transferir ? 'transferida' : 'fin');
    ws.close(); // Twilio sigue con el <Redirect> → /twilio/despues (corta o transfiere)
  }

  ws.on('close', () => { if (sesion) { soltarActiva(n, sesion); sesion.cerrar('cliente_colgo'); } });
}

// ---------- mantenimiento ----------

/** Libera los turnos reservados que no se pagaron a tiempo. */
export async function liberarVencidos(ahora = new Date()) {
  for (const n of negocios()) {
    const almacen = almacenDe(n.id);
    for (const t of almacen.turnos()) {
      if (t.estado !== 'pendiente_pago' || !t.pago?.vence || new Date(t.pago.vence) > ahora) continue;
      try {
        t.estado = 'cancelado';
        t.pago.estado = 'vencido';
        t.motivoCancelacion = 'No se pagó a tiempo';
        t.historial.push({ fecha: ahora.toISOString(), accion: 'liberado_sin_pago' });
        await agendaDe(n).cancelar(t);
        almacen.poner(t);
        emitirEvento(n, 'turno_liberado_sin_pago', { turno: t });
        avisarNegocio(n, `⌛ Se liberó el turno ${t.codigo} (${t.servicio}, ${t.cliente?.nombre}) porque no se pagó a tiempo.`);
      } catch (e) {
        console.error(`[${n.id}] liberar ${t.codigo}: ${e.message}`);
      }
    }
  }
  for (const [k, v] of tokensTwilio) if (v.vence < Date.now()) tokensTwilio.delete(k);
}

if (process.env.NODE_ENV !== 'test') {
  cargarNegocios();
  setInterval(() => liberarVencidos().catch(e => console.error(e)), 60000);
  servidor.listen(PUERTO, () => console.log(`Agente de voz escuchando en ${PUERTO} — ${PUBLIC_URL}`));
}

export { servidor };
