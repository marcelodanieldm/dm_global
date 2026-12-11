// Acceso a Google Sheets y Google Calendar con una cuenta de servicio (gratis).
// La cuenta de servicio se crea en Google Cloud (sin facturación) y el negocio
// comparte su planilla o su calendario con el email de esa cuenta.
import crypto from 'node:crypto';
import fs from 'node:fs';

const cacheTokens = new Map();

function b64url(x) {
  return Buffer.from(x).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function cargarCuentaServicio(ref) {
  if (!ref) throw new Error('Falta la cuenta de servicio de Google');
  if (typeof ref === 'object') return ref;
  const txt = ref.trim().startsWith('{') ? ref : fs.readFileSync(ref, 'utf8');
  return JSON.parse(txt);
}

export async function tokenGoogle(cuenta, scopes) {
  const clave = cuenta.client_email + '|' + scopes.join(' ');
  const c = cacheTokens.get(clave);
  if (c && c.vence > Date.now() + 60000) return c.token;
  const ahora = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: cuenta.client_email, scope: scopes.join(' '),
    aud: 'https://oauth2.googleapis.com/token', iat: ahora, exp: ahora + 3600,
  }));
  const firma = crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(cuenta.private_key);
  const jwt = `${header}.${claim}.${b64url(firma)}`;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google no dio acceso: ${j.error_description || j.error || r.status}`);
  cacheTokens.set(clave, { token: j.access_token, vence: Date.now() + j.expires_in * 1000 });
  return j.access_token;
}

export async function googleFetch(cuenta, scopes, url, opciones = {}) {
  const token = await tokenGoogle(cuenta, scopes);
  const r = await fetch(url, {
    ...opciones,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(opciones.headers || {}) },
  });
  const texto = await r.text();
  const datos = texto ? JSON.parse(texto) : {};
  if (!r.ok) throw new Error(`Google ${r.status}: ${datos.error?.message || texto.slice(0, 200)}`);
  return datos;
}

export const SCOPE_SHEETS = ['https://www.googleapis.com/auth/spreadsheets'];
export const SCOPE_CALENDAR = ['https://www.googleapis.com/auth/calendar'];
