// Comportamiento común de todas las agendas.
import { generarHuecos } from './horarios.js';
import { localADate, sumarDias } from '../tiempo.js';

export class AgendaBase {
  constructor(negocio, almacen) {
    this.negocio = negocio;
    this.almacen = almacen;
  }

  /** Horarios ocupados en el sistema externo: [{inicio, fin, profesional?, codigo?}] */
  async ocupados(_desde, _hasta) { return []; }

  /** Lista de servicios si la agenda los define (planilla). null = usar los de la configuración. */
  async servicios() { return null; }

  async disponibilidad({ servicio, desde, hasta, profesional, excluirCodigo, ahora = new Date() }) {
    const tz = this.negocio.zona_horaria;
    const dDesde = localADate(`${desde}T00:00`, tz);
    const dHasta = localADate(`${sumarDias(hasta, 1)}T00:00`, tz);
    const externos = await this.ocupados(dDesde, dHasta);
    const propios = this.almacen.turnosActivos()
      .map(t => ({ inicio: new Date(t.inicio), fin: new Date(t.fin), profesional: t.profesional, codigo: t.codigo }));
    const ocupados = [...externos, ...propios].filter(o => !excluirCodigo || o.codigo !== excluirCodigo);
    return generarHuecos({ negocio: this.negocio, servicio, desde, hasta, ocupados, profesional, ahora });
  }

  async crear(_turno) { return {}; }
  async mover(_turno, _anterior) { return {}; }
  async cancelar(_turno) { return {}; }
  async actualizar(_turno) { return {}; }
}
