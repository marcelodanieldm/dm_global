// Herramientas del agente de voz. La IA decide cuándo usarlas; los precios, la disponibilidad,
// las reglas de cambio y los cobros los resuelve este código, nunca la IA.
const Type = { OBJECT: 'OBJECT', STRING: 'STRING' };
import { localADate, dateALocal, hoyLocal, sumarDias, textoHablado } from './tiempo.js';
import { resumirHuecos } from './agenda/horarios.js';
import { mismoTelefono, soloDigitos } from './almacen.js';
import { crearLinkPago, verificarPago } from './pagos/index.js';
import { enviarLinkAlCliente, avisarNegocio, emitirEvento } from './avisos.js';

const S = Type.STRING;

export const DECLARACIONES = [
  {
    name: 'listar_servicios',
    description: 'Devuelve los servicios del negocio con precio, duración y si se paga por adelantado. Usala antes de dar precios o de ofrecer servicios.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'consultar_disponibilidad',
    description: 'Busca turnos libres para un servicio. Devuelve pocos horarios para ofrecer de a dos o tres.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        servicio_id: { type: S, description: 'id del servicio (de listar_servicios)' },
        fecha_desde: { type: S, description: 'AAAA-MM-DD. Si no se indica, desde hoy.' },
        fecha_hasta: { type: S, description: 'AAAA-MM-DD. Si no se indica, una semana después de fecha_desde.' },
        momento: { type: S, enum: ['manana', 'tarde', 'noche', 'cualquiera'], description: 'Preferencia horaria del cliente' },
        profesional: { type: S, description: 'Nombre del profesional, si el cliente pidió uno' },
      },
      required: ['servicio_id'],
    },
  },
  {
    name: 'reservar_turno',
    description: 'Reserva un turno en un horario que devolvió consultar_disponibilidad. Llamala solo después de que el cliente confirmó servicio, día, hora y nombre.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        servicio_id: { type: S },
        inicio: { type: S, description: 'Fecha y hora exacta del horario elegido, formato AAAA-MM-DDTHH:MM' },
        nombre: { type: S, description: 'Nombre y apellido del cliente' },
        telefono: { type: S, description: 'Teléfono del cliente con código de país. En llamadas telefónicas se puede omitir si es el mismo número desde el que llama.' },
        email: { type: S, description: 'Email, solo si el cliente lo da' },
        profesional: { type: S },
        notas: { type: S, description: 'Aclaraciones del cliente' },
      },
      required: ['servicio_id', 'inicio', 'nombre'],
    },
  },
  {
    name: 'buscar_mis_turnos',
    description: 'Busca los próximos turnos del cliente por teléfono o por código de turno.',
    parameters: {
      type: Type.OBJECT,
      properties: { telefono: { type: S }, codigo: { type: S, description: 'Código de 5 cifras del turno' } },
    },
  },
  {
    name: 'reprogramar_turno',
    description: 'Cambia la fecha u hora de un turno existente a un horario libre (consultá antes la disponibilidad pasando el mismo servicio).',
    parameters: {
      type: Type.OBJECT,
      properties: { codigo: { type: S }, nuevo_inicio: { type: S, description: 'AAAA-MM-DDTHH:MM' }, profesional: { type: S } },
      required: ['codigo', 'nuevo_inicio'],
    },
  },
  {
    name: 'cancelar_turno',
    description: 'Cancela un turno. Confirmá con el cliente antes de llamarla.',
    parameters: {
      type: Type.OBJECT,
      properties: { codigo: { type: S }, motivo: { type: S } },
      required: ['codigo'],
    },
  },
  {
    name: 'generar_link_pago',
    description: 'Genera el link de pago de un turno y se lo hace llegar al cliente (en pantalla en la web; por mensaje en llamadas).',
    parameters: { type: Type.OBJECT, properties: { codigo: { type: S } }, required: ['codigo'] },
  },
  {
    name: 'consultar_pago',
    description: 'Informa si el pago de un turno ya se acreditó.',
    parameters: { type: Type.OBJECT, properties: { codigo: { type: S } }, required: ['codigo'] },
  },
  {
    name: 'derivar_a_persona',
    description: 'Pasa la consulta a una persona del negocio: cuando el cliente lo pide, hay un reclamo, o no podés resolverlo.',
    parameters: {
      type: Type.OBJECT,
      properties: { motivo: { type: S }, resumen: { type: S, description: 'Resumen breve de lo que necesita el cliente' } },
      required: ['motivo'],
    },
  },
  {
    name: 'finalizar_llamada',
    description: 'Termina la conversación después de despedirte, cuando el cliente no necesita nada más.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
];

