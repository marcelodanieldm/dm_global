#!/bin/sh
# Publica terminos.html, el link en el pie (es/en/pt) y el saludo nuevo del chat. Hace copias antes de tocar.
set -e
cd "${WEB_DIR:-/usr/share/nginx/html}"
B="$1"
[ -f index.html.bak-terminos ] || cp index.html index.html.bak-terminos
[ -f angie-chat.js.bak-saludo ] || cp angie-chat.js angie-chat.js.bak-saludo
wget -qO terminos.html.new "$B/terminos.html" && mv terminos.html.new terminos.html
wget -qO angie-chat.js.new "$B/angie-chat.js" && mv angie-chat.js.new angie-chat.js
grep -q 'href="/terminos.html"' index.html || sed -i 's#<a class="underline" href="/privacidad.html" data-i18n="ft.priv">Política de privacidad</a>#& · <a class="underline" href="/terminos.html" data-i18n="ft.terms">Términos y reembolsos</a>#' index.html
grep -q '"ft.terms":' index.html || sed -i \
  -e '/"ft.priv": "Política de privacidad",/a\  "ft.terms": "Términos y reembolsos",' \
  -e '/"ft.priv": "Privacy policy",/a\  "ft.terms": "Terms and refunds",' \
  -e '/"ft.priv": "Política de privacidade",/a\  "ft.terms": "Termos e reembolsos",' index.html
echo "links: $(grep -c 'terminos.html' index.html) · claves: $(grep -c '"ft.terms":' index.html) · terminos: $(wc -c < terminos.html) bytes · saludo: $(grep -c 'perfiles IT' angie-chat.js)"
