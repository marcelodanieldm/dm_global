/*! DM Global — botón de voz. Uso:
 * <script src="https://voz.dmglobal.tech/widget.js" data-negocio="ID" async></script>
 * Opcionales: data-color="#0f766e" data-posicion="izquierda" data-texto="Hablar con Sofía" data-contenedor="#id"
 */
(function () {
  'use strict';
  var script = document.currentScript || document.querySelector('script[data-negocio]');
  if (!script) return;
  var NEGOCIO = script.getAttribute('data-negocio');
  var BASE = new URL(script.src, location.href);
  var WS_URL = (BASE.protocol === 'https:' ? 'wss://' : 'ws://') + BASE.host + '/web/' + NEGOCIO;
  var COLOR = script.getAttribute('data-color') || '#0f766e';
  var IZQ = script.getAttribute('data-posicion') === 'izquierda';
  var TEXTOS = {
    es: { hablar: 'Hablar con el asistente', conectando: 'Conectando…', escuchando: 'Te escucho. Habla cuando quieras.', cortar: 'Terminar', mic: 'Necesito permiso para usar el micrófono.', error: 'No se pudo conectar. Prueba de nuevo.', fin: 'Conversación terminada.', pagar: 'Pagar', vos: 'Tú' },
    pt: { hablar: 'Falar com o assistente', conectando: 'Conectando…', escuchando: 'Estou ouvindo. Pode falar.', cortar: 'Encerrar', mic: 'Preciso de permissão para usar o microfone.', error: 'Não foi possível conectar. Tente de novo.', fin: 'Conversa encerrada.', pagar: 'Pagar', vos: 'Você' },
    en: { hablar: 'Talk to the assistant', conectando: 'Connecting…', escuchando: "I'm listening. Go ahead.", cortar: 'End', mic: 'I need permission to use the microphone.', error: 'Could not connect. Please try again.', fin: 'Conversation ended.', pagar: 'Pay', vos: 'You' }
  };
  function idiomaActual() {
    var l = (document.documentElement.getAttribute('lang') || navigator.language || 'es').slice(0, 2).toLowerCase();
    return TEXTOS[l] ? l : 'es';
  }
  var lang = idiomaActual();
  var T = TEXTOS[lang];
  var TEXTO_FIJO = script.getAttribute('data-texto');
  var TEXTO = TEXTO_FIJO || T.hablar;
  var COLOR_TEXTO = script.getAttribute('data-color-texto') || '#fff';
  var ALINEAR = script.getAttribute('data-alinear');

  // ---------- interfaz ----------
  var host = document.createElement('div');
  var contenedor = script.getAttribute('data-contenedor') && document.querySelector(script.getAttribute('data-contenedor'));
  (contenedor || document.body).appendChild(host);
  var raiz = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  var fijo = !contenedor;
  raiz.innerHTML =
    '<style>' +
    ':host{all:initial}' +
    '.w{' + (fijo ? 'position:fixed;bottom:20px;' + (IZQ ? 'left' : 'right') + ':20px;z-index:2147483000;' : '') + 'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;display:flex;flex-direction:column;align-items:' + (fijo ? (IZQ ? 'flex-start' : 'flex-end') : (ALINEAR === 'centro' ? 'center' : 'flex-start')) + ';gap:10px}' +
    '.b{display:flex;align-items:center;gap:10px;border:0;border-radius:999px;padding:14px 20px;background:' + COLOR + ';color:' + COLOR_TEXTO + ';font-size:15px;font-weight:600;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.18)}' +
    '.b:focus-visible{outline:3px solid #fff;outline-offset:2px}' +
    '.b svg{width:20px;height:20px;flex:none}' +
    '.b.on{background:#b91c1c}' +
    '.p{display:none;width:300px;max-width:calc(100vw - 40px);background:#fff;color:#1f2937;border-radius:14px;padding:14px 16px;box-shadow:0 10px 30px rgba(0,0,0,.2);font-size:14px;line-height:1.45}' +
    '.p.v{display:block}' +
    '.e{font-weight:600;margin-bottom:6px;display:flex;align-items:center;gap:8px}' +
    '.o{width:10px;height:10px;border-radius:50%;background:#9ca3af;flex:none}' +
    '.o.a{background:#16a34a;animation:l 1.2s infinite}' +
    '.o.h{background:' + COLOR + ';animation:l .6s infinite}' +
    '@keyframes l{50%{opacity:.35}}' +
    '.t{max-height:150px;overflow:auto;color:#4b5563;font-size:13px}' +
    '.t p{margin:4px 0}.t b{color:#111827}' +
    '.k{display:inline-block;margin-top:10px;padding:10px 14px;border-radius:8px;background:#2d4bf0;color:#fff;text-decoration:none;font-weight:600}' +
    '</style>' +
    '<div class="w"><div class="p" role="status" aria-live="polite"><div class="e"><span class="o"></span><span class="s"></span></div><div class="t"></div><div class="l"></div></div>' +
    '<button class="b" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg><span class="x"></span></button></div>';
  var $ = function (s) { return raiz.querySelector(s); };
  var boton = $('.b'), panel = $('.p'), estado = $('.s'), punto = $('.o'), trans = $('.t'), links = $('.l'), etiqueta = $('.x');
  etiqueta.textContent = TEXTO;

  function mostrar(txt, clase) {
    panel.classList.add('v');
    estado.textContent = txt;
    punto.className = 'o' + (clase ? ' ' + clase : '');
  }

  var ultimo = null, nombreAgente = 'Asistente';
  function anotar(quien, texto) {
    if (ultimo && ultimo.quien === quien) { ultimo.span.textContent += texto; }
    else {
      var p = document.createElement('p'), b = document.createElement('b'), s = document.createElement('span');
      b.textContent = (quien === 'agente' ? nombreAgente : T.vos) + ': ';
      p.appendChild(b); p.appendChild(s); s.textContent = texto; trans.appendChild(p);
      ultimo = { quien: quien, span: s };
    }
    trans.scrollTop = trans.scrollHeight;
  }

  // ---------- audio ----------
  var ws = null, ctxMic = null, ctxOut = null, stream = null, nodo = null, fuente = null;
  var proximo = 0, sonando = [], activo = false, colgarAlTerminar = false;

  var WORKLET = 'class C extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.b=new Int16Array(640);this.n=0;this.acc=0;this.cnt=0;this.pos=0}' +
    'process(i){var ch=i[0]&&i[0][0];if(!ch)return true;for(var k=0;k<ch.length;k++){this.acc+=ch[k];this.cnt++;this.pos+=1;if(this.pos>=this.r){this.pos-=this.r;var v=this.acc/this.cnt;this.acc=0;this.cnt=0;v=Math.max(-1,Math.min(1,v));this.b[this.n++]=v<0?v*32768:v*32767;' +
    'if(this.n===this.b.length){this.port.postMessage(this.b.buffer,[this.b.buffer]);this.b=new Int16Array(640);this.n=0}}}return true}}registerProcessor("captura-16k",C)';

  function reproducir(buf) {
    if (!ctxOut) return;
    var pcm = new Int16Array(buf);
    var f = new Float32Array(pcm.length);
    for (var i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
    var ab = ctxOut.createBuffer(1, f.length, 24000);
    ab.getChannelData(0).set(f);
    var src = ctxOut.createBufferSource();
    src.buffer = ab; src.connect(ctxOut.destination);
    var t = Math.max(ctxOut.currentTime + 0.03, proximo);
    src.start(t); proximo = t + ab.duration;
    sonando.push(src);
    src.onended = function () {
      sonando.splice(sonando.indexOf(src), 1);
      if (!sonando.length) { if (colgarAlTerminar) terminar(T.fin); else if (activo) mostrar(T.escuchando, 'a'); }
    };
    mostrar(T.escuchando, 'h');
  }

  function callar() {
    sonando.slice().forEach(function (s) { try { s.stop(); } catch (e) {} });
    sonando = []; proximo = 0;
  }

  async function empezar() {
    activo = true; colgarAlTerminar = false;
    boton.classList.add('on'); etiqueta.textContent = T.cortar;
    trans.innerHTML = ''; links.innerHTML = ''; ultimo = null;
    mostrar(T.conectando);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { terminar(T.mic); return; }
    try {
      ctxOut = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
      ctxMic = new (window.AudioContext || window.webkitAudioContext)();
      var url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ctxMic.audioWorklet.addModule(url);
      fuente = ctxMic.createMediaStreamSource(stream);
      nodo = new AudioWorkletNode(ctxMic, 'captura-16k');
      var silencio = ctxMic.createGain(); silencio.gain.value = 0;
      fuente.connect(nodo); nodo.connect(silencio); silencio.connect(ctxMic.destination);
    } catch (e) { terminar(T.error); return; }

    ws = new WebSocket(WS_URL);
    ws.binaryType = 'arraybuffer';
    ws.onopen = function () { ws.send(JSON.stringify({ tipo: 'hola', idioma: lang })); };
    ws.onmessage = function (ev) {
      if (typeof ev.data !== 'string') { reproducir(ev.data); return; }
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.tipo === 'listo') {
        if (m.agente) nombreAgente = m.agente;
        mostrar(T.escuchando, 'a');
        nodo.port.onmessage = function (e) { if (ws && ws.readyState === 1) ws.send(e.data); };
      } else if (m.tipo === 'interrumpido') { callar(); mostrar(T.escuchando, 'a'); }
      else if (m.tipo === 'transcripcion') anotar(m.quien, m.texto);
      else if (m.tipo === 'link' && /^https:\/\//.test(m.url)) {
        var a = document.createElement('a');
        a.className = 'k'; a.href = m.url; a.target = '_blank'; a.rel = 'noopener';
        a.textContent = m.texto || T.pagar;
        links.innerHTML = ''; links.appendChild(a);
      } else if (m.tipo === 'colgar') { colgarAlTerminar = true; if (!sonando.length) setTimeout(function () { terminar(T.fin); }, 400); }
      else if (m.tipo === 'error') terminar(m.mensaje || T.error);
      else if (m.tipo === 'fin') { colgarAlTerminar = true; if (!sonando.length) terminar(T.fin); }
    };
    ws.onerror = function () { if (activo) terminar(T.error); };
    ws.onclose = function () { if (activo && !sonando.length) terminar(T.fin); else colgarAlTerminar = true; };
  }

  function terminar(msg) {
    if (!activo && !ws) return;
    activo = false;
    boton.classList.remove('on'); etiqueta.textContent = TEXTO;
    if (ws) { try { if (ws.readyState === 1) ws.send(JSON.stringify({ tipo: 'colgar' })); ws.close(); } catch (e) {} ws = null; }
    if (nodo) { nodo.port.onmessage = null; try { nodo.disconnect(); } catch (e) {} nodo = null; }
    if (fuente) { try { fuente.disconnect(); } catch (e) {} fuente = null; }
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    callar();
    if (ctxMic) { ctxMic.close(); ctxMic = null; }
    if (ctxOut) { ctxOut.close(); ctxOut = null; }
    mostrar(msg || T.fin);
  }

  boton.addEventListener('click', function () { if (activo) terminar(T.fin); else empezar(); });
  if (window.MutationObserver) {
    new MutationObserver(function () {
      var l = idiomaActual(); if (l === lang) return;
      lang = l; T = TEXTOS[lang];
      if (!TEXTO_FIJO) TEXTO = T.hablar;
      if (!activo) etiqueta.textContent = TEXTO;
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  }
})();