export class Herramientas {
  /**
   * @param ctx.negocio  @param ctx.agenda  @param ctx.almacen
   * @param ctx.canal "telefono" | "web"   @param ctx.llamante número del que llama (teléfono)
   * @param ctx.baseUrl URL pública del servidor   @param ctx.alWeb(evento) envía algo a la pantalla (web)
   * @param ctx.alTerminar(accion) "colgar" | {transferir: numero}
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.idioma = ctx.idioma || ctx.negocio.idioma || 'es';
  }

  get negocio() { return this.ctx.negocio; }
  get tz() { return this.negocio.zona_horaria; }
  ahora() { return this.ctx.ahora ? this.ctx.ahora() : new Date(); }

  async ejecutar(nombre, args = {}) {
    const fn = this[`h_${nombre}`];
    if (!fn) return { error: `Herramienta desconocida: ${nombre}` };
    try {
      return await fn.call(this, args || {});
    } catch (e) {
      console.error(`[${this.negocio.id}] ${nombre}: ${e.stack || e.message}`);
      return { error: 'No se pudo completar ahora. Pedí disculpas y ofrecé derivar a una persona.', detalle: e.message };
    }
  }

  async servicios() {
    return (await this.ctx.agenda.servicios()) || this.negocio.servicios || [];
  }

  async servicio(id) {
    const lista = await this.servicios();
    const q = String(id || '').toLowerCase().trim();
    return lista.find(s => s.id.toLowerCase() === q) || lista.find(s => s.nombre.toLowerCase() === q) || null;
  }

  precioTexto(monto, moneda) {
    if (!monto) return 'sin cargo';
    const loc = { es: 'es-AR', pt: 'pt-BR', en: 'en-US' }[this.idioma] || 'es-AR';
    try {
      return new Intl.NumberFormat(loc, { style: 'currency', currency: moneda, maximumFractionDigits: Number.isInteger(+monto) ? 0 : 2 }).format(monto);
    } catch { return `${monto} ${moneda}`; }
  }

  textoTurno(t) { return textoHablado(new Date(t.inicio), this.tz, this.idioma); }

  telefonoDe(args) {
    const t = args.telefono && soloDigitos(args.telefono).length >= 8 ? args.telefono : this.ctx.llamante;
    return t ? normalizarTelefono(t, this.negocio.pais) : null;
  }

  publico(t) {
    return {
      codigo: t.codigo, servicio: t.servicio, cuando: this.textoTurno(t), inicio: dateALocal(new Date(t.inicio), this.tz),
      profesional: this.nombreProfesional(t.profesional), estado: t.estado,
      pago: t.pago?.estado === 'no_requerido' ? 'no requiere pago previo' : t.pago?.estado,
    };
  }

  nombreProfesional(id) {
    return (this.negocio.profesionales || []).find(p => p.id === id)?.nombre;
  }

  // ---------- herramientas ----------

  async h_listar_servicios() {
    const lista = await this.servicios();
    return {
      servicios: lista.filter(s => s.activo !== false).map(s => ({
        id: s.id, nombre: s.nombre, descripcion: s.descripcion || undefined, duracion_min: s.duracion_min,
        precio: this.precioTexto(s.precio, s.moneda || this.negocio.moneda),
        pago_previo: Boolean(s.pago_previo),
        profesionales: (this.negocio.profesionales || []).filter(p => !p.servicios || p.servicios.includes(s.id)).map(p => p.nombre),
      })),
    };
  }

  async h_consultar_disponibilidad({ servicio_id, fecha_desde, fecha_hasta, momento, profesional, _excluir }) {
    const servicio = await this.servicio(servicio_id);
    if (!servicio) return { error: 'Servicio inexistente. Usá listar_servicios para ver los ids.' };
    const hoy = hoyLocal(this.tz, this.ahora());
    let desde = validaFecha(fecha_desde) && fecha_desde >= hoy ? fecha_desde : hoy;
    let hasta = validaFecha(fecha_hasta) && fecha_hasta >= desde ? fecha_hasta : sumarDias(desde, 6);
    if (hasta > sumarDias(desde, 20)) hasta = sumarDias(desde, 20);
    let huecos = [];
    for (let intento = 0; intento < 3; intento++) {
      huecos = await this.ctx.agenda.disponibilidad({ servicio, desde, hasta, profesional, excluirCodigo: _excluir, ahora: this.ahora() });
      huecos = filtrarMomento(huecos, momento);
      if (huecos.length) break;
      desde = sumarDias(hasta, 1); hasta = sumarDias(desde, 6); // no hay: buscar la semana siguiente
    }
    if (!huecos.length) return { horarios: [], mensaje: 'No hay turnos libres en las próximas semanas para ese pedido. Ofrecé otro momento del día, otro profesional o derivar a una persona.' };
    return {
      servicio: servicio.nombre,
      horarios: resumirHuecos(huecos).map(h => ({ inicio: h.inicioLocal, cuando: textoHablado(h.inicio, this.tz, this.idioma), profesional: h.profesionalNombre })),
      nota: 'Ofrecé dos o tres de estos horarios, no la lista entera. Si el cliente pide otro día u hora, volvé a consultar.',
    };
  }

  async buscarHueco(servicio, inicioLocal, profesional, excluirCodigo) {
    const fecha = inicioLocal.slice(0, 10);
    const huecos = await this.ctx.agenda.disponibilidad({ servicio, desde: fecha, hasta: fecha, profesional, excluirCodigo, ahora: this.ahora() });
    return huecos.find(h => h.inicioLocal === inicioLocal) || null;
  }

  async h_reservar_turno({ servicio_id, inicio, nombre, telefono, email, profesional, notas }) {
    const servicio = await this.servicio(servicio_id);
    if (!servicio) return { error: 'Servicio inexistente.' };
    const inicioLocal = normalizarInicio(inicio);
    if (!inicioLocal) return { error: 'Horario inválido. Usá el formato AAAA-MM-DDTHH:MM de consultar_disponibilidad.' };
    const tel = this.telefonoDe({ telefono });
    if (!tel) return { error: 'Falta el teléfono del cliente. Pedíselo (con código de área).' };
    if (!nombre || nombre.trim().length < 2) return { error: 'Falta el nombre del cliente.' };
    const hueco = await this.buscarHueco(servicio, inicioLocal, profesional);
    if (!hueco) return { error: 'Ese horario ya no está libre. Consultá la disponibilidad de nuevo y ofrecé otras opciones.' };

    const almacen = this.ctx.almacen;
    const precio = Number(servicio.precio) || 0;
    const moneda = servicio.moneda || this.negocio.moneda || 'ARS';
    const pagoPrevio = Boolean(servicio.pago_previo) && precio > 0;
    const minutosRetencion = this.negocio.reglas?.minutos_reserva_sin_pago ?? 60;
    const t = {
      codigo: almacen.nuevoCodigo(), servicioId: servicio.id, servicio: servicio.nombre, duracion_min: servicio.duracion_min || 30,
      cal_event_type_id: servicio.cal_event_type_id,
      profesional: hueco.profesional, inicio: hueco.inicio.toISOString(), fin: hueco.fin.toISOString(),
      cliente: { nombre: nombre.trim(), telefono: tel, email: email || undefined },
      estado: pagoPrevio ? 'pendiente_pago' : 'confirmado',
      pago: pagoPrevio
        ? { estado: 'pendiente', monto: precio, moneda, vence: new Date(this.ahora().getTime() + minutosRetencion * 60000).toISOString() }
        : { estado: precio > 0 ? 'no_requerido' : 'no_requerido', monto: precio, moneda },
      origen: this.ctx.canal, idioma: this.idioma, notas: notas || undefined,
      creado: this.ahora().toISOString(), historial: [{ fecha: this.ahora().toISOString(), accion: 'creado' }],
    };
    const ext = await this.ctx.agenda.crear(t);
    if (ext?.externoId) { t.externoId = ext.externoId; t.externo = ext; }
    almacen.poner(t);
    emitirEvento(this.negocio, 'turno_creado', { turno: t });
    avisarNegocio(this.negocio, `📅 Nuevo turno ${t.codigo}: ${t.servicio}, ${this.textoTurno(t)}${this.nombreProfesional(t.profesional) ? ` con ${this.nombreProfesional(t.profesional)}` : ''}. Cliente: ${t.cliente.nombre} (${t.cliente.telefono}).${pagoPrevio ? ' Pendiente de pago.' : ''}`);

    const r = { ok: true, ...this.publico(t), precio: this.precioTexto(precio, moneda) };
    if (pagoPrevio) {
      let pago;
      try {
        pago = await this.h_generar_link_pago({ codigo: t.codigo });
      } catch (e) {
        console.error(`[${this.negocio.id}] link de pago del turno ${t.codigo}: ${e.message}`);
        avisarNegocio(this.negocio, `💳 No se pudo generar el link de pago del turno ${t.codigo} (${t.cliente.nombre}, ${t.cliente.telefono}): ${e.message}`);
        pago = { ok: false };
      }
      r.pago_previo = true;
      r.reserva_se_libera_en_minutos = minutosRetencion;
      r.link_pago = pago.ok ? pago.como_llega : 'No se pudo generar el link ahora; el equipo se lo enviará.';
      r.indicacion = `Decile que el turno queda reservado ${minutosRetencion} minutos y se confirma cuando se acredita el pago. Decile el código ${t.codigo} cifra por cifra.`;
    } else {
      r.indicacion = `Confirmale el turno y decile el código ${t.codigo} cifra por cifra.${precio ? ' El pago es en el local.' : ''}`;
    }
    return r;
  }

  async h_buscar_mis_turnos({ telefono, codigo }) {
    const almacen = this.ctx.almacen;
    if (codigo) {
      const t = almacen.turno(codigo);
      if (!t || t.estado === 'cancelado') return { turnos: [], mensaje: 'No encontré un turno activo con ese código.' };
      return { turnos: [this.publico(t)] };
    }
    const tel = this.telefonoDe({ telefono });
    if (!tel) return { error: 'Pedile el teléfono con el que reservó o el código del turno.' };
    const lista = almacen.turnosDeTelefono(tel, this.ahora());
    if (!lista.length) return { turnos: [], mensaje: 'No hay turnos próximos con ese teléfono. Preguntá si reservó con otro número o si tiene el código.' };
    return { turnos: lista.slice(0, 5).map(t => this.publico(t)) };
  }

  /** Busca el turno y verifica que se pueda tocar (dueño y anticipación). */
  turnoModificable(codigo) {
    const t = this.ctx.almacen.turno(codigo);
    if (!t || t.estado === 'cancelado') return { error: 'No encontré un turno activo con ese código. Usá buscar_mis_turnos.' };
    const horas = this.negocio.reglas?.horas_minimas_para_cambios ?? 12;
    const faltan = (new Date(t.inicio) - this.ahora()) / 3600000;
    if (faltan < 0) return { error: 'Ese turno ya pasó.' };
    if (faltan < horas) return { error: `Los cambios y cancelaciones se aceptan hasta ${horas} horas antes. Ofrecé derivar a una persona del negocio.`, fuera_de_plazo: true };
    return { t };
  }

