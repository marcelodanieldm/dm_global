// Puesta en marcha (Olivia): el cliente completa el formulario en /alta, el servidor arma su asistente
// en modo prueba y le avisa al equipo con un enlace para activarlo cuando se confirma el pago.
// Los emails salen desde hola@dmglobal.tech a través de n8n (flujo VOZ-02), firmados por Olivia.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { validarNegocio } from './config.js';
import { enviarEmail } from './avisos.js';
export { enviarEmail };

const DIAS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
const ZONAS = {
  AR: 'America/Argentina/Buenos_Aires', BR: 'America/Sao_Paulo', UY: 'America/Montevideo', CL: 'America/Santiago',
  CO: 'America/Bogota', MX: 'America/Mexico_City', PE: 'America/Lima', PY: 'America/Asuncion', BO: 'America/La_Paz',
  EC: 'America/Guayaquil', CR: 'America/Costa_Rica', PA: 'America/Panama', GT: 'America/Guatemala', US: 'America/New_York', ES: 'Europe/Madrid',
};
const MONEDAS = { AR: 'ARS', BR: 'BRL', UY: 'UYU', CL: 'CLP', CO: 'COP', MX: 'MXN', PE: 'PEN', PY: 'PYG', BO: 'BOB', ES: 'EUR' };
const EQUIPO = () => process.env.EMAIL_EQUIPO || 'hola@dmglobal.tech';

// ---------- almacenamiento de solicitudes ----------

function archivo() { return path.join(process.env.DATA_DIR || 'data', 'altas.json'); }
function leer() { try { return JSON.parse(fs.readFileSync(archivo(), 'utf8')); } catch { return {}; } }
function guardar(d) {
  fs.mkdirSync(path.dirname(archivo()), { recursive: true });
  fs.writeFileSync(archivo() + '.tmp', JSON.stringify(d, null, 1));
  fs.renameSync(archivo() + '.tmp', archivo());
}

export function slug(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'negocio';
}

