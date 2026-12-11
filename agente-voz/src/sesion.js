// Una conversación de voz (llamada o botón web) conectada a Gemini Live.
import WebSocket from 'ws';
import { instrucciones } from './prompt.js';
import { DECLARACIONES, Herramientas } from './herramientas.js';
import { crearAgenda } from './agenda/index.js';
import { almacenDe } from './almacen.js';
import { emitirEvento } from './avisos.js';

const agendas = new Map();
export function agendaDe(negocio) {
  if (!agendas.has(negocio.id)) agendas.set(negocio.id, crearAgenda(negocio, almacenDe(negocio.id)));
  return agendas.get(negocio.id);
}
export function olvidarAgenda(id) { agendas.delete(id); }

export const MODELO_POR_DEFECTO = 'gemini-3.8-live';

/**
 * Conexión directa a Gemini Live por WebSocket (protocolo BidiGenerateContent).
 * Se hace sin la librería de Google porque su versión 3.9 arma mal la dirección (doble barra → 404).
 */
export async function conectarGemini({ apiKey, model, config, callbacks }) {
  const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
  const { responseModalities, speechConfig, systemInstruction, ...resto } = config;
  const setup = {
    model: model.startsWith('models/') ? model : `models/${model}`,
    generationConfig: { responseModalities, ...(speechConfig ? { speechConfig } : {}) },
    ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
    ...resto,
  };
  const ws = new WebSocket(url);
  return new Promise((ok, mal) => {
    let listo = false;
    const sesion = {
      sendRealtimeInput: m => { if (ws.readyState === 1) ws.send(JSON.stringify({ realtimeInput: m })); },
      sendToolResponse: m => { if (ws.readyState === 1) ws.send(JSON.stringify({ toolResponse: m })); },
      close: () => { try { ws.close(1000); } catch { /* ya cerrada */ } },
    };
    ws.on('open', () => { ws.send(JSON.stringify({ setup })); callbacks.onopen?.(); });
    ws.on('message', data => {
      let m; try { m = JSON.parse(data.toString()); } catch { return; }
      if (m.setupComplete && !listo) { listo = true; ok(sesion); return; }
      callbacks.onmessage?.(m);
    });
    ws.on('error', e => { callbacks.onerror?.(e); if (!listo) mal(e); });
    ws.on('close', (code, razon) => {
      const e = { code, reason: razon?.toString() };
      if (!listo) mal(new Error(`Gemini cerró antes de empezar: ${code} ${e.reason}`));
      else callbacks.onclose?.(e);
    });
  });
}

/** Punto de reemplazo para pruebas de punta a punta. */
export const ganchos = { conectar: conectarGemini };

export class SesionVoz {
  /**
   * @param o.negocio  @param o.canal "telefono"|"web"  @param o.llamante  @param o.callSid  @param o.baseUrl
   * @param o.alAudio(b64Pcm24k)  @param o.alEvento(obj)  @param o.alTerminar(accion)
   */
  constructor(o) {
    this.o = o;
    this.negocio = o.negocio;
    this.conectar = o.conectarGemini || ganchos.conectar;
    this.transcripcion = [];
    this.herramientasUsadas = [];
    this.inicio = new Date();
    this.cerrada = false;
    this.accionFinal = null;
    this.handle = null;
    this.reconexiones = 0;
    this.almacen = almacenDe(this.negocio.id);
    this.herr = new Herramientas({
      negocio: this.negocio, agenda: agendaDe(this.negocio), almacen: this.almacen,
      canal: o.canal, llamante: o.llamante, baseUrl: o.baseUrl,
      alWeb: ev => o.alEvento?.(ev),
      alTerminar: accion => { this.accionFinal = accion; },
    });
  }