  async h_reprogramar_turno({ codigo, nuevo_inicio, profesional }) {
    const { t, error, fuera_de_plazo } = this.turnoModificable(codigo);
    if (error) return { error, fuera_de_plazo };
    const servicio = (await this.servicio(t.servicioId)) || { id: t.servicioId, duracion_min: t.duracion_min, cal_event_type_id: t.cal_event_type_id };
    const inicioLocal = normalizarInicio(nuevo_inicio);
    if (!inicioLocal) return { error: 'Horario inválido (AAAA-MM-DDTHH:MM).' };
    const hueco = await this.buscarHueco(servicio, inicioLocal, profesional, t.codigo);
    if (!hueco) return { error: 'Ese horario no está libre. Consultá disponibilidad para este servicio y ofrecé opciones.' };
    const anterior = { ...t };
    t.inicio = hueco.inicio.toISOString(); t.fin = hueco.fin.toISOString(); t.profesional = hueco.profesional;
    t.historial.push({ fecha: this.ahora().toISOString(), accion: 'reprogramado', antes: anterior.inicio });
    const ext = await this.ctx.agenda.mover(t, anterior);
    if (ext?.externoId) { t.externoId = ext.externoId; t.externo = ext; }
    this.ctx.almacen.poner(t);
    emitirEvento(this.negocio, 'turno_reprogramado', { turno: t, inicio_anterior: anterior.inicio });
    avisarNegocio(this.negocio, `🔁 Turno ${t.codigo} reprogramado: ${t.servicio} de ${textoHablado(new Date(anterior.inicio), this.tz, 'es')} a ${textoHablado(new Date(t.inicio), this.tz, 'es')}. Cliente: ${t.cliente.nombre}.`);
    return { ok: true, ...this.publico(t), indicacion: 'Confirmale el nuevo día y hora. El código del turno no cambia.' };
  }

