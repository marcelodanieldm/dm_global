// Pruebas sin conexión: agenda, herramientas, pagos (simulados), audio, sesión con Gemini simulado y planilla simulada.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'voz-'));
process.env.DATA_DIR = path.join(TMP, 'data');
process.env.CLIENTES_DIR = path.join(TMP, 'clientes');
process.env.NODE_ENV = 'test';
fs.mkdirSync(process.env.CLIENTES_DIR, { recursive: true });

const tiempo = await import('../src/tiempo.js');
const audio = await import('../src/audio.js');
const { Almacen } = await import('../src/almacen.js');
const { AgendaMemoria } = await import('../src/agenda/index.js');
const { Herramientas, normalizarTelefono, aplicarPago } = await import('../src/herramientas.js');
const { SesionVoz } = await import('../src/sesion.js');
const { AgendaPlanilla, leerFecha } = await import('../src/agenda/planilla.js');

const TZ = 'America/Argentina/Buenos_Aires';
const negocioBase = JSON.parse(fs.readFileSync(new URL('../clientes/demo.json', import.meta.url)));
negocioBase.pagos.mercadopago.access_token = 'TEST-token';
const LUNES_9 = tiempo.localADate('2026-12-14T09:00', TZ); // lunes 14/12/2026 9:00

// fetch simulado
const llamadasFetch = [];
let respuestasFetch = [];
const fetchOriginal = globalThis.fetch;
before(() => {
  globalThis.fetch = async (url, op = {}) => {
    llamadasFetch.push({ url: String(url), op });
    const r = respuestasFetch.find(x => x.coincide(String(url), op));
    if (!r) return new Response(JSON.stringify({ error: 'sin simulación', url: String(url) }), { status: 500 });
    const cuerpo = typeof r.cuerpo === 'function' ? r.cuerpo(String(url), op) : r.cuerpo;
    return new Response(JSON.stringify(cuerpo), { status: r.status || 200, headers: { 'content-type': 'application/json' } });
  };
});
after(() => { globalThis.fetch = fetchOriginal; fs.rmSync(TMP, { recursive: true, force: true }); });

function nuevoContexto(extra = {}) {
  const negocio = structuredClone(negocioBase);
  negocio.id = 'prueba-' + crypto.randomBytes(3).toString('hex');
  const almacen = new Almacen(path.join(TMP, negocio.id));
  const agenda = new AgendaMemoria(negocio, almacen);
  const web = [];
  let ahora = LUNES_9;
  const h = new Herramientas({
    negocio, agenda, almacen, canal: 'web', baseUrl: 'https://voz.test', alWeb: e => web.push(e),
    ahora: () => ahora, ...extra,
  });
  return { negocio, almacen, agenda, h, web, setAhora: d => { ahora = d; } };
}

// ---------------- tiempo y audio ----------------

test('fechas en la zona del negocio', () => {
  const d = tiempo.localADate('2026-12-15T10:30', TZ);
  assert.equal(d.toISOString(), '2026-12-15T13:30:00.000Z');
  assert.equal(tiempo.dateALocal(d, TZ), '2026-12-15T10:30');
  assert.match(tiempo.textoHablado(d, TZ, 'es'), /martes.*15 de diciembre a las 10:30/);
});

test('audio: mu-law ida y vuelta con error chico y remuestreo con largo correcto', () => {
  const pcm = new Int16Array(800);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(8000 * Math.sin(i / 10));
  const vuelta = audio.mulawAPcm(audio.pcmAMulaw(pcm));
  const errMax = Math.max(...pcm.map((v, i) => Math.abs(v - vuelta[i])));
  assert.ok(errMax < 400, `error ${errMax}`);
  assert.equal(audio.remuestrear(pcm, 8000, 16000).length, 1600);
  assert.equal(audio.remuestrear(new Int16Array(2400), 24000, 8000).length, 800);
  // ida completa teléfono → Gemini → teléfono
  const mulaw8k = audio.pcmAMulaw(pcm).toString('base64');
  const a16 = Buffer.from(audio.telefonoAGemini(mulaw8k), 'base64');
  assert.equal(a16.length, 1600 * 2);
  const back = Buffer.from(audio.geminiATelefono(Buffer.alloc(4800).toString('base64')), 'base64');
  assert.equal(back.length, 800);
});