  config() {
    const n = this.negocio;
    const cfg = {
      responseModalities: ['AUDIO'],
      systemInstruction: instrucciones({ negocio: n, canal: this.o.canal, llamante: this.o.llamante }),
      tools: [{ functionDeclarations: DECLARACIONES }],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: n.agente?.voz || 'Kore' } } },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} },
      sessionResumption: this.handle ? { handle: this.handle } : {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          silenceDurationMs: n.agente?.silencio_ms ?? (this.o.canal === 'telefono' ? 700 : 600),
          prefixPaddingMs: 200,
        },
      },
    };
    return cfg;
  }

  async iniciar() {
    const apiKey = this.negocio.gemini?.api_key || process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('Falta la clave de Gemini (gemini.api_key o GEMINI_API_KEY)');
    const model = this.negocio.gemini?.modelo || process.env.GEMINI_MODELO || MODELO_POR_DEFECTO;
    const esReconexion = Boolean(this.handle);
    this.sesion = await this.conectar({
      apiKey, model, config: this.config(),
      callbacks: {
        onopen: () => {},
        onmessage: m => this.alMensaje(m).catch(e => console.error(`[${this.negocio.id}] mensaje: ${e.stack}`)),
        onerror: e => console.error(`[${this.negocio.id}] Gemini error: ${e?.message || e}`),
        onclose: e => this.alCerrarGemini(e),
      },
    });
    if (!esReconexion) this.sesion.sendRealtimeInput({ text: '[Comenzó la conversación. Saludá ahora.]' });
    const max = (this.negocio.agente?.max_minutos ?? 12) * 60000;
    this.limite = setTimeout(() => this.cerrar('tiempo_maximo'), max);
    this.limite.unref?.();
    return this;
  }

  recibirAudio(b64Pcm16k) {
    if (this.cerrada || !this.sesion || this.reconectando) return;
    this.sesion.sendRealtimeInput({ audio: { data: b64Pcm16k, mimeType: 'audio/pcm;rate=16000' } });
  }

  async alMensaje(m) {
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.handle = m.sessionResumptionUpdate.newHandle;
    const c = m.serverContent;
    if (c) {
      for (const p of c.modelTurn?.parts || []) {
        if (p.inlineData?.data) this.o.alAudio?.(p.inlineData.data);
      }
      if (c.interrupted) this.o.alEvento?.({ tipo: 'interrumpido' });
      if (c.inputTranscription?.text) this.anotar('cliente', c.inputTranscription.text);
      if (c.outputTranscription?.text) this.anotar('agente', c.outputTranscription.text);
      if (c.turnComplete) {
        this.o.alEvento?.({ tipo: 'turno_completo' });
        if (this.accionFinal) {
          const a = this.accionFinal;
          this.accionFinal = null;
          this.o.alTerminar?.(a);
        }
      }
    }
    if (m.toolCall?.functionCalls?.length) {
      const respuestas = [];
      for (const fc of m.toolCall.functionCalls) {
        const res = await this.herr.ejecutar(fc.name, fc.args);
        this.herramientasUsadas.push({ nombre: fc.name, args: fc.args, ok: !res?.error });
        respuestas.push({ id: fc.id, name: fc.name, response: res });
      }
      if (!this.cerrada) this.sesion.sendToolResponse({ functionResponses: respuestas });
    }
    if (m.goAway) console.log(`[${this.negocio.id}] Gemini avisó cierre en ${m.goAway.timeLeft}`);
  }

  anotar(quien, texto) {
    texto = String(texto).replace(/<no speech>|\{pause\}|<noise>/gi, '');
    if (!texto.trim()) return;
    const ultimo = this.transcripcion[this.transcripcion.length - 1];
    if (ultimo && ultimo.quien === quien) ultimo.texto += texto;
    else this.transcripcion.push({ quien, texto });
    this.o.alEvento?.({ tipo: 'transcripcion', quien, texto });
  }

  async alCerrarGemini(e) {
    if (this.cerrada) return;
    // Gemini corta las conexiones largas: si hay handle, se retoma la misma conversación.
    if (this.handle && this.reconexiones < 5) {
      this.reconexiones++;
      this.reconectando = true;
      try {
        await this.iniciarReconexion();
        return;
      } catch (err) {
        console.error(`[${this.negocio.id}] no se pudo retomar: ${err.message}`);
      } finally {
        this.reconectando = false;
      }
    }
    console.error(`[${this.negocio.id}] Gemini cerró la sesión: ${e?.reason || e?.code || ''}`);
    this.cerrar('gemini_cerro');
  }

  async iniciarReconexion() {
    clearTimeout(this.limite);
    const transcurrido = Date.now() - this.inicio.getTime();
    await this.iniciar();
    clearTimeout(this.limite);
    const max = (this.negocio.agente?.max_minutos ?? 12) * 60000;
    this.limite = setTimeout(() => this.cerrar('tiempo_maximo'), Math.max(30000, max - transcurrido));
    this.limite.unref?.();
  }

  cerrar(motivo = 'fin') {
    if (this.cerrada) return;
    this.cerrada = true;
    clearTimeout(this.limite);
    try { this.sesion?.close(); } catch { /* ya cerrada */ }
    const resumen = {
      negocio: this.negocio.id, canal: this.o.canal, llamante: this.o.llamante || null, callSid: this.o.callSid || null,
      inicio: this.inicio.toISOString(), fin: new Date().toISOString(),
      segundos: Math.round((Date.now() - this.inicio.getTime()) / 1000), motivo,
      herramientas: this.herramientasUsadas, transcripcion: this.transcripcion,
    };
    try { this.almacen.registrarLlamada(resumen); } catch (e) { console.error(e.message); }
    emitirEvento(this.negocio, 'llamada_finalizada', resumen);
    this.o.alEvento?.({ tipo: 'fin', motivo });
    this.o.alCerrada?.(motivo);
  }
}