  async h_cancelar_turno({ codigo, motivo }) {
    const { t, error, fuera_de_plazo } = this.turnoModificable(codigo);
    if (error) return { error, fuera_de_plazo };
    t.estado = 'cancelado';
    t.motivoCancelacion = motivo;
    t.historial.push({ fecha: this.ahora().toISOString(), accion: 'cancelado', motivo });
    await this.ctx.agenda.cancelar(t);
    this.ctx.almacen.poner(t);
    const pagado = t.pago?.estado === 'aprobado';
    emitirEvento(this.negocio, 'turno_cancelado', { turno: t, requiere_reembolso: pagado });
    avisarNegocio(this.negocio, `❌ Turno ${t.codigo} cancelado: ${t.servicio}, ${this.textoTurno(t)}. Cliente: ${t.cliente.nombre} (${t.cliente.telefono}).${pagado ? ' ⚠️ Estaba pagado: revisar reembolso.' : ''}${motivo ? ` Motivo: ${motivo}` : ''}`);
    return {
      ok: true, codigo: t.codigo,
      reembolso: pagado ? (this.negocio.reglas?.politica_reembolso || 'El negocio se comunica para gestionar la devolución.') : undefined,
      indicacion: 'Confirmale la cancelación y ofrecé reservar otro día.',
    };
  }

