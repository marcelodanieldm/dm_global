import crypto from 'node:crypto';
// Mensajes fuera de la llamada: link de pago al cliente, avisos al negocio y eventos a n8n.
// Todo es opcional: si el negocio no configura Twilio ni n8n, el asistente sigue funcionando.

async function twilio(cfg, params) {
  const sid = cfg.account_sid || process.env.TWILIO_ACCOUNT_SID;
  const token = cfg.auth_token || process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) throw new Error('Twilio no está configurado');
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${j.message || 'error'}`);
  return j.sid;
}

/**
 * Envía el link de pago al teléfono del cliente.
 * canal "whatsapp" necesita una plantilla aprobada (variables 1=nombre, 2=servicio, 3=link) porque la llamada
 * no abre la ventana de 24 h de WhatsApp. canal "sms" manda texto simple.
 */
export async function enviarLinkAlCliente({ negocio, turno, link, texto }) {
  const cfg = negocio.mensajes || {};
  const canal = cfg.canal_link || 'ninguno';
  const tel = turno.cliente?.telefono;
  if (canal === 'ninguno' || !tel) return { enviado: false, motivo: canal === 'ninguno' ? 'sin_canal' : 'sin_telefono' };
  if (canal === 'whatsapp') {
    if (!cfg.whatsapp_desde || !cfg.plantilla_link_pago) return { enviado: false, motivo: 'falta_plantilla' };
    await twilio(cfg, {
      From: `whatsapp:${cfg.whatsapp_desde}`, To: `whatsapp:${tel}`, ContentSid: cfg.plantilla_link_pago,
      ContentVariables: JSON.stringify({ 1: turno.cliente.nombre || '', 2: turno.servicio, 3: link }),
    });
    return { enviado: true, canal };
  }
  await twilio(cfg, { From: cfg.sms_desde || negocio.telefono?.numero, To: tel, Body: texto });
  return { enviado: true, canal: 'sms' };
}

/**
 * Email desde hola@dmglobal.tech, enviado por n8n (flujo VOZ-02) con la casilla de DM Global.
 * Para que nadie pueda usar ese flujo para mandar spam, a n8n solo le llega un código de un solo uso:
 * n8n busca el email en GET /correo/:codigo de este servidor y recién ahí lo envía.
 */
const bandeja = new Map(); // codigo -> { email, vence }

export function retirarEmail(codigo) {
  const e = bandeja.get(codigo);
  bandeja.delete(codigo);
  if (!e || e.vence < Date.now()) return null;
  console.log(`[email] n8n retiró el email para ${e.email.para}: ${e.email.asunto}`);
  return e.email;
}

export async function enviarEmail({ para, asunto, texto: cuerpo, responderA }) {
  const url = process.env.VOZ_AVISOS_URL;
  if (!url || !para) return false;
  for (const [k, v] of bandeja) if (v.vence < Date.now()) bandeja.delete(k);
  const codigo = crypto.randomBytes(24).toString('base64url');
  bandeja.set(codigo, {
    vence: Date.now() + 15 * 60000,
    email: { para, asunto, texto: cuerpo, responder_a: responderA || process.env.EMAIL_EQUIPO || 'hola@dmglobal.tech' },
  });
  try {
    const r = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ codigo, servidor: process.env.PUBLIC_URL || '' }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) console.error(`[email] n8n respondió ${r.status} para ${para}`);
    return r.ok;
  } catch (e) {
    console.error(`[email] ${e.message}`);
    return false;
  }
}

/** Aviso al dueño o al equipo del negocio: email (si tiene) y WhatsApp por Twilio (si está configurado). */
export async function avisarNegocio(negocio, texto) {
  if (negocio.avisos?.email) {
    const asunto = `${negocio.agente?.nombre || 'Asistente'} · ${texto.replace(/^\W+/, '').slice(0, 70)}`;
    enviarEmail({ para: negocio.avisos.email, asunto, texto: `${texto}\n\n— ${negocio.agente?.nombre || 'Tu asistente'} (agente de voz DM Global)` });
  }
  const cfg = negocio.mensajes || {};
  if (!cfg.aviso_negocio_whatsapp || !cfg.whatsapp_desde) return false;
  try {
    await twilio(cfg, { From: `whatsapp:${cfg.whatsapp_desde}`, To: `whatsapp:${cfg.aviso_negocio_whatsapp}`, Body: texto });
    return true;
  } catch (e) {
    console.error(`[${negocio.id}] aviso al negocio falló: ${e.message}`);
    return false;
  }
}

/** Evento para n8n (CRM, Olivia, reportes). Nunca frena la llamada. */
export function emitirEvento(negocio, tipo, datos) {
  const url = negocio.n8n?.eventos_url;
  if (!url) return;
  const cuerpo = JSON.stringify({ tipo, negocio: negocio.id, fecha: new Date().toISOString(), ...datos });
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(negocio.n8n.secreto ? { 'x-dmglobal-secreto': negocio.n8n.secreto } : {}) },
    body: cuerpo,
    signal: AbortSignal.timeout(8000),
  }).catch(e => console.error(`[${negocio.id}] evento ${tipo} a n8n falló: ${e.message}`));
}

export function escaparXml(s) {
  return String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}
