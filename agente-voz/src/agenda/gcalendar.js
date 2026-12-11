// Agenda en Google Calendar. Un calendario por profesional (o uno solo para todo el negocio).
// Cualquier evento "ocupado" del calendario bloquea el horario (también los que el negocio carga a mano).
import { AgendaBase } from './base.js';
import { cargarCuentaServicio, googleFetch, SCOPE_CALENDAR } from '../google.js';

const API = 'https://www.googleapis.com/calendar/v3';

export class AgendaGoogleCalendar extends AgendaBase {
  constructor(negocio, almacen) {
    super(negocio, almacen);
    this.cfg = negocio.agenda;
    this.cuenta = cargarCuentaServicio(this.cfg.cuenta_servicio || process.env.GOOGLE_CUENTA_SERVICIO);
  }

  g(url, op) { return googleFetch(this.cuenta, SCOPE_CALENDAR, url, op); }

  calendarios() {
    const pros = this.negocio.profesionales || [];
    const conCal = pros.filter(p => p.calendario_id);
    if (conCal.length) return conCal.map(p => ({ id: p.calendario_id, profesional: p.id }));
    return [{ id: this.cfg.calendario_id, profesional: undefined }];
  }

  calendarioDe(profesional) {
    const p = (this.negocio.profesionales || []).find(x => x.id === profesional);
    return (p && p.calendario_id) || this.cfg.calendario_id;
  }

  async ocupados(desde, hasta) {
    const out = [];
    for (const cal of this.calendarios()) {
      let pageToken;
      do {
        const q = new URLSearchParams({ timeMin: desde.toISOString(), timeMax: hasta.toISOString(), singleEvents: 'true', maxResults: '250' });
        if (pageToken) q.set('pageToken', pageToken);
        const d = await this.g(`${API}/calendars/${encodeURIComponent(cal.id)}/events?${q}`);
        for (const e of d.items || []) {
          if (e.status === 'cancelled' || e.transparency === 'transparent') continue;
          const inicio = new Date(e.start?.dateTime || `${e.start?.date}T00:00:00Z`);
          const fin = new Date(e.end?.dateTime || `${e.end?.date}T00:00:00Z`);
          out.push({ inicio, fin, profesional: cal.profesional, codigo: e.extendedProperties?.private?.codigo });
        }
        pageToken = d.nextPageToken;
      } while (pageToken);
    }
    return out;
  }

  evento(t) {
    const tz = this.negocio.zona_horaria;
    const pago = t.pago && t.pago.estado !== 'no_requerido' ? `\nPago: ${t.pago.estado}${t.pago.link ? ` (${t.pago.link})` : ''}` : '';
    const prefijo = t.estado === 'pendiente_pago' ? '[A confirmar pago] ' : '';
    return {
      summary: `${prefijo}${t.servicio} — ${t.cliente?.nombre || 'Cliente'}`,
      description: `Turno ${t.codigo}\nTeléfono: ${t.cliente?.telefono || '-'}\nEmail: ${t.cliente?.email || '-'}\nReservado por el asistente de voz (${t.origen}).${pago}${t.notas ? `\nNotas: ${t.notas}` : ''}`,
      start: { dateTime: new Date(t.inicio).toISOString(), timeZone: tz },
      end: { dateTime: new Date(t.fin).toISOString(), timeZone: tz },
      extendedProperties: { private: { codigo: t.codigo } },
    };
  }

  async crear(t) {
    const cal = this.calendarioDe(t.profesional);
    const e = await this.g(`${API}/calendars/${encodeURIComponent(cal)}/events`, { method: 'POST', body: JSON.stringify(this.evento(t)) });
    return { externoId: e.id, calendario: cal };
  }

  async mover(t, anterior) {
    const calNuevo = this.calendarioDe(t.profesional);
    const calViejo = t.externo?.calendario || this.calendarioDe(anterior?.profesional);
    if (t.externoId && calNuevo === calViejo) {
      await this.g(`${API}/calendars/${encodeURIComponent(calNuevo)}/events/${t.externoId}`, { method: 'PATCH', body: JSON.stringify(this.evento(t)) });
      return { externoId: t.externoId, calendario: calNuevo };
    }
    if (t.externoId) await this.borrar(calViejo, t.externoId);
    return this.crear(t);
  }

  async borrar(cal, id) {
    try {
      await this.g(`${API}/calendars/${encodeURIComponent(cal)}/events/${id}`, { method: 'DELETE' });
    } catch (e) {
      if (!/ 410| 404/.test(e.message)) throw e;
    }
  }

  async cancelar(t) {
    if (t.externoId) await this.borrar(t.externo?.calendario || this.calendarioDe(t.profesional), t.externoId);
    return {};
  }

  async actualizar(t) {
    if (!t.externoId) return {};
    const cal = t.externo?.calendario || this.calendarioDe(t.profesional);
    await this.g(`${API}/calendars/${encodeURIComponent(cal)}/events/${t.externoId}`, { method: 'PATCH', body: JSON.stringify(this.evento(t)) });
    return {};
  }
}