test('teléfonos argentinos dictados de distintas formas', () => {
  assert.equal(normalizarTelefono('011 15 4038 2519', 'AR'), '+5491140382519');
  assert.equal(normalizarTelefono('11 4038-2519', 'AR'), '+5491140382519');
  assert.equal(normalizarTelefono('+55 11 91234 5678', 'BR'), '+5511912345678');
  assert.equal(normalizarTelefono('5491140382519', 'AR'), '+5491140382519');
});

// ---------------- disponibilidad ----------------

test('disponibilidad respeta horario, almuerzo, anticipación, sábado y feriado', async () => {
  const { h } = nuevoContexto();
  const r = await h.ejecutar('consultar_disponibilidad', { servicio_id: 'limpieza', fecha_desde: '2026-12-14', fecha_hasta: '2026-12-14' });
  assert.ok(r.horarios.length > 0);
  for (const x of r.horarios) {
    const hm = x.inicio.slice(11);
    assert.ok(hm >= '11:00', `anticipación de 2 h: ${hm}`);
    assert.ok(!(hm > '12:00' && hm < '14:00'), `no cruza el almuerzo: ${hm}`);
    assert.ok(hm <= '18:00', `termina antes de las 19: ${hm}`);
  }
  const sab = await h.ejecutar('consultar_disponibilidad', { servicio_id: 'limpieza', fecha_desde: '2026-12-19', fecha_hasta: '2026-12-19' });
  assert.ok(sab.horarios.every(x => x.inicio.startsWith('2026-12-19') ? x.inicio.slice(11) <= '12:00' : true));
  const fer = await h.ejecutar('consultar_disponibilidad', { servicio_id: 'limpieza', fecha_desde: '2026-12-25', fecha_hasta: '2026-12-25' });
  assert.ok(fer.horarios.every(x => !x.inicio.startsWith('2026-12-25')), 'el feriado no se ofrece (busca la semana siguiente)');
});

test('servicio inexistente da error claro', async () => {
  const { h } = nuevoContexto();
  const r = await h.ejecutar('consultar_disponibilidad', { servicio_id: 'corte' });
  assert.match(r.error, /inexistente/);
});

// ---------------- reservas ----------------

test('reserva, doble reserva con dos profesionales y horario lleno', async () => {
  const { h, almacen } = nuevoContexto();
  const datos = { servicio_id: 'limpieza', inicio: '2026-12-15T10:00', nombre: 'Ana Pérez', telefono: '11 4038 2519' };
  const r1 = await h.ejecutar('reservar_turno', datos);
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.match(r1.codigo, /^\d{5}$/);
  assert.equal(r1.estado, 'confirmado');
  const r2 = await h.ejecutar('reservar_turno', { ...datos, nombre: 'Beto Gómez', telefono: '1155556666' });
  assert.equal(r2.ok, true, 'la otra profesional está libre');
  assert.notEqual(almacen.turno(r1.codigo).profesional, almacen.turno(r2.codigo).profesional);
  const r3 = await h.ejecutar('reservar_turno', { ...datos, nombre: 'Caro Díaz', telefono: '1166667777' });
  assert.match(r3.error, /ya no está libre/);
  // un servicio que solo hace Carla tampoco entra si Carla está ocupada a esa hora
  const busy = await h.ejecutar('reservar_turno', { servicio_id: 'masaje', inicio: '2026-12-15T10:00', nombre: 'Dani', telefono: '1177778888' });
  assert.match(busy.error, /ya no está libre/);
});

test('reserva pide teléfono en la web y valida horario', async () => {
  const { h } = nuevoContexto();
  const sinTel = await h.ejecutar('reservar_turno', { servicio_id: 'limpieza', inicio: '2026-12-15T10:00', nombre: 'Ana' });
  assert.match(sinTel.error, /teléfono/);
  const malHorario = await h.ejecutar('reservar_turno', { servicio_id: 'limpieza', inicio: 'mañana a las 10', nombre: 'Ana', telefono: '1140382519' });
  assert.match(malHorario.error, /inválido/);
  const fuera = await h.ejecutar('reservar_turno', { servicio_id: 'limpieza', inicio: '2026-12-15T13:00', nombre: 'Ana', telefono: '1140382519' });
  assert.match(fuera.error, /no está libre/);
});