  async h_generar_link_pago({ codigo }) {
    const t = this.ctx.almacen.turno(codigo);
    if (!t || t.estado === 'cancelado') return { error: 'No encontré un turno activo con ese código.' };
    if (t.pago?.estado === 'aprobado') return { ok: true, ya_pagado: true, mensaje: 'Ese turno ya está pagado.' };
    if (!t.pago?.monto) return { error: 'Ese servicio no tiene precio cargado para cobrar.' };
    if (!t.pago.link) {
      t.pago.intento = (t.pago.intento || 0) + 1;
      const r = await crearLinkPago({ negocio: this.negocio, turno: t, baseUrl: this.ctx.baseUrl });
      Object.assign(t.pago, { link: r.link, proveedor: r.proveedor, preferencia: r.ref });
      if (t.pago.estado === 'no_requerido') t.pago.estado = 'pendiente';
      await this.ctx.agenda.actualizar(t);
      this.ctx.almacen.poner(t);
      emitirEvento(this.negocio, 'pago_generado', { turno: t });
    }
    const monto = this.precioTexto(t.pago.monto, t.pago.moneda);
    let como;
    if (this.ctx.canal === 'web' && this.ctx.alWeb) {
      this.ctx.alWeb({ tipo: 'link', url: t.pago.link, texto: `Pagar ${monto} — turno ${t.codigo}` });
      como = 'Se lo mostramos en pantalla con un botón para pagar.';
    } else {
      const texto = `${this.negocio.nombre}: para confirmar tu turno ${t.codigo} (${t.servicio}, ${this.textoTurno(t)}) pagá ${monto} acá: ${t.pago.link}`;
      try {
        const env = await enviarLinkAlCliente({ negocio: this.negocio, turno: t, link: t.pago.link, texto });
        como = env.enviado
          ? `Se lo enviamos por ${env.canal === 'whatsapp' ? 'WhatsApp' : 'mensaje de texto'} al ${t.cliente.telefono}.`
          : 'No hay forma de enviarlo por mensaje desde esta línea: el equipo del negocio se lo hace llegar.';
        if (!env.enviado) avisarNegocio(this.negocio, `💳 Enviar a mano el link de pago del turno ${t.codigo} a ${t.cliente.nombre} (${t.cliente.telefono}): ${t.pago.link}`);
      } catch (e) {
        console.error(`[${this.negocio.id}] envío de link falló: ${e.message}`);
        avisarNegocio(this.negocio, `💳 No se pudo enviar el link del turno ${t.codigo} a ${t.cliente.telefono}. Enviarlo a mano: ${t.pago.link}`);
        como = 'Hubo un problema enviando el mensaje; el equipo del negocio se lo hace llegar en un rato.';
      }
    }
    return { ok: true, codigo: t.codigo, monto, como_llega: como, medio: t.pago.proveedor === 'dlocal' ? 'dLocal Go (tarjeta, Pix y otros medios locales)' : 'Mercado Pago (tarjeta, dinero en cuenta o efectivo)' };
  }

