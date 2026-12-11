// Conversión de audio entre el teléfono (Twilio: mu-law 8 kHz) y Gemini Live
// (entrada PCM 16 bits 16 kHz, salida PCM 16 bits 24 kHz). Todo little-endian.

const DECODE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  DECODE[i] = sign ? -sample : sample;
}

function linearAMulaw(sample) {
  const BIAS = 0x84;
  const CLIP = 32635;
  let sign = (sample >> 8) & 0x80;
  if (sign) sample = -sample;
  if (sample > CLIP) sample = CLIP;
  sample += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (sample & mask) === 0 && exponent > 0; exponent--, mask >>= 1);
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

/** Buffer mu-law → Int16Array */
export function mulawAPcm(buf) {
  const out = new Int16Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = DECODE[buf[i]];
  return out;
}

/** Int16Array → Buffer mu-law */
export function pcmAMulaw(pcm) {
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = linearAMulaw(pcm[i]);
  return out;
}

/** Remuestreo lineal genérico (con promedio al bajar la frecuencia, para evitar aliasing grueso). */
export function remuestrear(pcm, desde, hasta) {
  if (desde === hasta) return pcm;
  const ratio = desde / hasta;
  const n = Math.floor(pcm.length / ratio);
  const out = new Int16Array(n);
  if (ratio > 1) {
    for (let i = 0; i < n; i++) {
      const ini = i * ratio;
      const fin = Math.min(pcm.length, ini + ratio);
      let suma = 0, cant = 0;
      for (let j = Math.floor(ini); j < fin; j++) { suma += pcm[j]; cant++; }
      out[i] = cant ? Math.round(suma / cant) : 0;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const frac = pos - j;
      const a = pcm[j];
      const b = j + 1 < pcm.length ? pcm[j + 1] : a;
      out[i] = Math.round(a + (b - a) * frac);
    }
  }
  return out;
}

export function pcmABuffer(pcm) {
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
}

export function bufferAPcm(buf) {
  const copia = Buffer.from(buf); // alineado
  return new Int16Array(copia.buffer, copia.byteOffset, Math.floor(copia.byteLength / 2));
}

/** Teléfono → Gemini: base64 mu-law 8k → base64 PCM 16k */
export function telefonoAGemini(b64) {
  return pcmABuffer(remuestrear(mulawAPcm(Buffer.from(b64, 'base64')), 8000, 16000)).toString('base64');
}

/** Gemini → teléfono: base64 PCM 24k → base64 mu-law 8k */
export function geminiATelefono(b64) {
  return pcmAMulaw(remuestrear(bufferAPcm(Buffer.from(b64, 'base64')), 24000, 8000)).toString('base64');
}