test('en llamadas usa el número del que llama', async () => {
  const { h, almacen } = nuevoContexto({ canal: 'telefono', llamante: '+5491140382519' });
  const r = await h.ejecutar('reservar_turno', { servicio_id: 'manicura', inicio: '2026-12-16T15:00', nombre: 'Lu' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(almacen.turno(r.codigo).cliente.telefono, '+5491140382519');
  const b = await h.ejecutar('buscar_mis_turnos', {});
  assert.equal(b.turnos.length, 1);
});

test('pago previo: link de Mercado Pago en pantalla y confirmación al acreditarse', async () => {
  const { h, almacen, web, negocio, agenda } = nuevoContexto();
  respuestasFetch = [{
    coincide: u => u.includes('/checkout/preferences'),
    cuerpo: (u, op) => {
      const b = JSON.parse(op.body);
      assert.equal(b.items[0].unit_price, 42000);
      assert.equal(b.items[0].currency_id, 'ARS');
      assert.match(b.external_reference, /:\d{5}$/);
      assert.equal(b.notification_url, `https://voz.test/pagos/mp/${negocio.id}`);
      assert.match(b.expiration_date_to, /-03:00$/);
      return { id: 'pref-1', init_point: 'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-1' };
    },
  }];
  const r = await h.ejecutar('reservar_turno', { servicio_id: 'peeling', inicio: '2026-12-15T15:00', nombre: 'Ana', telefono: '1140382519' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.estado, 'pendiente_pago');
  assert.equal(r.pago_previo, true);
  assert.equal(web.length, 1);
  assert.equal(web[0].tipo, 'link');
  assert.match(web[0].url, /^https:\/\/www\.mercadopago/);
  const t = almacen.turno(r.codigo);
  assert.equal(t.pago.link, web[0].url);
  // el pago parcial no confirma
  await aplicarPago({ negocio, almacen, agenda, codigo: t.codigo, estado: 'aprobado', ref: 'p0', monto: 100 });
  assert.equal(almacen.turno(t.codigo).estado, 'pendiente_pago');
  await aplicarPago({ negocio, almacen, agenda, codigo: t.codigo, estado: 'aprobado', ref: 'p1', monto: 42000 });
  assert.equal(almacen.turno(t.codigo).estado, 'confirmado');
  assert.equal(almacen.turno(t.codigo).pago.estado, 'aprobado');
  // pedir el link de nuevo no genera otro
  const otra = await h.ejecutar('generar_link_pago', { codigo: t.codigo });
  assert.equal(otra.ya_pagado, true);
});

test('sin medio de pago configurado no se rompe la llamada', async () => {
  const { h, negocio } = nuevoContexto();
  negocio.pagos = {};
  const r = await h.ejecutar('reservar_turno', { servicio_id: 'depilacion', inicio: '2026-12-15T16:00', nombre: 'Ana', telefono: '1140382519' });
  assert.equal(r.ok, true);
  assert.match(r.link_pago, /equipo/);
});

test('reprogramar y cancelar con las reglas de anticipación', async () => {
  const { h, almacen, setAhora } = nuevoContexto();
  const r = await h.ejecutar('reservar_turno', { servicio_id: 'limpieza', inicio: '2026-12-16T10:00', nombre: 'Ana', telefono: '1140382519' });
  const m = await h.ejecutar('reprogramar_turno', { codigo: r.codigo, nuevo_inicio: '2026-12-17T16:00' });
  assert.equal(m.ok, true, JSON.stringify(m));
  assert.equal(almacen.turno(r.codigo).inicio, tiempo.localADate('2026-12-17T16:00', TZ).toISOString());
  // el horario viejo queda libre de nuevo
  const libre = await h.ejecutar('reservar_turno', { servicio_id: 'masaje', inicio: '2026-12-16T10:00', nombre: 'Beto', telefono: '1155556666' });
  assert.equal(libre.ok, true);
  // a menos de 12 h no se puede
  setAhora(tiempo.localADate('2026-12-17T08:00', TZ));
  const tarde = await h.ejecutar('cancelar_turno', { codigo: r.codigo });
  assert.equal(tarde.fuera_de_plazo, true);
  setAhora(LUNES_9);
  const c = await h.ejecutar('cancelar_turno', { codigo: r.codigo, motivo: 'viaje' });
  assert.equal(c.ok, true);
  assert.equal(almacen.turno(r.codigo).estado, 'cancelado');
  const buscar = await h.ejecutar('buscar_mis_turnos', { codigo: r.codigo });
  assert.equal(buscar.turnos.length, 0);
});

test('buscar turnos por teléfono dictado distinto', async () => {
  const { h } = nuevoContexto();
  await h.ejecutar('reservar_turno', { servicio_id: 'limpieza', inicio: '2026-12-16T10:00', nombre: 'Ana', telefono: '+54 9 11 4038-2519' });
  const b = await h.ejecutar('buscar_mis_turnos', { telefono: '011 15 4038 2519' });
  assert.equal(b.turnos.length, 1);
  assert.equal(b.turnos[0].cliente, undefined, 'no expone datos personales');
});

// ---------------- sesión con Gemini simulado ----------------

test('sesión: audio, herramientas y fin de llamada', async () => {
  const negocio = structuredClone(negocioBase);
  negocio.id = 'sesion-' + crypto.randomBytes(3).toString('hex');
  negocio.gemini = { api_key: 'x' };
  let cb, enviado = [], config;
  const falso = {
    sendRealtimeInput: m => enviado.push(['rt', m]),
    sendToolResponse: m => enviado.push(['tool', m]),
    close: () => enviado.push(['close']),
  };
  const audios = [], eventos = [], finales = [];
  const s = new SesionVoz({
    negocio, canal: 'telefono', llamante: '+5491140382519', baseUrl: 'https://voz.test',
    conectarGemini: async o => { cb = o.callbacks; config = o.config; return falso; },
    alAudio: a => audios.push(a), alEvento: e => eventos.push(e), alTerminar: a => finales.push(a),
  });
  await s.iniciar();
  assert.match(config.systemInstruction, /Estética Luz/);
  assert.equal(config.tools[0].functionDeclarations.length, 10);
  assert.equal(enviado[0][0], 'rt');
  assert.ok(enviado[0][1].text, 'pide el saludo inicial');
  s.recibirAudio('AAAA');
  assert.equal(enviado[1][1].audio.mimeType, 'audio/pcm;rate=16000');

  await cb.onmessage({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'QUJD' } }] }, outputTranscription: { text: 'Hola' } } });
  assert.deepEqual(audios, ['QUJD']);
  await cb.onmessage({ toolCall: { functionCalls: [{ id: 'f1', name: 'listar_servicios', args: {} }] } });
  const resp = enviado.find(e => e[0] === 'tool')[1].functionResponses[0];
  assert.equal(resp.id, 'f1');
  assert.ok(resp.response.servicios.length >= 5);
  assert.equal(resp.response.servicios[0].precio.replace(/\s/g, ' '), '$ 28.000');
  await cb.onmessage({ serverContent: { interrupted: true } });
  assert.ok(eventos.some(e => e.tipo === 'interrumpido'));
  await cb.onmessage({ toolCall: { functionCalls: [{ id: 'f2', name: 'finalizar_llamada', args: {} }] } });
  assert.equal(finales.length, 0, 'espera a que termine de hablar');
  await cb.onmessage({ serverContent: { turnComplete: true } });
  assert.deepEqual(finales, ['colgar']);
  s.cerrar('fin');
  const reg = fs.readFileSync(path.join(process.env.DATA_DIR, negocio.id, 'llamadas.jsonl'), 'utf8');
  assert.match(reg, /listar_servicios/);
  assert.match(reg, /Hola/);
});