  async h_consultar_pago({ codigo }) {
    const t = this.ctx.almacen.turno(codigo);
    if (!t) return { error: 'No encontré ese turno.' };
    if (t.pago?.estado === 'pendiente' && t.pago.proveedor === 'mercadopago') await actualizarPagoMp(this.negocio, this.ctx.almacen, this.ctx.agenda, t);
    return {
      codigo: t.codigo, estado_pago: t.pago?.estado, estado_turno: t.estado,
      indicacion: t.pago?.estado === 'pendiente' ? 'Puede demorar unos minutos en acreditarse. Si ya pagó y no aparece, ofrecé derivar a una persona.' : undefined,
    };
  }

  async h_derivar_a_persona({ motivo, resumen }) {
    const quien = this.ctx.canal === 'telefono' ? `llamada de ${this.ctx.llamante || 'número oculto'}` : 'asistente de la web';
    avisarNegocio(this.negocio, `🙋 Derivación (${quien}): ${motivo}${resumen ? ` — ${resumen}` : ''}`);
    emitirEvento(this.negocio, 'derivacion', { motivo, resumen, canal: this.ctx.canal, llamante: this.ctx.llamante });
    const numero = this.negocio.derivacion?.telefono;
    const enHorario = dentroDeHorario(this.negocio, this.ahora());
    if (this.ctx.canal === 'telefono' && numero && enHorario && this.ctx.alTerminar) {
      this.ctx.alTerminar({ transferir: numero });
      return { ok: true, accion: 'transferencia', indicacion: 'Decile en una frase que lo pasás con una persona del equipo y que espere en línea.' };
    }
    return { ok: true, accion: 'aviso', indicacion: this.negocio.derivacion?.mensaje || 'Decile que una persona del equipo lo va a contactar a la brevedad por este mismo número.' };
  }

  async h_finalizar_llamada() {
    if (this.ctx.alTerminar) this.ctx.alTerminar('colgar');
    return { ok: true };
  }
}

// ---------- utilidades ----------

function validaFecha(f) { return typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f); }

export function normalizarInicio(s) {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})/.exec(String(s || '').trim());
  return m ? `${m[1]}T${m[2].padStart(2, '0')}:${m[3]}` : null;
}

function filtrarMomento(huecos, momento) {
  if (!momento || momento === 'cualquiera') return huecos;
  return huecos.filter(h => {
    const hora = +h.inicioLocal.slice(11, 13);
    if (momento === 'manana') return hora < 13;
    if (momento === 'tarde') return hora >= 12 && hora < 19;
    if (momento === 'noche') return hora >= 18;
    return true;
  });
}

const PREFIJOS = { AR: '54', BR: '55', UY: '598', CL: '56', CO: '57', MX: '52', PE: '51', PY: '595', BO: '591', EC: '593', US: '1' };

