// Agenda en Cal.com (plan gratuito). Cada servicio es un "event type" de Cal.com
// y Cal.com calcula la disponibilidad con sus propios horarios.
import { AgendaBase } from './base.js';
import { localADate, dateALocal, sumarDias } from '../tiempo.js';

const API = 'https://api.cal.com/v2';
const VERSION_SLOTS = '2024-09-04';
const VERSION_BOOKINGS = '2026-02-25';

export class AgendaCalcom extends AgendaBase {
  constructor(negocio, almacen) {
    super(negocio, almacen);
    this.cfg = negocio.agenda;
    this.clave = this.cfg.api_key || process.env.CALCOM_API_KEY;
  }

  async api(ruta, { metodo = 'GET', cuerpo, version = VERSION_BOOKINGS } = {}) {
    const r = await fetch(`${this.cfg.api_url || API}${ruta}`, {
      method: metodo,
      headers: { authorization: `Bearer ${this.clave}`, 'cal-api-version': version, 'content-type': 'application/json' },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.status === 'error') throw new Error(`Cal.com ${r.status}: ${j.error?.message || j.message || 'error'}`);
    return j.data;
  }

  eventType(servicio) {
    const id = servicio.cal_event_type_id;
    if (!id) throw new Error(`El servicio ${servicio.id} no tiene cal_event_type_id`);
    return Number(id);
  }

  async disponibilidad({ servicio, desde, hasta, excluirCodigo, ahora = new Date() }) {
    const tz = this.negocio.zona_horaria;
    const q = new URLSearchParams({
      eventTypeId: String(this.eventType(servicio)),
      start: localADate(`${desde}T00:00`, tz).toISOString(),
      end: localADate(`${sumarDias(hasta, 1)}T00:00`, tz).toISOString(),
      timeZone: tz,
    });
    if (excluirCodigo) {
      const t = this.almacen.turno(excluirCodigo);
      if (t?.externoId) q.set('bookingUidToReschedule', t.externoId);
    }
    const data = await this.api(`/slots?${q}`, { version: VERSION_SLOTS });
    const limite = new Date(ahora.getTime() + (this.negocio.reglas?.anticipacion_min_horas ?? 2) * 3600000);
    const dur = servicio.duracion_min || 30;
    const out = [];
    for (const lista of Object.values(data || {})) {
      for (const s of lista) {
        const inicio = new Date(typeof s === 'string' ? s : s.start);
        if (inicio < limite) continue;
        out.push({ inicio, fin: new Date(inicio.getTime() + dur * 60000), inicioLocal: dateALocal(inicio, tz), profesional: undefined, profesionalNombre: undefined });
      }
    }
    // Los turnos que el asistente acaba de tomar y Cal.com todavía no refleja
    const propios = this.almacen.turnosActivos().filter(t => t.codigo !== excluirCodigo);
    return out
      .filter(h => !propios.some(t => h.inicio < new Date(t.fin) && new Date(t.inicio) < h.fin))
      .sort((a, b) => a.inicio - b.inicio);
  }

  emailDe(t) {
    if (t.cliente?.email) return t.cliente.email;
    const tel = String(t.cliente?.telefono || t.codigo).replace(/\D/g, '');
    return `${tel}@${this.cfg.dominio_email_sin_correo || 'sin-correo.dmglobal.tech'}`;
  }

  async crear(t) {
    const idioma = ['es', 'pt', 'en'].includes(t.idioma) ? t.idioma : 'es';
    const cuerpo = {
      start: new Date(t.inicio).toISOString(),
      eventTypeId: this.eventType({ id: t.servicioId, cal_event_type_id: t.cal_event_type_id || this.cfg.event_type_id }),
      attendee: { name: t.cliente?.nombre || 'Cliente', email: this.emailDe(t), timeZone: this.negocio.zona_horaria, language: idioma },
      metadata: { codigo: t.codigo, origen: 'asistente-voz' },
    };
    if (t.cliente?.telefono) cuerpo.attendee.phoneNumber = t.cliente.telefono;
    const b = await this.api('/bookings', { metodo: 'POST', cuerpo });
    return { externoId: b.uid };
  }

  async mover(t) {
    const b = await this.api(`/bookings/${t.externoId}/reschedule`, {
      metodo: 'POST', cuerpo: { start: new Date(t.inicio).toISOString(), reschedulingReason: 'Pedido por el cliente al asistente de voz' },
    });
    return { externoId: b?.uid || t.externoId };
  }

  async cancelar(t) {
    if (!t.externoId) return {};
    await this.api(`/bookings/${t.externoId}/cancel`, { metodo: 'POST', cuerpo: { cancellationReason: t.motivoCancelacion || 'Cancelado por el cliente' } });
    return {};
  }
}