test('sesión: retoma la conversación si Gemini corta la conexión', async () => {
  const negocio = structuredClone(negocioBase);
  negocio.id = 'retoma-' + crypto.randomBytes(3).toString('hex');
  negocio.gemini = { api_key: 'x' };
  const conexiones = [];
  const s = new SesionVoz({
    negocio, canal: 'web', baseUrl: 'https://voz.test',
    conectarGemini: async o => { conexiones.push(o); return { sendRealtimeInput() {}, sendToolResponse() {}, close() {} }; },
  });
  await s.iniciar();
  await conexiones[0].callbacks.onmessage({ sessionResumptionUpdate: { resumable: true, newHandle: 'h-123' } });
  await conexiones[0].callbacks.onclose({ reason: 'goAway' });
  assert.equal(conexiones.length, 2);
  assert.equal(conexiones[1].config.sessionResumption.handle, 'h-123');
  assert.equal(s.cerrada, false);
  s.cerrar();
});

// ---------------- Twilio ----------------

test('firma de Twilio (ejemplo oficial)', async () => {
  const { firmaTwilio } = await import('../src/server.js');
  const f = firmaTwilio('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', {
    CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212',
  });
  assert.equal(f, '0/KCTR6DLpKmkAf8muzZqo1nDgQ='); // mismo valor que las pruebas de la librería oficial twilio-node
});

