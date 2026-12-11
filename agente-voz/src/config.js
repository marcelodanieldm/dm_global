// Configuración de cada negocio: un archivo JSON por cliente en la carpeta clientes/.
// Los valores "${NOMBRE}" se reemplazan por variables de entorno (para no dejar claves en el archivo).
import fs from 'node:fs';
import path from 'node:path';
import { olvidarAgenda } from './sesion.js';

const DIR = process.env.CLIENTES_DIR || 'clientes';
let cache = { firma: '', porId: new Map(), porTelefono: new Map() };

function reemplazarEnv(v) {
  if (typeof v === 'string') return v.replace(/\$\{(\w+)\}/g, (_, k) => process.env[k] ?? '');
  if (Array.isArray(v)) return v.map(reemplazarEnv);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reemplazarEnv(x)]));
  return v;
}

export function validarNegocio(n, archivo = '') {
  const errores = [];
  if (!n.id || !/^[a-z0-9-]+$/.test(n.id)) errores.push('id (solo minúsculas, números y guiones)');
  if (!n.nombre) errores.push('nombre');
  if (!n.zona_horaria) errores.push('zona_horaria');
  try { new Intl.DateTimeFormat('en', { timeZone: n.zona_horaria }); } catch { errores.push('zona_horaria inválida'); }
  if (!n.agenda?.servicios_desde_planilla && !(n.servicios || []).length) errores.push('servicios');
  for (const s of n.servicios || []) if (!s.id || !s.nombre) errores.push(`servicio sin id o nombre en ${archivo}`);
  const tipo = n.agenda?.tipo || 'memoria';
  if (tipo === 'planilla' && !n.agenda.planilla_id) errores.push('agenda.planilla_id');
  if (tipo === 'google_calendar' && !n.agenda.calendario_id && !(n.profesionales || []).some(p => p.calendario_id)) errores.push('agenda.calendario_id');
  if (tipo === 'calcom' && (n.servicios || []).some(s => !s.cal_event_type_id) && !n.agenda.event_type_id) errores.push('cal_event_type_id en cada servicio');
  if (!n.horarios && tipo !== 'calcom') errores.push('horarios');
  return errores;
}

export function cargarNegocios(dir = DIR) {
  if (!fs.existsSync(dir)) return cache;
  const archivos = fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_'));
  const firma = archivos.map(f => `${f}:${fs.statSync(path.join(dir, f)).mtimeMs}`).join('|');
  if (firma === cache.firma) return cache;
  const porId = new Map(), porTelefono = new Map();
  for (const f of archivos) {
    try {
      const n = reemplazarEnv(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
      if (n.activo === false) continue;
      const errores = validarNegocio(n, f);
      if (errores.length) { console.error(`[config] ${f}: falta o es inválido: ${errores.join(', ')}`); continue; }
      porId.set(n.id, n);
      if (n.telefono?.numero) porTelefono.set(n.telefono.numero.replace(/[^\d+]/g, ''), n);
      olvidarAgenda(n.id);
    } catch (e) {
      console.error(`[config] ${f}: ${e.message}`);
    }
  }
  cache = { firma, porId, porTelefono };
  console.log(`[config] ${porId.size} negocio(s): ${[...porId.keys()].join(', ')}`);
  return cache;
}

export function negocio(id) { return cargarNegocios().porId.get(id) || null; }
export function negocioPorTelefono(num) { return cargarNegocios().porTelefono.get(String(num || '').replace(/[^\d+]/g, '')) || null; }
export function negocios() { return [...cargarNegocios().porId.values()]; }
