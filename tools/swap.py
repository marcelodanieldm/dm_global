#!/usr/bin/env python3
# Cambia las llamadas a Airtable por DATOS-01 (planilla de Google) en los flujos de Angie.
# Uso: swap.py export.json carpeta_salida   (no imprime claves)
import json, re, sys, os
IDS = ['y7Wg6uNuKHWqY8Ke', '6KgeRDFuoSv2Br7L', 'ZAAWePQb36655Z5Q', 'nhTcchJ5We0ZSYIk',
       'bBUCSJNoC8tt0eAk', '7OaZg7xNWUr6cnJA', 'IDlB3ydiS2p0gf86', '1kXK1hdXClidbLLc']
NUEVO = 'https://n8n.dmglobal.tech/webhook/datos?t='
PAT = [r'https://api\.airtable\.com/v0/\{\{[^}]*\}\}/', r'https://api\.airtable\.com/v0/appMXBgpLV7mM8RuM/',
       r'https://api\.airtable\.com/v0/\$\{[^}]*\}/']
wfs = {w['id']: w for w in json.load(open(sys.argv[1]))}
os.makedirs(sys.argv[2], exist_ok=True)
for i in IDS:
    w = wfs.get(i)
    if not w: print('FALTA', i); continue
    total = 0
    for n in w['nodes']:
        p = n.get('parameters', {})
        s = json.dumps(p, ensure_ascii=False)
        for pat in PAT:
            s, k = re.subn(pat, NUEVO, s); total += k
        n['parameters'] = json.loads(s)
    resto = len(re.findall(r'api\.airtable\.com', json.dumps(w)))
    json.dump([w], open(os.path.join(sys.argv[2], i + '.json'), 'w'), ensure_ascii=False)
    print(i, w.get('name','')[:40], '| cambios:', total, '| quedan airtable.com:', resto)
