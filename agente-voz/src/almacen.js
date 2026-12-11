// Registro propio de turnos y llamadas de cada negocio (archivos JSON en la carpeta data/).
// Es la referencia del asistente: códigos de turno, teléfonos y estado de pago.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export class Almacen {
  constructor(carpeta) {
    this.carpeta = carpeta;
    fs.mkdirSync(carpeta, { recursive: true });
    this.archivo = path.join(carpeta, 'turnos.json');
    this.datos = fs.existsSync(this.archivo) ? JSON.parse(fs.readFileSync(this.archivo, 'utf8')) : { turnos: {} };
  }

  guardar() {
    const tmp = this.archivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.datos, null, 1));
    fs.renameSync(tmp, this.archivo);
  }

  nuevoCodigo() {
    // 5 cifras: fácil de dictar por teléfono
    for (;;) {
      const c = String(crypto.randomInt(10000, 100000));
      if (!this.datos.turnos[c]) return c;
    }
  }

  turno(codigo) {
    return this.datos.turnos[String(codigo || '').replace(/\D/g, '')] || null;
  }

  turnos() { return Object.values(this.datos.turnos); }

  turnosActivos() { return this.turnos().filter(t => t.estado !== 'cancelado'); }

  turnosDeTelefono(tel, ahora = new Date()) {
    const d = soloDigitos(tel);
    if (d.length < 6) return [];
    return this.turnosActivos()
      .filter(t => mismoTelefono(t.cliente?.telefono, d) && new Date(t.fin) > ahora)
      .sort((a, b) => new Date(a.inicio) - new Date(b.inicio));
  }

  poner(t) {
    t.actualizado = new Date().toISOString();
    this.datos.turnos[t.codigo] = t;
    this.guardar();
    return t;
  }

  registrarLlamada(resumen) {
    fs.appendFileSync(path.join(this.carpeta, 'llamadas.jsonl'), JSON.stringify(resumen) + '\n');
  }
}

export function soloDigitos(s) {
  return String(s || '').replace(/\D/g, '');
}

/** Compara los últimos 8 dígitos (evita problemas con +54 9, 0, 15, etc.). */
export function mismoTelefono(a, b) {
  const x = soloDigitos(a), y = soloDigitos(b);
  if (x.length < 6 || y.length < 6) return false;
  return x.slice(-8) === y.slice(-8);
}

const almacenes = new Map();
export function almacenDe(clienteId, raiz = process.env.DATA_DIR || 'data') {
  if (!almacenes.has(clienteId)) almacenes.set(clienteId, new Almacen(path.join(raiz, clienteId)));
  return almacenes.get(clienteId);
}