function texto(v, max = 300) { return String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max); }
function numero(v, def = 0) { const n = Number(String(v ?? '').replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')); return Number.isFinite(n) ? n : def; }
function hora(v) { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim()); return m && +m[1] < 24 && +m[2] < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null; }

/** Convierte lo que llega del formulario en la configuración del asistente. Devuelve { negocio, faltan }. */
export function construirNegocio(d, { id, ahora = new Date() } = {}) {
  const pais = /^[A-Z]{2}$/.test(d.pais) ? d.pais : 'AR';
  const plan = d.plan === 'voz_total' ? 'voz_total' : 'voz_web';
  const idiomas = ['es', 'pt', 'en'].filter(l => (d.idiomas || []).includes(l));
  const horarios = {};
  for (const dia of DIAS) {
    const h = d.horarios?.[dia];
    if (!h || !h.abierto) continue;
    const rangos = [];
    for (const [a, b] of h.rangos || []) {
      const ha = hora(a), hb = hora(b);
      if (ha && hb && ha < hb) rangos.push([ha, hb]);
    }
    if (rangos.length) horarios[dia] = rangos.slice(0, 3);
  }
  const usados = new Set();
  const servicios = (d.servicios || []).slice(0, 40).map(s => {
    let sid = slug(s.nombre).slice(0, 24) || 'servicio';
    while (usados.has(sid)) sid += '-2';
    usados.add(sid);
    return {
      id: sid, nombre: texto(s.nombre, 80), descripcion: texto(s.descripcion, 300) || undefined,
      duracion_min: Math.min(480, Math.max(5, Math.round(numero(s.duracion, 30)))),
      precio: numero(s.precio, 0), moneda: MONEDAS[pais] || 'USD', pago_previo: Boolean(s.pago_previo),
    };
  }).filter(s => s.nombre);
  const profesionales = (d.profesionales || []).map(p => texto(p, 60)).filter(Boolean).slice(0, 20)
    .map(nombre => ({ id: slug(nombre).slice(0, 24), nombre }));

  const agenda = { tipo: 'memoria' };
  if (d.agenda?.tipo === 'calcom' && d.agenda.calcom_api_key) {
    agenda.tipo = 'memoria'; // se pasa a Cal.com cuando el equipo carga los event types de cada servicio
    agenda.pendiente = { tipo: 'calcom', api_key: texto(d.agenda.calcom_api_key, 200) };
  } else if (d.agenda?.tipo === 'google_calendar') {
    agenda.pendiente = { tipo: 'google_calendar', calendario: texto(d.agenda.calendario, 200) };
  } else if (d.agenda?.tipo === 'planilla') {
    agenda.pendiente = { tipo: 'planilla', nota: 'El equipo crea la planilla y la comparte con el cliente' };
  }

  const pagos = {};
  if (texto(d.pagos?.mercadopago, 200)) pagos.mercadopago = { access_token: texto(d.pagos.mercadopago, 200) };
  if (texto(d.pagos?.dlocal_key, 200) && texto(d.pagos?.dlocal_secret, 200)) {
    pagos.dlocal = { api_key: texto(d.pagos.dlocal_key, 200), secret_key: texto(d.pagos.dlocal_secret, 200) };
  }
  if (!Object.keys(pagos).length) servicios.forEach(s => { s.pago_previo = false; });

  let sitio = texto(d.negocio?.sitio, 200);
  if (sitio && !/^https?:\/\//.test(sitio)) sitio = 'https://' + sitio;
  let origen = null;
  try { if (sitio) origen = new URL(sitio).origin; } catch { origen = null; }
  const origenes = origen ? [origen, origen.replace('://', '://www.').replace('://www.www.', '://www.')] : [];

  const nombreAgente = texto(d.agente?.nombre, 30) || (idiomas[0] === 'pt' ? 'Sofia' : 'Sofía');
  const negocio = {
    id, estado: 'prueba', plan, creado: ahora.toISOString(),
    nombre: texto(d.negocio?.nombre, 80), rubro: texto(d.negocio?.rubro, 80) || undefined,
    pais, zona_horaria: ZONAS[pais] || 'America/Argentina/Buenos_Aires', moneda: MONEDAS[pais] || 'USD',
    idiomas: idiomas.length ? idiomas : ['es'], idioma: idiomas[0] || (pais === 'BR' ? 'pt' : 'es'),
    direccion: texto(d.negocio?.direccion, 160) || undefined, sitio_web: sitio || undefined,
    info: texto(d.negocio?.info, 2000) || undefined,
    medios_pago_texto: texto(d.negocio?.medios_pago, 200) || undefined,
    agente: {
      nombre: nombreAgente, voz: d.agente?.voz === 'Puck' ? 'Puck' : 'Kore',
      trato: ['tú', 'vos', 'usted'].includes(d.agente?.trato) ? d.agente.trato : 'tú',
      max_minutos: 12, max_simultaneas: 3,
    },
    horarios, feriados: [],
    profesionales: profesionales.length > 1 ? profesionales : undefined,
    servicios,
    reglas: {
      intervalo_min: 30, anticipacion_min_horas: 2, dias_maximos: 30,
      horas_minimas_para_cambios: Math.min(72, Math.max(0, Math.round(numero(d.reglas?.horas_cambios, 12)))),
      minutos_reserva_sin_pago: 60,
      politica_cancelacion: texto(d.reglas?.politica, 300) || undefined,
    },
    agenda, pagos,
    mensajes: { canal_link: 'ninguno' },
    derivacion: plan === 'voz_total' && texto(d.telefono?.derivacion, 30) ? { telefono: texto(d.telefono.derivacion, 30) } : undefined,
    web: { origenes_permitidos: origenes, max_por_ip: 6 },
    gemini: texto(d.gemini_key, 200) ? { api_key: texto(d.gemini_key, 200) } : undefined,
    contacto: { nombre: texto(d.contacto?.nombre, 80), email: texto(d.contacto?.email, 120), whatsapp: texto(d.contacto?.whatsapp, 30) },
    avisos: { email: texto(d.avisos?.email, 120) || texto(d.contacto?.email, 120) },
    telefono_pedido: plan === 'voz_total' ? { tiene_numero: texto(d.telefono?.numero, 40) || null } : undefined,
  };
  const faltan = validarNegocio(negocio, `${id}.json`);
  if (!negocio.contacto.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(negocio.contacto.email)) faltan.push('email de contacto');
  if (!Object.keys(horarios).length) faltan.push('horarios');
  return { negocio, faltan };
}

// ---------- emails (los envía n8n desde hola@) ----------

const TXT = {
  es: {
    rec_asunto: n => `Recibimos los datos de ${n} · Agente de voz DM Global`,
    rec: (c, n, demo) => `Hola ${c}:\n\nSoy Olivia, del equipo de operaciones de DM Global. Recibimos los datos de ${n} para tu agente de voz.\n\nYa puedes probarlo aquí: ${demo}\n(toca el botón, permite el micrófono y háblale como si fueras un cliente).\n\nLo activamos para tus clientes en cuanto confirmemos el pago. Si quieres cambiar algo (servicios, precios, horarios, el nombre del asistente), responde este email y lo ajusto.\n\nOlivia · operaciones\nDM Global`,
    act_asunto: n => `Tu agente de voz está activo · ${n}`,
    act: (c, n, demo, widget, tel) => `Hola ${c}:\n\n¡Listo! El agente de voz de ${n} ya está activo.\n\nPágina de prueba: ${demo}\n\nPara ponerlo en tu sitio web, pega este código antes de </body> (o pásaselo a quien maneja tu web):\n\n${widget}\n${tel}\nCada vez que el asistente tome, cambie o cancele un turno te llega un aviso a este email.\n\nCualquier duda, responde este email.\n\nOlivia · operaciones\nDM Global`,
    tel: '\nTeléfono: te escribimos para elegir el número y conectarlo.\n',
  },
  pt: {
    rec_asunto: n => `Recebemos os dados de ${n} · Agente de voz DM Global`,
    rec: (c, n, demo) => `Olá, ${c}!\n\nSou a Olivia, da equipe de operações da DM Global. Recebemos os dados de ${n} para o seu agente de voz.\n\nVocê já pode testá-lo aqui: ${demo}\n(toque no botão, permita o microfone e fale como se fosse um cliente).\n\nAtivamos para os seus clientes assim que confirmarmos o pagamento. Se quiser mudar algo (serviços, preços, horários, o nome do assistente), responda este e-mail e eu ajusto.\n\nOlivia · operações\nDM Global`,
    act_asunto: n => `Seu agente de voz está ativo · ${n}`,
    act: (c, n, demo, widget, tel) => `Olá, ${c}!\n\nPronto! O agente de voz de ${n} já está ativo.\n\nPágina de teste: ${demo}\n\nPara colocá-lo no seu site, cole este código antes de </body> (ou envie para quem cuida do seu site):\n\n${widget}\n${tel}\nSempre que o assistente agendar, remarcar ou cancelar um horário, você recebe um aviso neste e-mail.\n\nQualquer dúvida, responda este e-mail.\n\nOlivia · operações\nDM Global`,
    tel: '\nTelefone: vamos escrever para escolher o número e conectá-lo.\n',
  },
  en: {
    rec_asunto: n => `We received ${n}'s details · DM Global voice agent`,
    rec: (c, n, demo) => `Hi ${c},\n\nI'm Olivia from DM Global's operations team. We received ${n}'s details for your voice agent.\n\nYou can try it now: ${demo}\n(tap the button, allow the microphone and talk to it as if you were a customer).\n\nWe'll turn it on for your customers as soon as we confirm the payment. If you'd like to change anything (services, prices, hours, the assistant's name), just reply to this email.\n\nOlivia · operations\nDM Global`,
    act_asunto: n => `Your voice agent is live · ${n}`,
    act: (c, n, demo, widget, tel) => `Hi ${c},\n\nAll set! ${n}'s voice agent is now live.\n\nTest page: ${demo}\n\nTo add it to your website, paste this code before </body> (or send it to whoever manages your site):\n\n${widget}\n${tel}\nEvery time the assistant books, reschedules or cancels an appointment you'll get a notice at this email.\n\nAny questions, just reply to this email.\n\nOlivia · operations\nDM Global`,
    tel: '\nPhone: we will get in touch to choose the number and connect it.\n',
  },
};

// ---------- solicitudes ----------

export function crearSolicitud(datos, { baseUrl, ahora = new Date() }) {
  const todas = leer();
  let id = slug(datos.negocio?.nombre);
  const existentes = new Set(Object.values(todas).map(s => s.negocio_id));
  const dir = process.env.CLIENTES_DIR || 'clientes';
  while (existentes.has(id) || fs.existsSync(path.join(dir, `${id}.json`))) id = `${slug(datos.negocio?.nombre).slice(0, 26)}-${crypto.randomBytes(2).toString('hex')}`;
  const { negocio, faltan } = construirNegocio(datos, { id, ahora });
  if (faltan.length) return { error: 'incompleto', faltan };
  const clave = crypto.randomBytes(24).toString('base64url');
  todas[clave] = {
    negocio_id: id, estado: 'recibida', creado: ahora.toISOString(), idioma: datos.idioma_formulario || negocio.idioma,
    ayuda: texto(datos.ayuda, 1000) || null,
  };
  guardar(todas);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(negocio, null, 2));
  return { ok: true, id, negocio, clave, demo: `${baseUrl}/demo/${id}`, aprobar: `${baseUrl}/alta/aprobar/${clave}` };
}

export function solicitud(clave) { return leer()[clave] || null; }

export function marcarAprobada(clave, ahora = new Date()) {
  const todas = leer();
  if (!todas[clave]) return null;
  todas[clave].estado = 'aprobada';
  todas[clave].aprobada = ahora.toISOString();
  guardar(todas);
  return todas[clave];
}

export function resumenParaEquipo(n, r, sol) {
  const lineas = [
    `Nuevo alta del agente de voz (${n.plan === 'voz_total' ? 'Voz Total' : 'Voz Web'})`,
    '',
    `Negocio: ${n.nombre}${n.rubro ? ` (${n.rubro})` : ''} · ${n.pais}`,
    `Contacto: ${n.contacto.nombre} · ${n.contacto.email} · ${n.contacto.whatsapp || 'sin WhatsApp'}`,
    `Servicios: ${n.servicios.length} · Profesionales: ${(n.profesionales || []).length || 1} · Idiomas: ${n.idiomas.join(', ')}`,
    `Agenda: ${n.agenda.pendiente ? `${n.agenda.pendiente.tipo} (pendiente de conectar; mientras tanto usa la agenda interna)` : 'agenda interna con avisos por email'}`,
    `Cobros: ${Object.keys(n.pagos).join(', ') || 'sin cobro anticipado'}`,
    `Clave de Gemini propia: ${n.gemini ? 'sí' : 'no (usa la de DM Global)'}`,
    n.plan === 'voz_total' ? `Teléfono: ${n.telefono_pedido?.tiene_numero || 'no tiene número; hay que elegirlo'} · derivar a: ${n.derivacion?.telefono || '-'}` : null,
    sol?.ayuda ? `\nPidió ayuda con: ${sol.ayuda}` : null,
    '',
    `Probar: ${r.demo}`,
    `Cuando el pago esté confirmado, activar con un clic: ${r.aprobar}`,
    '',
    'Mientras no se active, el asistente solo funciona en la página de prueba (no en su web ni en el teléfono).',
  ];
  return lineas.filter(l => l !== null).join('\n');
}

export function emailsAlta(n, r, sol) {
  const L = TXT[sol?.idioma] || TXT[n.idioma] || TXT.es;
  return [
    { para: EQUIPO(), asunto: `Olivia: alta del agente de voz · ${n.nombre}`, texto: resumenParaEquipo(n, r, sol), responderA: n.contacto.email },
    { para: n.contacto.email, asunto: L.rec_asunto(n.nombre), texto: L.rec(n.contacto.nombre || '', n.nombre, r.demo) },
  ];
}

export function emailActivacion(n, baseUrl, idioma) {
  const L = TXT[idioma] || TXT[n.idioma] || TXT.es;
  const widget = `<script src="${baseUrl}/widget.js" data-negocio="${n.id}" async></script>`;
  return {
    para: n.contacto?.email, asunto: L.act_asunto(n.nombre),
    texto: L.act(n.contacto?.nombre || '', n.nombre, `${baseUrl}/demo/${n.id}`, widget, n.plan === 'voz_total' ? L.tel : ''),
  };
}

export function listarSolicitudes(baseUrl) {
  return Object.entries(leer()).map(([clave, s]) => ({
    negocio_id: s.negocio_id, estado: s.estado, creado: s.creado, ayuda: s.ayuda,
    demo: `${baseUrl}/demo/${s.negocio_id}`, aprobar: s.estado === 'aprobada' ? null : `${baseUrl}/alta/aprobar/${clave}`,
  })).sort((a, b) => (a.creado < b.creado ? 1 : -1));
}