/** Lleva un teléfono dictado a formato internacional (+54…). */
export function normalizarTelefono(tel, pais = 'AR') {
  const crudo = String(tel).trim();
  let d = soloDigitos(crudo);
  if (!d) return null;
  if (crudo.startsWith('+')) return '+' + d;
  const pref = PREFIJOS[pais] || '';
  if (d.startsWith('00')) return '+' + d.slice(2);
  if (pref && d.startsWith(pref) && d.length > 10) return '+' + d;
  if (pais === 'AR') {
    d = d.replace(/^0/, '');
    // 011 15 1234-5678 → 11 1234 5678 (celular: se agrega el 9)
    const m = /^(\d{2,4})15(\d{6,8})$/.exec(d);
    if (m && (m[1] + m[2]).length === 10) d = m[1] + m[2];
    if (d.length === 10) return `+549${d}`;
  }
  return pref ? `+${pref}${d.replace(/^0/, '')}` : '+' + d;
}

export function dentroDeHorario(negocio, ahora = new Date()) {
  const horario = negocio.derivacion?.horarios || negocio.horarios;
  if (!horario) return true;
  const local = dateALocal(ahora, negocio.zona_horaria);
  const dia = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'][new Date(Date.UTC(+local.slice(0, 4), +local.slice(5, 7) - 1, +local.slice(8, 10))).getUTCDay()];
  const hm = local.slice(11);
  return (horario[dia] || []).some(([a, b]) => hm >= a && hm < b);
}

/** Busca en Mercado Pago pagos del turno (por si la notificación no llegó). */
export async function actualizarPagoMp(negocio, almacen, agenda, t) {
  const token = negocio.pagos?.mercadopago?.access_token;
  if (!token) return;
  try {
    const q = new URLSearchParams({ external_reference: `${negocio.id}:${t.codigo}`, sort: 'date_created', criteria: 'desc' });
    const r = await fetch(`https://api.mercadopago.com/v1/payments/search?${q}`, { headers: { authorization: `Bearer ${token}` } });
    const j = await r.json();
    const aprobado = (j.results || []).find(p => p.status === 'approved');
    if (aprobado) await aplicarPago({ negocio, almacen, agenda, codigo: t.codigo, estado: 'aprobado', ref: String(aprobado.id), monto: aprobado.transaction_amount });
  } catch (e) {
    console.error(`[${negocio.id}] búsqueda de pago MP falló: ${e.message}`);
  }
}

/** Aplica un pago verificado: confirma el turno y avisa. Idempotente. */
export async function aplicarPago({ negocio, almacen, agenda, codigo, estado, ref, monto }) {
  const t = almacen.turno(codigo);
  if (!t || !t.pago) return null;
  if (t.pago.estado === 'aprobado') return t;
  if (estado === 'aprobado') {
    if (monto != null && Number(monto) + 0.01 < Number(t.pago.monto)) {
      avisarNegocio(negocio, `⚠️ Pago del turno ${t.codigo} por ${monto}, menor al precio (${t.pago.monto} ${t.pago.moneda}). Revisar.`);
      return t;
    }
    t.pago.estado = 'aprobado';
    t.pago.ref = ref;
    t.pago.pagado = new Date().toISOString();
    const reabierto = t.estado === 'cancelado';
    if (t.estado === 'pendiente_pago') t.estado = 'confirmado';
    t.historial.push({ fecha: new Date().toISOString(), accion: 'pago_aprobado', ref });
    if (!reabierto) await agenda.actualizar(t);
    almacen.poner(t);
    emitirEvento(negocio, 'pago_aprobado', { turno: t });
    avisarNegocio(negocio, reabierto
      ? `⚠️ Llegó el pago del turno ${t.codigo} (${t.cliente.nombre}) pero la reserva ya se había liberado. Contactar al cliente para reubicarlo o devolver.`
      : `✅ Pago acreditado: turno ${t.codigo}, ${t.servicio}, ${t.cliente.nombre}.`);
  } else if (estado === 'rechazado' && t.pago.estado === 'pendiente') {
    t.historial.push({ fecha: new Date().toISOString(), accion: 'pago_rechazado', ref });
    almacen.poner(t);
  }
  return t;
}

export { verificarPago };
