#!/usr/bin/env python3
# Inventario de uso de Airtable en los workflows exportados de n8n (no imprime claves).
import json, re, sys
wfs = json.load(open(sys.argv[1]))
creds = {}
for w in wfs:
    s = json.dumps(w)
    for n in w.get('nodes', []):
        for k, v in (n.get('credentials') or {}).items():
            creds[(k, v.get('name'), v.get('id'))] = 1
    if 'airtable' not in s.lower():
        continue
    print('#WF', w['id'], '|', w['name'][:50], '| activo:', w.get('active'))
    for n in w['nodes']:
        p = n.get('parameters', {})
        js = json.dumps(p)
        if 'airtable.com' not in js:
            continue
        url = p.get('url', '')
        print('  N', n['name'], '|', n['type'].split('.')[-1], '|', p.get('method', 'GET'), '|', re.sub(r'\s+', ' ', url)[-70:])
        for q in (p.get('queryParameters') or {}).get('parameters', []):
            if q.get('name') == 'filterByFormula' or q.get('name','').startswith('sort'):
                print('     Q', q.get('name'), '=', str(q.get('value'))[:160])
        c = p.get('jsCode') or ''
        for line in c.splitlines():
            if 'airtable.com' in line or 'filterByFormula' in line:
                print('     C', line.strip()[:160])
print('#CREDS')
for (k, nm, i) in sorted(creds, key=str):
    if 'oogle' in k or 'irtable' in str(nm): print('  ', k, '|', nm, '|', i)
