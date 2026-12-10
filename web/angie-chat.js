/* Angie · DM Global — chat de ventas. Se carga con <script src="/angie-chat.js" defer></script> */
(function(){
  if (document.getElementById('dmv-chat')) return;
  var st=document.createElement('style'); st.textContent="\n  #dmv-chat{--azul:#2d4bf0;--verde:#35c79c;--osc:#1b1f3b;position:fixed;right:20px;bottom:20px;z-index:99999;font-family:system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif}\n  #dmv-abrir{width:60px;height:60px;border-radius:50%;border:0;background:var(--azul);color:#fff;font-size:26px;cursor:pointer;box-shadow:0 6px 20px rgba(27,31,59,.3)}\n  #dmv-panel{position:absolute;right:0;bottom:74px;width:min(360px,calc(100vw - 40px));height:min(520px,calc(100vh - 120px));background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(27,31,59,.25);display:flex;flex-direction:column;overflow:hidden}\n  #dmv-panel[hidden]{display:none}\n  #dmv-panel header{background:var(--osc);color:#fff;padding:12px 14px;display:flex;justify-content:space-between;align-items:center}\n  #dmv-panel header small{display:block;opacity:.75;font-size:12px}\n  #dmv-cerrar{background:none;border:0;color:#fff;font-size:24px;cursor:pointer}\n  #dmv-msgs{flex:1;overflow-y:auto;padding:12px;background:#f5f6fb;display:flex;flex-direction:column;gap:8px}\n  .dmv-m{max-width:82%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.4;white-space:pre-wrap;word-wrap:break-word}\n  .dmv-a{background:#fff;color:var(--osc);align-self:flex-start;border-bottom-left-radius:4px}\n  .dmv-u{background:var(--azul);color:#fff;align-self:flex-end;border-bottom-right-radius:4px}\n  .dmv-m a{color:inherit;text-decoration:underline}\n  #dmv-form{display:flex;border-top:1px solid #e4e6f0}\n  #dmv-input{flex:1;border:0;padding:14px;font-size:15px;outline:none}\n  #dmv-form button{border:0;background:var(--verde);color:#fff;width:52px;font-size:18px;cursor:pointer}\n  #dmv-form button:disabled{opacity:.5}\n"; document.head.appendChild(st);
  var w=document.createElement('div'); w.innerHTML="<div id=\"dmv-chat\" aria-live=\"polite\">\n  <button id=\"dmv-abrir\" aria-label=\"Abrir chat de ventas\">\ud83d\udcac</button>\n  <section id=\"dmv-panel\" hidden>\n    <header>\n      <div><strong>Angie \u00b7 DM Global</strong><small>Asistente virtual \u00b7 responde al instante</small></div>\n      <button id=\"dmv-cerrar\" aria-label=\"Cerrar chat\">\u00d7</button>\n    </header>\n    <div id=\"dmv-msgs\"></div>\n    <form id=\"dmv-form\">\n      <input id=\"dmv-input\" type=\"text\" maxlength=\"1000\" autocomplete=\"off\" placeholder=\"Escrib\u00ed tu consulta\u2026\" aria-label=\"Mensaje\" />\n      <button type=\"submit\" aria-label=\"Enviar\">\u27a4</button>\n    </form>\n  </section>\n</div>\n"; document.body.appendChild(w.firstElementChild);
})();

