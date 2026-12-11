// Links de pago: Mercado Pago (Argentina y países donde el negocio tenga cuenta) y dLocal Go (resto de Latam).
// Ninguno cobra por crear el link: la comisión la paga el negocio solo cuando le pagan.
import { isoConZona } from '../tiempo.js';

export async function crearLinkPago({ negocio, turno, baseUrl }) {
  const cfg = negocio.pagos || {};
  const proveedor = elegirProveedor(cfg, turno.pago.moneda);
  if (proveedor === 'mercadopago') return mercadoPago({ cfg: cfg.mercadopago, negocio, turno, baseUrl });
  if (proveedor === 'dlocal') return dlocalGo({ cfg: cfg.dlocal, negocio, turno, baseUrl });
  throw new Error('Este negocio no tiene medio de pago configurado');
}

export function elegirProveedor(cfg, moneda) {
  if (cfg.mercadopago?.access_token && (!cfg.mercadopago.monedas || cfg.mercadopago.monedas.includes(moneda))) return 'mercadopago';
  if (cfg.dlocal?.api_key) return 'dlocal';
  if (cfg.mercadopago?.access_token) return 'mercadopago';
  return null;
}

async function mercadoPago({ cfg, negocio, turno, baseUrl }) {
  const cuerpo = {
    items: [{ id: turno.servicioId, title: `${turno.servicio} — ${negocio.nombre}`, quantity: 1, unit_price: Number(turno.pago.monto), currency_id: turno.pago.moneda }],
    external_reference: `${negocio.id}:${turno.codigo}`,
    notification_url: `${baseUrl}/pagos/mp/${negocio.id}`,
    statement_descriptor: (negocio.nombre || '').slice(0, 22),
    expiration_date_to: turno.pago.vence ? isoConZona(new Date(turno.pago.vence), negocio.zona_horaria) : undefined,
    expires: Boolean(turno.pago.vence),
  };
  if (turno.cliente?.email) cuerpo.payer = { email: turno.cliente.email, name: turno.cliente.nombre };
  if (negocio.sitio_web) cuerpo.back_urls = { success: negocio.sitio_web, pending: negocio.sitio_web, failure: negocio.sitio_web };
  const r = await fetch('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.access_token}`, 'content-type': 'application/json', 'x-idempotency-key': `${negocio.id}-${turno.codigo}-${turno.pago.intento || 1}` },
    body: JSON.stringify(cuerpo),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Mercado Pago ${r.status}: ${j.message || 'error'}`);
  return { proveedor: 'mercadopago', link: j.init_point, ref: j.id };
}

async function dlocalGo({ cfg, negocio, turno, baseUrl }) {
  const cuerpo = {
    amount: Number(turno.pago.monto),
    currency: turno.pago.moneda,
    order_id: `${negocio.id}-${turno.codigo}-${turno.pago.intento || 1}`,
    description: `${turno.servicio} — ${negocio.nombre}`,
    notification_url: `${baseUrl}/pagos/dlocal/${negocio.id}`,
  };
  if (negocio.pais && negocio.pais !== 'AR') cuerpo.country = negocio.pais;
  if (negocio.sitio_web) { cuerpo.success_url = negocio.sitio_web; cuerpo.back_url = negocio.sitio_web; }
  const r = await fetch(`${cfg.api_url || 'https://api.dlocalgo.com'}/v1/payments`, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.api_key}:${cfg.secret_key}`, 'content-type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`dLocal Go ${r.status}: ${j.message || 'error'}`);
  return { proveedor: 'dlocal', link: j.redirect_url, ref: j.id };
}

/** Consulta el estado real del pago al proveedor (nunca se confía en lo que llega en la notificación). */
export async function verificarPago({ negocio, proveedor, id }) {
  const cfg = negocio.pagos || {};
  if (proveedor === 'mercadopago') {
    const r = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${cfg.mercadopago.access_token}` },
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`Mercado Pago ${r.status}`);
    const [, codigo] = String(j.external_reference || '').split(':');
    return { codigo, estado: mapearMp(j.status), monto: j.transaction_amount, moneda: j.currency_id, ref: String(j.id) };
  }
  if (proveedor === 'dlocal') {
    const r = await fetch(`${cfg.dlocal.api_url || 'https://api.dlocalgo.com'}/v1/payments/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${cfg.dlocal.api_key}:${cfg.dlocal.secret_key}` },
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`dLocal Go ${r.status}`);
    const codigo = String(j.order_id || '').split('-').slice(-2, -1)[0];
    return { codigo, estado: mapearDlocal(j.status), monto: j.amount, moneda: j.currency, ref: String(j.id) };
  }
  throw new Error('Proveedor desconocido');
}

function mapearMp(s) {
  if (s === 'approved') return 'aprobado';
  if (['rejected', 'cancelled', 'refunded', 'charged_back'].includes(s)) return 'rechazado';
  return 'pendiente';
}

function mapearDlocal(s) {
  if (s === 'PAID') return 'aprobado';
  if (['REJECTED', 'CANCELLED', 'EXPIRED'].includes(s)) return 'rechazado';
  return 'pendiente';
}
