// Prueba de punta a punta del servidor con Gemini simulado: llamada por Twilio, botón web y aviso de pago.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const PUERTO = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PUERTO}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'voz-srv-'));
Object.assign(process.env, {
  NODE_ENV: 'test', PUBLIC_URL: BASE, ADMIN_TOKEN: 'clave-de-administracion-de-prueba-123', VOZ_AVISOS_URL: 'https://n8n.test/webhook/voz-avisos', GEMINI_API_KEY: 'falsa-general', DATA_DIR: path.join(TMP, 'data'), CLIENTES_DIR: path.join(TMP, 'clientes'), TWILIO_AUTH_TOKEN: '',
});
fs.mkdirSync(process.env.CLIENTES_DIR, { recursive: true });
const demo = JSON.parse(fs.readFileSync(new URL('../clientes/demo.json', import.meta.url)));
demo.gemini = { api_key: 'falsa' };
demo.pagos.mercadopago.access_token = 'TEST';
fs.writeFileSync(path.join(process.env.CLIENTES_DIR, 'demo.json'), JSON.stringify(demo));

const { ganchos } = await import('../src/sesion.js');
const { servidor, liberarVencidos } = await import('../src/server.js');
const { almacenDe } = await import('../src/almacen.js');

// Gemini simulado: saluda con audio; si recibe audio, pide listar servicios; luego se despide y cuelga.
const sesionesFalsas = [];
ganchos.conectar = async ({ callbacks }) => {
  const estado = { audios: 0, herramientas: [] };
  const s = {
    estado,
    sendRealtimeInput(m) {
      if (m.text) setTimeout(() => callbacks.onmessage({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(4800).toString('base64') } }] }, outputTranscription: { text: 'Hola, soy Sofía.' } } }), 5);
      if (m.audio) {
        estado.audios++;
        if (estado.audios === 3) setTimeout(() => callbacks.onmessage({ toolCall: { functionCalls: [{ id: 'a', name: 'listar_servicios', args: {} }] } }), 5);
      }
    },
    sendToolResponse(r) {
      estado.herramientas.push(r);
      setTimeout(async () => {
        await callbacks.onmessage({ toolCall: { functionCalls: [{ id: 'b', name: 'finalizar_llamada', args: {} }] } });
        await callbacks.onmessage({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(2400).toString('base64') } }] } } });
        await callbacks.onmessage({ serverContent: { turnComplete: true } });
      }, 5);
    },
    close() { estado.cerrada = true; },
  };
  sesionesFalsas.push(s);
  return s;
};

