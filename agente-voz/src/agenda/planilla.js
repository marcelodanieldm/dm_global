// Agenda en una planilla de Google (pestaña "Turnos" y, opcional, "Servicios").
// El negocio puede cargar turnos a mano en la misma pestaña: también bloquean el horario.
import { AgendaBase } from './base.js';
import { cargarCuentaServicio, googleFetch, SCOPE_SHEETS } from '../google.js';
import { localADate, dateALocal } from '../tiempo.js';

export const COLUMNAS = ['Codigo', 'Estado', 'Servicio', 'Profesional', 'Fecha', 'Hora', 'Duracion (min)',
  'Cliente', 'Telefono', 'Email', 'Pago', 'Monto', 'Moneda', 'Link de pago', 'Origen', 'Creado', 'Notas'];
const ULTIMA = String.fromCharCode(64 + COLUMNAS.length); // Q

const ESTADOS = { confirmado: 'Confirmado', pendiente_pago: 'Pendiente de pago', cancelado: 'Cancelado' };
const PAGOS = { no_requerido: 'No requerido', pendiente: 'Pendiente', aprobado: 'Pagado', rechazado: 'Rechazado', vencido: 'Vencido' };

/** Acepta "2026-12-15", "15/12/2026" o "15-12-2026". */
export function leerFecha(txt) {
  const s = String(txt || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(s);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export function leerHora(txt) {
  const m = /^(\d{1,2})[:.h](\d{2})/.exec(String(txt || '').trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

export class AgendaPlanilla extends AgendaBase {
  constructor(negocio, almacen) {
    super(negocio, almacen);
    this.cfg = negocio.agenda;
    this.cuenta = cargarCuentaServicio(this.cfg.cuenta_servicio || process.env.GOOGLE_CUENTA_SERVICIO);
    this.hoja = this.cfg.pestana_turnos || 'Turnos';
    this.base = `https://sheets.googleapis.com/v4/spreadsheets/${this.cfg.planilla_id}`;
    this.cacheServicios = null;
    this.cabeceraLista = false;
  }

  g(url, op) { return googleFetch(this.cuenta, SCOPE_SHEETS, url, op); }

  rango(r) { return encodeURIComponent(`'${this.hoja}'!${r}`); }

  async asegurarCabecera() {
    if (this.cabeceraLista) return;
    const d = await this.g(`${this.base}/values/${this.rango(`A1:${ULTIMA}1`)}`);
    if (!d.values || !d.values.length || !d.values[0].length) {
      await this.g(`${this.base}/values/${this.rango(`A1:${ULTIMA}1`)}?valueInputOption=RAW`, {
        method: 'PUT', body: JSON.stringify({ values: [COLUMNAS] }),
      });
    }
    this.cabeceraLista = true;
  }

  async filas() {
    await this.asegurarCabecera();
    const d = await this.g(`${this.base}/values/${this.rango(`A2:${ULTIMA}`)}`);
    return (d.values || []).map((v, i) => ({ fila: i + 2, v }));
  }

  async ocupados(desde, hasta) {
    const tz = this.negocio.zona_horaria;
    const out = [];
    for (const { v } of await this.filas()) {
      const estado = String(v[1] || '').toLowerCase();
      if (estado.startsWith('cancel')) continue;
      const fecha = leerFecha(v[4]);
      const hora = leerHora(v[5]);
      if (!fecha || !hora) continue;
      const inicio = localADate(`${fecha}T${hora}`, tz);
      const fin = new Date(inicio.getTime() + (parseInt(v[6], 10) || 30) * 60000);
      if (fin <= desde || inicio >= hasta) continue;
      out.push({ inicio, fin, profesional: this.idProfesional(v[3]), codigo: v[0] || undefined });
    }
    return out;
  }

  idProfesional(nombre) {
    if (!nombre) return undefined;
    const p = (this.negocio.profesionales || []).find(x =>
      x.nombre.toLowerCase() === String(nombre).toLowerCase() || x.id === nombre);
    return p ? p.id : undefined;
  }

  filaDeTurno(t) {
    const tz = this.negocio.zona_horaria;
    const local = dateALocal(new Date(t.inicio), tz);
    const pro = (this.negocio.profesionales || []).find(p => p.id === t.profesional);
    return [t.codigo, ESTADOS[t.estado] || t.estado, t.servicio, pro ? pro.nombre : '', local.slice(0, 10), local.slice(11),
      String(t.duracion_min), t.cliente?.nombre || '', t.cliente?.telefono || '', t.cliente?.email || '',
      PAGOS[t.pago?.estado] || '', t.pago?.monto ?? '', t.pago?.moneda || '', t.pago?.link || '',
      t.origen === 'telefono' ? 'Llamada' : 'Web', dateALocal(new Date(t.creado), tz).replace('T', ' '), t.notas || ''];
  }

  async crear(t) {
    await this.asegurarCabecera();
    await this.g(`${this.base}/values/${this.rango(`A:${ULTIMA}`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: 'POST', body: JSON.stringify({ values: [this.filaDeTurno(t)] }),
    });
    return {};
  }

  async reescribir(t) {
    const fila = (await this.filas()).find(f => f.v[0] === t.codigo);
    if (!fila) return this.crear(t);
    await this.g(`${this.base}/values/${this.rango(`A${fila.fila}:${ULTIMA}${fila.fila}`)}?valueInputOption=RAW`, {
      method: 'PUT', body: JSON.stringify({ values: [this.filaDeTurno(t)] }),
    });
    return {};
  }

  mover(t) { return this.reescribir(t); }
  cancelar(t) { return this.reescribir(t); }
  actualizar(t) { return this.reescribir(t); }

  /** Pestaña opcional "Servicios": ID | Servicio | Descripcion | Duracion (min) | Precio | Moneda | Pago previo | Activo */
  async servicios() {
    if (!this.cfg.servicios_desde_planilla) return null;
    if (this.cacheServicios && this.cacheServicios.vence > Date.now()) return this.cacheServicios.lista;
    const hoja = this.cfg.pestana_servicios || 'Servicios';
    const d = await this.g(`${this.base}/values/${encodeURIComponent(`'${hoja}'!A2:H`)}`);
    const lista = (d.values || [])
      .filter(v => v[0] && v[1] && !/^no/i.test(String(v[7] || 'si')))
      .map(v => ({
        id: String(v[0]).trim(), nombre: v[1], descripcion: v[2] || '',
        duracion_min: parseInt(v[3], 10) || 30,
        precio: Number(String(v[4] || '0').replace(/[^\d.,]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) || 0,
        moneda: (v[5] || this.negocio.moneda || 'ARS').toUpperCase(),
        pago_previo: /^s[ií]|^y|^true/i.test(String(v[6] || '')),
      }));
    this.cacheServicios = { lista, vence: Date.now() + 5 * 60000 };
    return lista;
  }
}