// ---------------- planilla de Google (simulada) ----------------

test('planilla: lee turnos cargados a mano y escribe los nuevos', async () => {
  assert.equal(leerFecha('15/12/2026'), '2026-12-15');
  assert.equal(leerFecha('2026-12-5'), '2026-12-05');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const negocio = structuredClone(negocioBase);
  negocio.id = 'planilla-' + crypto.randomBytes(3).toString('hex');
  negocio.agenda = { tipo: 'planilla', planilla_id: 'SHEET1', cuenta_servicio: { client_email: 'bot@x.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) } };
  const filas = [['Codigo', 'Estado'], ['', 'Confirmado', 'Limpieza', 'Carla', '15/12/2026', '10:00', '60', 'Cliente de mostrador']];
  const agregadas = [];
  respuestasFetch = [
    { coincide: u => u.startsWith('https://oauth2.googleapis.com/token'), cuerpo: { access_token: 'tok', expires_in: 3600 } },
    { coincide: (u, op) => u.includes('/values/') && u.includes('A1%3AQ1') && (!op.method || op.method === 'GET'), cuerpo: { values: [filas[0]] } },
    { coincide: (u, op) => u.includes(':append') && op.method === 'POST', cuerpo: (u, op) => { agregadas.push(JSON.parse(op.body).values[0]); return {}; } },
    { coincide: (u, op) => u.includes('/values/') && u.includes('A2%3AQ'), cuerpo: () => ({ values: [filas[1].slice(), ...agregadas] }) },
  ];
  const almacen = new Almacen(path.join(TMP, negocio.id));
  const agenda = new AgendaPlanilla(negocio, almacen);
  const h = new Herramientas({ negocio, agenda, almacen, canal: 'telefono', llamante: '+5491140382519', baseUrl: 'https://voz.test', ahora: () => LUNES_9 });
  // Carla ocupada a mano 10:00-11:00 → masaje (solo Carla) no puede a las 10:00 ni 10:30
  const disp = await h.ejecutar('consultar_disponibilidad', { servicio_id: 'masaje', fecha_desde: '2026-12-15', fecha_hasta: '2026-12-15' });
  const horas = disp.horarios.map(x => x.inicio.slice(11));
  assert.ok(!horas.includes('10:00') && !horas.includes('10:30'), horas.join(','));
  const r = await h.ejecutar('reservar_turno', { servicio_id: 'masaje', inicio: '2026-12-15T11:00', nombre: 'Ana Pérez' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(agregadas.length, 1);
  const fila = agregadas[0];
  assert.equal(fila[0], r.codigo);
  assert.equal(fila[1], 'Confirmado');
  assert.equal(fila[3], 'Carla');
  assert.equal(fila[4], '2026-12-15');
  assert.equal(fila[5], '11:00');
  assert.equal(fila[8], '+5491140382519');
  assert.equal(fila[14], 'Llamada');
});