const fetchReal = globalThis.fetch;
const emails = [];
before(async () => {
  globalThis.fetch = async (url, op) => {
    const u = String(url);
    if (u.startsWith(BASE)) return fetchReal(url, op);
    if (u.includes('/webhook/voz-avisos')) {
      const { codigo } = JSON.parse(op.body);
      const e = await (await fetchReal(`${BASE}/correo/${codigo}`)).json();
      const otra = await fetchReal(`${BASE}/correo/${codigo}`);
      assert.equal(otra.status, 404, 'el código se usa una sola vez');
      emails.push(e);
      return new Response('{}', { status: 200 });
    }
    if (u.includes('/webhook/ventas-agente')) {
      const b = new URLSearchParams(op.body.toString());
      return new Response(JSON.stringify({ reply: `Angie recibió: ${b.get('mensaje')} (${b.get('idioma')})` }), { status: 200 });
    }
    if (u.includes('api.mercadopago.com/v1/payments/999')) {
      const codigo = Object.keys(almacenDe('demo').datos.turnos)[0];
      return new Response(JSON.stringify({ id: 999, status: 'approved', external_reference: `demo:${codigo}`, transaction_amount: 42000, currency_id: 'ARS' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  await new Promise(r => servidor.listen(PUERTO, r));
});
after(() => { globalThis.fetch = fetchReal; servidor.closeAllConnections(); servidor.close(); fs.rmSync(TMP, { recursive: true, force: true }); });

test('salud, widget y página de demostración', async () => {
  const s = await (await fetch(`${BASE}/salud`)).json();
  assert.deepEqual(s.negocios, ['demo']);
  const w = await fetch(`${BASE}/widget.js`);
  assert.equal(w.status, 200);
  assert.match(w.headers.get('content-type'), /javascript/);
  const d = await (await fetch(`${BASE}/demo/demo`)).text();
  assert.match(d, /Hablá con Sofía/);
  assert.match(d, /data-negocio="demo"/);
  assert.equal((await fetch(`${BASE}/demo/nadie`)).status, 404);
});

test('llamada telefónica completa por Twilio', async () => {
  const r = await fetch(`${BASE}/twilio/voz?negocio=demo`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ CallSid: 'CA1', From: '+5491140382519', To: '+541100000000' }),
  });
  const xml = await r.text();
  assert.match(xml, /<Connect><Stream url="ws:\/\/127\.0\.0\.1:\d+\/twilio\/stream">/);
  assert.match(xml, /<Redirect method="POST">/);
  const token = /name="token" value="([^"]+)"/.exec(xml)[1];

  const ws = new WebSocket(`ws://127.0.0.1:${PUERTO}/twilio/stream`);
  const recibidos = [];
  await new Promise(ok => ws.on('open', ok));
  ws.on('message', d => {
    const m = JSON.parse(d.toString());
    recibidos.push(m);
    if (m.event === 'mark') ws.send(JSON.stringify({ event: 'mark', streamSid: 'MZ1', mark: { name: m.mark.name } }));
  });
  const cerrado = new Promise(ok => ws.on('close', ok));
  ws.send(JSON.stringify({ event: 'connected' }));
  ws.send(JSON.stringify({ event: 'start', start: { streamSid: 'MZ1', callSid: 'CA1', customParameters: { token } } }));
  await new Promise(r => setTimeout(r, 60));
  const silencio = Buffer.alloc(160, 0xff).toString('base64'); // 20 ms de mu-law
  for (let i = 0; i < 3; i++) ws.send(JSON.stringify({ event: 'media', media: { track: 'inbound', payload: silencio } }));
  await cerrado;

  const media = recibidos.filter(m => m.event === 'media');
  assert.ok(media.length >= 2, 'el teléfono recibió el audio del agente');
  assert.equal(Buffer.from(media[0].media.payload, 'base64').length, 800, '100 ms a 24 kHz → 800 bytes mu-law a 8 kHz');
  assert.ok(recibidos.some(m => m.event === 'mark'), 'esperó a que termine la despedida');
  const falsa = sesionesFalsas.at(-1);
  assert.equal(falsa.estado.herramientas[0].functionResponses[0].name, 'listar_servicios');
  assert.equal(falsa.estado.cerrada, true);

  const despues = await (await fetch(`${BASE}/twilio/despues`, { method: 'POST', body: new URLSearchParams({ CallSid: 'CA1' }) })).text();
  assert.match(despues, /<Hangup\/>/);
  const llamadas = fs.readFileSync(path.join(process.env.DATA_DIR, 'demo', 'llamadas.jsonl'), 'utf8');
  assert.match(llamadas, /"canal":"telefono"/);
  assert.match(llamadas, /\+5491140382519/);
});

test('stream de Twilio sin token se rechaza', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${PUERTO}/twilio/stream`);
  await new Promise(ok => ws.on('open', ok));
  const antes = sesionesFalsas.length;
  ws.send(JSON.stringify({ event: 'start', start: { streamSid: 'MZ2', callSid: 'CA2', customParameters: { token: 'inventado' } } }));
  await new Promise(ok => ws.on('close', ok));
  assert.equal(sesionesFalsas.length, antes, 'no abrió sesión con Gemini');
});

test('botón web: conversación y bloqueo de sitios no autorizados', async () => {
  const malo = new WebSocket(`ws://127.0.0.1:${PUERTO}/web/demo`, { headers: { origin: 'https://otro-sitio.com' } });
  const msgMalo = await new Promise(ok => malo.on('message', d => ok(JSON.parse(d.toString()))));
  assert.equal(msgMalo.tipo, 'error');

  const ws = new WebSocket(`ws://127.0.0.1:${PUERTO}/web/demo`, { headers: { origin: 'https://dmglobal.tech' } });
  const textos = [];
  let binarios = 0;
  ws.on('message', (d, bin) => {
    if (bin) { binarios++; return; }
    const m = JSON.parse(d.toString());
    textos.push(m);
    if (m.tipo === 'colgar') { ws.send(JSON.stringify({ tipo: 'colgar' })); ws.close(); } // como hace el widget
  });
  await new Promise(ok => ws.on('open', ok));
  ws.send(JSON.stringify({ tipo: 'hola' }));
  await new Promise(r => setTimeout(r, 60));
  assert.ok(textos.some(t => t.tipo === 'listo'));
  for (let i = 0; i < 3; i++) ws.send(Buffer.alloc(1280), { binary: true });
  await new Promise(ok => ws.on('close', ok));
  assert.ok(binarios >= 1, 'recibió audio');
  assert.ok(textos.some(t => t.tipo === 'transcripcion' && /Sofía/.test(t.texto)));
  assert.ok(textos.some(t => t.tipo === 'colgar'));
});

