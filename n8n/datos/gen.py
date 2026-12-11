import json, uuid
SHEET = '1xxGxvh1IR4YEfdwJd0w8wVo7Gf_8jxK6XF3TgCEcoak'
GCRED = {'googleSheetsOAuth2Api': {'id': 'U0ERSj2jXzDdbWkk', 'name': 'Google Sheets account'}}
ACRED = {'httpHeaderAuth': {'id': 'sAUN3rEPwQulSdL1', 'name': 'Airtable Token'}}
formula = open('formula.js').read().replace('module.exports = { evaluar };', '')
prep = open('preparar.js').read()
res = open('resolver.js').read().replace('//__FORMULA__', formula)
nodes, conns = [], {}
def add(name, typ, ver, params, pos, **kw):
    n = {'parameters': params, 'id': str(uuid.uuid4()), 'name': name, 'type': typ, 'typeVersion': ver, 'position': pos}
    n.update(kw); nodes.append(n); return name
def link(a, b, out=0):
    conns.setdefault(a, {'main': []})
    while len(conns[a]['main']) <= out: conns[a]['main'].append([])
    conns[a]['main'][out].append({'node': b, 'type': 'main', 'index': 0})
add('Nota', 'n8n-nodes-base.stickyNote', 1, {'content': '## DATOS · Tablas de Angie en Google Sheets\nReemplaza a Airtable con la misma forma de pedido y respuesta.\nURL: https://n8n.dmglobal.tech/webhook/datos?t=Tabla[/recId] (GET buscar, POST crear, PATCH actualizar/upsert).\nProtegido con la credencial "Airtable Token" (el mismo encabezado que ya mandan los flujos).\nPlanilla: "DM Global — Datos de Angie (ventas)" en la carpeta DM Global.', 'height': 260, 'width': 520}, [-200, -260])
for k, m in enumerate(['GET', 'POST', 'PATCH']):
    add(f'{m} datos', 'n8n-nodes-base.webhook', 2, {'httpMethod': m, 'path': 'datos', 'authentication': 'headerAuth', 'responseMode': 'responseNode', 'options': {}},
        [0, k * 160], webhookId=str(uuid.uuid4()), credentials=ACRED)
    link(f'{m} datos', 'Preparar')
