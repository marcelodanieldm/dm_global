// Genera los turnos libres a partir de los horarios de atención del negocio
// y de los horarios ya ocupados (que trae cada tipo de agenda).
import { localADate, dateALocal, diaSemana, sumarDias, hoyLocal, hmAMin, minAHm } from '../tiempo.js';

const DIAS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'];

export function profesionalesDelServicio(negocio, servicio, profesionalPedido) {
  let lista = (negocio.profesionales && negocio.profesionales.length)
    ? negocio.profesionales.filter(p => !p.servicios || p.servicios.includes(servicio.id))
    : [{ id: 'general', nombre: negocio.nombre }];
  if (profesionalPedido) {
    const q = normalizar(profesionalPedido);
    const filtrada = lista.filter(p => normalizar(p.nombre).includes(q) || normalizar(p.id) === q);
    if (filtrada.length) lista = filtrada;
  }
  return lista;
}

export function normalizar(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
}

function solapa(aIni, aFin, bIni, bFin) {
  return aIni < bFin && bIni < aFin;
}

/**
 * @param {object} p
 * @param p.negocio configuración del negocio (horarios, zona, profesionales, reglas)
 * @param p.servicio servicio elegido ({id, duracion_min})
 * @param p.desde "AAAA-MM-DD"   @param p.hasta "AAAA-MM-DD"
 * @param p.ocupados [{inicio: Date, fin: Date, profesional?: id}]
 * @param p.profesional nombre o id pedido (opcional)
 * @param p.ahora Date
 */
export function generarHuecos({ negocio, servicio, desde, hasta, ocupados = [], profesional, ahora = new Date() }) {
  const tz = negocio.zona_horaria;
  const reglas = negocio.reglas || {};
  const dur = servicio.duracion_min || 30;
  const paso = reglas.intervalo_min || Math.min(dur, 30);
  const limiteTemprano = new Date(ahora.getTime() + (reglas.anticipacion_min_horas ?? 2) * 3600000);
  const ultimoDia = sumarDias(hoyLocal(tz, ahora), reglas.dias_maximos ?? 30);
  const feriados = new Set(negocio.feriados || []);
  const pros = profesionalesDelServicio(negocio, servicio, profesional);
  const resultado = [];
  const vistos = new Set();

  for (let dia = desde; dia <= hasta && dia <= ultimoDia; dia = sumarDias(dia, 1)) {
    if (feriados.has(dia)) continue;
    const clave = DIAS[diaSemana(dia)];
    for (const pro of pros) {
      const rangos = (pro.horarios || negocio.horarios || {})[clave] || [];
      for (const [ini, fin] of rangos) {
        for (let t = hmAMin(ini); t + dur <= hmAMin(fin); t += paso) {
          const inicio = localADate(`${dia}T${minAHm(t)}`, tz);
          const final = new Date(inicio.getTime() + dur * 60000);
          if (inicio < limiteTemprano) continue;
          const choca = ocupados.some(o =>
            (!o.profesional || o.profesional === pro.id || pros.length === 1 && (negocio.profesionales || []).length <= 1) &&
            solapa(inicio, final, o.inicio, o.fin));
          if (choca) continue;
          const k = inicio.getTime();
          if (vistos.has(k)) continue; // ya hay otro profesional libre a esa hora
          vistos.add(k);
          resultado.push({ inicio, fin: final, inicioLocal: dateALocal(inicio, tz), profesional: pro.id, profesionalNombre: pro.nombre });
        }
      }
    }
  }
  return resultado.sort((a, b) => a.inicio - b.inicio);
}

/** Recorta la lista para decirla por teléfono: pocos horarios, repartidos en varios días. */
export function resumirHuecos(huecos, { porDia = 4, maxTotal = 10 } = {}) {
  const porFecha = new Map();
  for (const h of huecos) {
    const f = h.inicioLocal.slice(0, 10);
    if (!porFecha.has(f)) porFecha.set(f, []);
    porFecha.get(f).push(h);
  }
  const out = [];
  for (const lista of porFecha.values()) {
    if (lista.length <= porDia) out.push(...lista);
    else {
      // primeros, del medio y últimos del día, para ofrecer mañana y tarde
      const idx = new Set([0, Math.floor(lista.length / 3), Math.floor((2 * lista.length) / 3), lista.length - 1]);
      for (const i of [...idx].slice(0, porDia)) out.push(lista[i]);
    }
    if (out.length >= maxTotal) break;
  }
  return out.slice(0, maxTotal);
}