(function () {
  var WEBHOOK_URL = 'https://n8n.dmglobal.tech/webhook/ventas-agente'; // <-- REEMPLAZAR
  // Idioma del navegador: español (Latam), portugués de Brasil o inglés
  var nav = (document.documentElement.lang || navigator.language || 'es').toLowerCase();
  var IDIOMA = nav.indexOf('pt') === 0 ? 'pt' : nav.indexOf('en') === 0 ? 'en' : 'es';
  var T = {
    es: { hola: '¡Hola! Soy Angie, de DM Global. Te ayudo con selección de perfiles IT, cursos de soft skills, automatización de procesos con IA y desarrollos a medida. ¿Qué estás buscando?',
          sub: 'Asistente virtual · responde al instante', ph: 'Escribe tu consulta…', esc: 'Escribiendo…',
          err: 'No pude conectarme. Escríbenos a hola@dmglobal.tech', fb: 'Gracias, te respondemos a la brevedad.' },
    pt: { hola: 'Olá! Sou a Angie, da DM Global. Ajudo com seleção de perfis de TI, cursos de soft skills, automação de processos com IA e projetos sob medida. O que você está procurando?',
          sub: 'Assistente virtual · responde na hora', ph: 'Escreva sua mensagem…', esc: 'Digitando…',
          err: 'Não consegui conectar. Escreva para hola@dmglobal.tech', fb: 'Obrigado, respondemos em breve.' },
    en: { hola: "Hi! I'm Angie from DM Global. I can help with IT recruiting, soft-skills courses, AI process automation and custom projects. What are you looking for?",
          sub: 'Virtual assistant · replies instantly', ph: 'Type your message…', esc: 'Typing…',
          err: "I couldn't connect. Email us at hola@dmglobal.tech", fb: "Thanks, we'll get back to you shortly." }
  }[IDIOMA];
  var BIENVENIDA = T.hola;

  var $ = function (id) { return document.getElementById(id); };
  document.querySelector('#dmv-panel header small').textContent = T.sub;
  $('dmv-input').placeholder = T.ph;
  var sessionId;
  try { sessionId = localStorage.getItem('dmv_session'); } catch (e) {}
  if (!sessionId) {
    sessionId = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try { localStorage.setItem('dmv_session', sessionId); } catch (e) {}
  }

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function linkify(t) { return esc(t).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>'); }
  function agregar(texto, quien) {
    var d = document.createElement('div');
    d.className = 'dmv-m ' + (quien === 'u' ? 'dmv-u' : 'dmv-a');
    d.innerHTML = linkify(texto);
    $('dmv-msgs').appendChild(d);
    $('dmv-msgs').scrollTop = $('dmv-msgs').scrollHeight;
    return d;
  }

  var abierto = false;
  $('dmv-abrir').onclick = function () {
    $('dmv-panel').hidden = abierto; abierto = !abierto;
    if (abierto && !$('dmv-msgs').children.length) agregar(BIENVENIDA, 'a');
    if (abierto) $('dmv-input').focus();
  };
  $('dmv-cerrar').onclick = function () { $('dmv-panel').hidden = true; abierto = false; };

  $('dmv-form').onsubmit = function (ev) {
    ev.preventDefault();
    var txt = $('dmv-input').value.trim();
    if (!txt) return;
    agregar(txt, 'u');
    $('dmv-input').value = '';
    var boton = $('dmv-form').querySelector('button');
    boton.disabled = true;
    var escribiendo = agregar(T.esc, 'a');
    // form-urlencoded: evita el preflight CORS
    var datos = new URLSearchParams({ canal: 'web', sessionId: sessionId, mensaje: txt, idioma: IDIOMA });
    fetch(WEBHOOK_URL, { method: 'POST', body: datos })
      .then(function (r) { return r.json(); })
      .then(function (j) { escribiendo.innerHTML = linkify(j.reply || T.fb); })
      .catch(function () { escribiendo.innerHTML = linkify(T.err); })
      .finally(function () { boton.disabled = false; $('dmv-input').focus(); });
  };
})();

/* Integración con dmglobal.tech: los botones de chat del sitio abren a Angie y el asistente anterior queda oculto */
(function () {
  var viejo = document.getElementById('chat');
  if (!viejo && !document.getElementById('chatToggle')) return;   // página sin el asistente anterior: se usa la burbuja de Angie
  var st = document.createElement('style');
  st.textContent = 'section#chat{display:none!important}#dmv-abrir{display:none!important}#dmv-chat{bottom:20px}#dmv-panel{bottom:64px}';
  document.head.appendChild(st);
  function abrirAngie() {
    var p = document.getElementById('dmv-panel');
    if (p && p.hidden) document.getElementById('dmv-abrir').click();
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('button, a');
    if (!b || b.closest('#dmv-chat')) return;
    var t = (b.textContent || '') + ' ' + (b.id || '');
    if (b.id === 'chatToggle' || /chat|conversa/i.test(t)) {
      if (/campus/i.test(t)) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      abrirAngie();
    }
  }, true);
})();