add('Preparar', 'n8n-nodes-base.code', 2, {'jsCode': prep}, [240, 160])
add('¿Pedido válido?', 'n8n-nodes-base.if', 2, {'conditions': {'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'loose', 'version': 1},
    'conditions': [{'id': str(uuid.uuid4()), 'leftValue': '={{ $json.ok }}', 'rightValue': '', 'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}], 'combinator': 'and'}, 'options': {}}, [460, 160])
link('Preparar', '¿Pedido válido?')
def http(name, method, url, pos, body=None, qs=None):
    p = {'method': method, 'url': url, 'authentication': 'predefinedCredentialType', 'nodeCredentialType': 'googleSheetsOAuth2Api', 'options': {}}
    if qs: p['sendQuery'] = True; p['queryParameters'] = {'parameters': [{'name': a, 'value': b} for a, b in qs]}
    if body: p['sendBody'] = True; p['specifyBody'] = 'json'; p['jsonBody'] = body
    return add(name, 'n8n-nodes-base.httpRequest', 4.2, p, pos, credentials=GCRED, retryOnFail=True, maxTries=3, waitBetweenTries=2000)
http('Leer hoja', 'GET', f"=https://sheets.googleapis.com/v4/spreadsheets/{SHEET}/values/{{{{ encodeURIComponent($json.rango) }}}}", [680, 80],
     qs=[('valueRenderOption', 'UNFORMATTED_VALUE'), ('dateTimeRenderOption', 'FORMATTED_STRING')])
link('¿Pedido válido?', 'Leer hoja', 0)
add('Resolver', 'n8n-nodes-base.code', 2, {'jsCode': res}, [900, 80])
link('Leer hoja', 'Resolver')
def iff(name, expr, pos):
    return add(name, 'n8n-nodes-base.if', 2, {'conditions': {'options': {'caseSensitive': True, 'leftValue': '', 'typeValidation': 'loose', 'version': 1},
        'conditions': [{'id': str(uuid.uuid4()), 'leftValue': expr, 'rightValue': '', 'operator': {'type': 'boolean', 'operation': 'true', 'singleValue': True}}], 'combinator': 'and'}, 'options': {}}, pos)
iff('¿Actualizar celdas?', "={{ $json.hayUpdates }}", [1120, 80])
link('Resolver', '¿Actualizar celdas?')
http('Actualizar celdas', 'POST', f"https://sheets.googleapis.com/v4/spreadsheets/{SHEET}/values:batchUpdate", [1340, 0], body="={{ JSON.stringify($('Resolver').first().json.batch) }}")
link('¿Actualizar celdas?', 'Actualizar celdas', 0)
iff('¿Agregar filas?', "={{ $('Resolver').first().json.hayAppends }}", [1560, 80])
link('Actualizar celdas', '¿Agregar filas?'); link('¿Actualizar celdas?', '¿Agregar filas?', 1)
http('Agregar filas', 'POST', f"=https://sheets.googleapis.com/v4/spreadsheets/{SHEET}/values/{{{{ encodeURIComponent($('Resolver').first().json.rangoAppend) }}}}:append", [1780, 0],
     body="={{ JSON.stringify($('Resolver').first().json.append) }}", qs=[('valueInputOption', 'RAW'), ('insertDataOption', 'INSERT_ROWS')])
link('¿Agregar filas?', 'Agregar filas', 0)
add('Responder', 'n8n-nodes-base.respondToWebhook', 1.1, {'respondWith': 'json', 'responseBody': "={{ JSON.stringify($('Resolver').first().json.respuesta) }}",
    'options': {'responseCode': "={{ $('Resolver').first().json.status }}"}}, [2000, 80])
link('Agregar filas', 'Responder'); link('¿Agregar filas?', 'Responder', 1)
add('Responder error', 'n8n-nodes-base.respondToWebhook', 1.1, {'respondWith': 'json', 'responseBody': "={{ JSON.stringify($json.error) }}", 'options': {'responseCode': 404}}, [680, 280])
link('¿Pedido válido?', 'Responder error', 1)
# Migración desde Airtable (una vez, a mano)
add('Migrar desde Airtable (a mano)', 'n8n-nodes-base.manualTrigger', 1, {}, [0, 600])
add('Tablas a migrar', 'n8n-nodes-base.code', 2, {'jsCode': "return ['Leads','Suscripciones','Pagos','Catalogo','Cambios','Reclamos'].map(t => ({ json: { tabla: t } }));"}, [240, 600])
link('Migrar desde Airtable (a mano)', 'Tablas a migrar')
add('Leer Airtable', 'n8n-nodes-base.httpRequest', 4.2, {'method': 'GET', 'url': "=https://api.airtable.com/v0/appMXBgpLV7mM8RuM/{{ encodeURIComponent($json.tabla) }}",
    'authentication': 'genericCredentialType', 'genericAuthType': 'httpHeaderAuth', 'sendQuery': True, 'queryParameters': {'parameters': [{'name': 'pageSize', 'value': '100'}]},
    'options': {}},
    [460, 600], credentials=ACRED)
link('Tablas a migrar', 'Leer Airtable')
add('Armar filas', 'n8n-nodes-base.code', 2, {'jsCode': r"""// Junta las páginas por tabla y arma las filas con el encabezado de la hoja (no borra nada: agrega al final).
const H = {
  Leads: ['id','creado','ContactoId','Nombre','Empresa','Rubro','Ciudad','Email','Telefono','OptInWhatsApp','Canal','Origen','Etapa','Score','Necesidad','Presupuesto','Resumen','Notas','Historial','UltimoMensaje','ProximoSeguimiento','Seguimientos','Pais','Idioma','AccionPendiente'],
  Suscripciones: ['id','creado','ContactoId','ClienteId','Nombre','Empresa','Telefono','Email','Pais','Moneda','Idioma','Plan','Flujos','FlujosPausados','Estado','Promo','FechaAlta','ProximoCobro','MontoMensual','Proveedor','N8nUrl','Notas','RazonSocial','IdFiscal','FechaBaja','MotivoBaja','NPS','NPSComentario','NPSFecha'],
  Pagos: ['id','creado','Referencia','ContactoId','ClienteId','Nombre','Telefono','Email','Concepto','Plan','Periodo','Monto','Moneda','Proveedor','Estado','Link','IdExterno','FechaPago','Vence','Detalle'],
  Catalogo: ['id','creado','Codigo','Slug','Producto','Rubro','Categoria','Nombre','Descripcion','Requisitos','Esencial','Disponible','N8nNombre'],
  Cambios: ['id','creado','Fecha','ContactoId','ClienteId','Accion','Flujo','Resultado','Detalle','Origen'],
  Reclamos: ['id','creado','Ticket','ContactoId','ClienteId','Nombre','Telefono','Canal','EsCliente','Categoria','Prioridad','Flujo','Descripcion','Estado','VenceSLA','Respuesta','FechaResuelto'],
};
const tablas = $('Tablas a migrar').all().map(i => i.json.tabla);
// Una respuesta por tabla, en el mismo orden (cada tabla tiene menos de 100 registros)
const acum = {};
$input.all().forEach((p, k) => { acum[tablas[k]] = p.json.records || []; });
const out = [];
for (const t of Object.keys(acum)) {
  const h = H[t]; if (!h || !acum[t].length) continue;
  const cod = v => v === null || v === undefined ? '' : (typeof v === 'object' ? JSON.stringify(v) : v);
  const values = acum[t].map(r => h.map(c => c === 'id' ? r.id : c === 'creado' ? (r.createdTime || '') : cod((r.fields || {})[c])));
  out.push({ json: { tabla: t, cantidad: values.length, body: { values } } });
}
return out.length ? out : [{ json: { tabla: null, cantidad: 0 } }];"""}, [680, 600])
link('Leer Airtable', 'Armar filas')
http('Guardar en la hoja', 'POST', f"=https://sheets.googleapis.com/v4/spreadsheets/{SHEET}/values/{{{{ encodeURIComponent(\"'\" + $json.tabla + \"'!A1\") }}}}:append", [900, 600],
     body='={{ JSON.stringify($json.body) }}', qs=[('valueInputOption', 'RAW'), ('insertDataOption', 'INSERT_ROWS')])
link('Armar filas', 'Guardar en la hoja')
wf = {'name': 'DATOS-01 · Tablas de Angie en Google Sheets (reemplazo de Airtable)', 'nodes': nodes, 'connections': conns, 'settings': {'executionOrder': 'v1', 'saveDataSuccessExecution': 'none'}}
json.dump(wf, open('DATOS-01.json', 'w'), ensure_ascii=False, indent=1)
print(len(nodes), 'nodos')