test('aviso de pago de Mercado Pago confirma el turno; los no pagados se liberan', async () => {
  const almacen = almacenDe('demo');
  const ahora = new Date();
  const base = { servicioId: 'peeling', servicio: 'Peeling', duracion_min: 45, profesional: 'carla', cliente: { nombre: 'Ana', telefono: '+5491140382519' }, estado: 'pendiente_pago', origen: 'web', creado: ahora.toISOString(), historial: [] };
  almacen.poner({ ...base, codigo: '11111', inicio: new Date(ahora.getTime() + 864e5).toISOString(), fin: new Date(ahora.getTime() + 864e5 + 27e5).toISOString(), pago: { estado: 'pendiente', monto: 42000, moneda: 'ARS', vence: new Date(ahora.getTime() + 36e5).toISOString() } });
  const r = await fetch(`${BASE}/pagos/mp/demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'payment', data: { id: '999' } }) });
  assert.equal(r.status, 200);
  await new Promise(r2 => setTimeout(r2, 100));
  assert.equal(almacen.turno('11111').estado, 'confirmado');
  assert.equal(almacen.turno('11111').pago.estado, 'aprobado');

  almacen.poner({ ...base, codigo: '22222', inicio: new Date(ahora.getTime() + 2 * 864e5).toISOString(), fin: new Date(ahora.getTime() + 2 * 864e5 + 27e5).toISOString(), pago: { estado: 'pendiente', monto: 42000, moneda: 'ARS', vence: new Date(ahora.getTime() - 1000).toISOString() } });
  await liberarVencidos();
  assert.equal(almacen.turno('22222').estado, 'cancelado');
  assert.equal(almacen.turno('22222').pago.estado, 'vencido');
  assert.equal(almacen.turno('11111').estado, 'confirmado');
});

test('administración: alta, consulta enmascarada y pausa de un cliente', async () => {
  const aut = { authorization: 'Bearer clave-de-administracion-de-prueba-123', 'content-type': 'application/json' };
  assert.equal((await fetch(`${BASE}/admin/clientes`)).status, 401);
  const nuevo = { ...demo, nombre: 'Barbería Norte', pagos: { mercadopago: { access_token: 'APP_USR-secreto-largo' } } };
  delete nuevo.id;
  const malo = await fetch(`${BASE}/admin/clientes/barberia-norte`, { method: 'PUT', headers: aut, body: JSON.stringify({ nombre: 'x' }) });
  assert.equal(malo.status, 422);
  const r = await (await fetch(`${BASE}/admin/clientes/barberia-norte`, { method: 'PUT', headers: aut, body: JSON.stringify(nuevo) })).json();
  assert.equal(r.ok, true);
  assert.match(r.widget, /data-negocio="barberia-norte"/);
  const lista = await (await fetch(`${BASE}/admin/clientes`, { headers: aut })).json();
  assert.ok(lista.clientes.some(c => c.id === 'barberia-norte'));
  const uno = await (await fetch(`${BASE}/admin/clientes/barberia-norte`, { headers: aut })).json();
  assert.equal(uno.pagos.mercadopago.access_token, 'APP_…');
  await fetch(`${BASE}/admin/clientes/barberia-norte`, { method: 'DELETE', headers: aut });
  assert.equal((await fetch(`${BASE}/demo/barberia-norte`)).status, 404);
});

test('página de promoción y chat con Angie a través del servidor', async () => {
  const html = await (await fetch(`${BASE}/`)).text();
  assert.match(html, /Agente de voz con IA/);
  assert.match(html, /data-negocio="demo"/);
  for (const l of ['es', 'en', 'pt']) assert.match(html, new RegExp(`\\n${l}: \\{`));
  const r = await (await fetch(`${BASE}/angie`, { method: 'POST', body: new URLSearchParams({ sessionId: 'voz-prueba', mensaje: 'hola', idioma: 'pt' }) })).json();
  assert.equal(r.reply, 'Angie recibió: hola (pt)');
  const vacio = await fetch(`${BASE}/angie`, { method: 'POST', body: new URLSearchParams({ sessionId: 'x' }) });
  assert.equal(vacio.status, 400);
});

test('alta de Olivia: formulario, modo prueba, emails y activación con un clic', async () => {
  const form = await (await fetch(`${BASE}/alta`)).text();
  assert.match(form, /Configuremos tu agente de voz/);
  const horarios = { lun: { abierto: true, rangos: [['09:00', '13:00'], ['14:00', '19:00']] }, sab: { abierto: true, rangos: [['10:00', '14:00']] }, dom: { abierto: false, rangos: [['09:00', '12:00']] } };
  const datos = {
    idioma_formulario: 'pt', plan: 'voz_total', pais: 'BR',
    contacto: { nombre: 'João', email: 'joao@barbearia.com.br', whatsapp: '+55 48 99999 0000' },
    negocio: { nombre: 'Barbearia do João', rubro: 'barbearia', sitio: 'barbeariadojoao.com.br', info: 'Estacionamento na rua.' },
    agente: { nombre: 'Lia', voz: 'Kore', trato: 'tú' }, idiomas: ['pt', 'es'], horarios,
    servicios: [{ nombre: 'Corte', duracion: '40', precio: '60', pago_previo: true }, { nombre: 'Barba', duracion: '20', precio: '35,50' }],
    profesionales: ['João', 'Pedro'], reglas: { horas_cambios: '6' }, agenda: { tipo: 'interna' }, avisos: { email: '' },
    pagos: { mercadopago: '' }, telefono: { numero: '', derivacion: '+5548999990000' }, gemini_key: '', ayuda: 'Não sei o token do Mercado Pago',
  };
  const malo = await fetch(`${BASE}/alta`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...datos, servicios: [] }) });
  assert.equal(malo.status, 422);
  emails.length = 0;
  const r = await (await fetch(`${BASE}/alta`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(datos) })).json();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.id, 'barbearia-do-joao');
  const n = JSON.parse(fs.readFileSync(path.join(process.env.CLIENTES_DIR, 'barbearia-do-joao.json'), 'utf8'));
  assert.equal(n.estado, 'prueba');
  assert.equal(n.zona_horaria, 'America/Sao_Paulo');
  assert.equal(n.moneda, 'BRL');
  assert.equal(n.servicios[1].precio, 35.5);
  assert.equal(n.servicios[0].pago_previo, false, 'sin medio de pago no hay pago previo');
  assert.deepEqual(n.web.origenes_permitidos, ['https://barbeariadojoao.com.br', 'https://www.barbeariadojoao.com.br']);
  assert.equal(n.profesionales.length, 2);
  assert.equal(n.horarios.dom, undefined);
  // emails: equipo con enlace de aprobación + cliente en portugués
  assert.equal(emails.length, 2);
  const equipo = emails.find(e => e.para === 'hola@dmglobal.tech');
  assert.match(equipo.texto, /Não sei o token/);
  const enlace = /(http:\/\/\S+\/alta\/aprobar\/[\w-]+)/.exec(equipo.texto)[1];
  const cliente = emails.find(e => e.para === 'joao@barbearia.com.br');
  assert.match(cliente.asunto, /Recebemos/);
  assert.match(cliente.texto, /demo\/barbearia-do-joao/);
  // modo prueba: no funciona en su web ni por teléfono, sí en la demo
  const ws = new WebSocket(`ws://127.0.0.1:${PUERTO}/web/barbearia-do-joao`, { headers: { origin: 'https://barbeariadojoao.com.br' } });
  const m = await new Promise(ok => ws.on('message', d => ok(JSON.parse(d.toString()))));
  assert.equal(m.tipo, 'error');
  const tel = await (await fetch(`${BASE}/twilio/voz?negocio=barbearia-do-joao`, { method: 'POST', body: new URLSearchParams({ CallSid: 'CA9', From: '+5511', To: '+55' }) })).text();
  assert.match(tel, /todavía no está activo/);
  assert.equal((await fetch(`${BASE}/demo/barbearia-do-joao`)).status, 200);
  // activación
  const pag = await (await fetch(enlace)).text();
  assert.match(pag, /Activar ahora/);
  emails.length = 0;
  const act = await (await fetch(enlace, { method: 'POST' })).text();
  assert.match(act, /está activo/);
  const n2 = JSON.parse(fs.readFileSync(path.join(process.env.CLIENTES_DIR, 'barbearia-do-joao.json'), 'utf8'));
  assert.equal(n2.estado, 'activo');
  const emailAct = emails.find(e => e.para === 'joao@barbearia.com.br');
  assert.match(emailAct.asunto, /ativo/);
  assert.match(emailAct.texto, /data-negocio="barbearia-do-joao"/);
  assert.ok(emails.some(e => e.para === 'hola@dmglobal.tech' && /número de teléfono/.test(e.texto)));
  const ws2 = new WebSocket(`ws://127.0.0.1:${PUERTO}/web/barbearia-do-joao`, { headers: { origin: 'https://www.barbeariadojoao.com.br' } });
  const m2 = await new Promise(ok => { ws2.on('open', () => ws2.send(JSON.stringify({ tipo: 'hola' }))); ws2.on('message', d => ok(JSON.parse(d.toString()))); });
  assert.equal(m2.tipo, 'listo', 'activo: funciona en su web: ' + JSON.stringify(m2));
  ws2.close();
  assert.equal((await fetch('http://127.0.0.1:' + PUERTO + '/alta/aprobar/no-existe-esta-clave-123456')).status, 404);
});
