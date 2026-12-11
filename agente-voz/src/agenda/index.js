// Fábrica de agendas. Cada negocio elige una: "planilla", "google_calendar", "calcom" o "memoria" (pruebas).
import { AgendaBase } from './base.js';
import { AgendaPlanilla } from './planilla.js';
import { AgendaGoogleCalendar } from './gcalendar.js';
import { AgendaCalcom } from './calcom.js';

export { AgendaBase };
export class AgendaMemoria extends AgendaBase {}

export function crearAgenda(negocio, almacen) {
  const tipo = negocio.agenda?.tipo || 'memoria';
  switch (tipo) {
    case 'planilla': return new AgendaPlanilla(negocio, almacen);
    case 'google_calendar': return new AgendaGoogleCalendar(negocio, almacen);
    case 'calcom': return new AgendaCalcom(negocio, almacen);
    case 'memoria': return new AgendaMemoria(negocio, almacen);
    default: throw new Error(`Tipo de agenda desconocido: ${tipo}`);
  }
}
