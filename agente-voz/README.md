# Agente de voz DM Global

Un asistente que **atiende por voz** a los clientes de un negocio de servicios (estética, consultorio, estudio, barbería, taller…), por **teléfono** o con un **botón en la página web**:

- responde consultas sobre servicios, precios, horarios y el negocio;
- ayuda a elegir el servicio adecuado;
- da turnos, los cambia y los cancela, siempre según la agenda real;
- genera el link de pago (Mercado Pago o dLocal Go) y confirma cuando se acredita;
- pasa la llamada a una persona cuando hace falta;
- habla español latinoamericano, portugués de Brasil e inglés.

Es un producto para vender a clientes: un mismo servidor atiende a muchos negocios, cada uno con su archivo de configuración.

## Cuánto cuesta hacerlo funcionar

| Parte | Costo para DM Global |
|---|---|
| La voz y la inteligencia (Gemini Live de Google) | **$0** con el plan gratuito de Google AI Studio (clave de un proyecto **sin facturación**). |
| El servidor | **$0 extra**: corre en el VPS que ya tenés, como un contenedor más (unos 75 MB de memoria en reposo; tiene un tope de 384 MB). |
| Botón de voz en la web | **$0**. |
| Agenda (planilla de Google, Google Calendar o Cal.com gratis) | **$0**. |
| Links de pago | **$0** por crearlos; Mercado Pago o dLocal cobran su comisión solo cuando el cliente paga. |
| **Número de teléfono** | **Es el único costo que no se puede evitar**: cualquier número (Twilio u otro) se paga por mes y por minuto. Lo paga el negocio cliente como parte de su plan. |
| Mandar el link de pago por SMS o WhatsApp durante una llamada | Opcional, con costo por mensaje en Twilio. Sin eso, el equipo del negocio recibe el link y se lo manda. |

**Tres condiciones del plan gratuito de Gemini que hay que conocer:**
1. Google puede usar las conversaciones para mejorar sus productos (en el plan pago no). Hay que decirlo en la política de privacidad del negocio.
2. Admite pocas conversaciones simultáneas por clave. Por eso **cada negocio cliente usa su propia clave gratuita** (se crea en 2 minutos con su cuenta de Google) y el servidor limita a 3 conversaciones a la vez por negocio (`agente.max_simultaneas`).
3. No se puede usar en servicios para menores de 18 ni para dar consejo médico (el asistente ya tiene prohibido dar diagnósticos; dar turnos en un consultorio sí se puede).

## Cómo funciona

```
Cliente que llama ──► Twilio ──┐
                               ├──► servidor del agente (VPS, voz.dmglobal.tech) ◄──► Gemini Live (escucha, piensa y habla)
Visitante de la web ──► botón ─┘          │
                                          ├── agenda: planilla de Google / Google Calendar / Cal.com
                                          ├── pagos: Mercado Pago / dLocal Go (con aviso automático de pago)
                                          ├── avisos al negocio por WhatsApp (opcional)
                                          └── eventos a n8n (opcional: CRM, Olivia, reportes)
```

La IA conversa; **los precios, los horarios libres, las reglas de cambio y los cobros los resuelve el código**, nunca la IA. Si dos personas quieren el mismo horario, el segundo recibe otras opciones.

### Reglas que ya trae
- Ofrece dos o tres horarios por vez, repartidos entre mañana y tarde.
- Respeta horario de atención, feriados, almuerzo, anticipación mínima (2 h) y máximo de días (30).
- Con varios profesionales, asigna el que esté libre (o el que pida el cliente).
- Cambios y cancelaciones hasta 12 h antes (configurable); más tarde, deriva a una persona.
- Servicios con **pago previo**: reserva el turno 60 minutos (configurable) y, si no se paga, lo libera solo.
- Un pago menor al precio no confirma el turno; un pago que llega tarde avisa al negocio.
- Nunca pide ni repite datos de tarjeta.
- En teléfono usa el número del que llama; en la web pide un teléfono.
- Cada turno tiene un código de 5 cifras, fácil de dictar.
- Las conversaciones largas se retoman solas si Google corta la conexión.
- Guarda cada llamada (transcripción y acciones) en el servidor y la manda a n8n si se configura.

## Configurar un negocio

Cada negocio es un archivo JSON (ver `clientes/demo.json`, un centro de estética de ejemplo). Lo más importante:

| Campo | Qué es |
|---|---|
| `id` | Nombre corto sin espacios (`estetica-luz`). Va en el botón y en la URL. |
| `nombre`, `rubro`, `direccion`, `info`, `preguntas_frecuentes` | Lo que el asistente sabe del negocio. |
| `pais`, `zona_horaria`, `moneda`, `idiomas` | Por ejemplo `AR`, `America/Argentina/Buenos_Aires`, `ARS`, `["es","pt","en"]`. |
| `agente` | `nombre` (Sofía), `voz` (Kore u otra de Google), `trato` (tú/vos/usted), `saludo`, `max_minutos`, `max_simultaneas`. |
| `horarios`, `feriados` | Días y franjas de atención (`"lun": [["09:00","13:00"],["14:00","19:00"]]`). |
| `profesionales` | Quién hace qué servicio; horarios propios y calendario propio si hace falta. |
| `servicios` | `id`, `nombre`, `descripcion`, `duracion_min`, `precio`, `moneda`, `pago_previo`. |
| `reglas` | Intervalo entre turnos, anticipación, plazo para cambios, minutos de reserva sin pago, políticas de cancelación y reembolso. |
| `agenda` | Dónde están los turnos (ver abajo). |
| `pagos` | `mercadopago.access_token` y/o `dlocal.api_key` + `dlocal.secret_key`. |
| `telefono.numero` | El número de Twilio del negocio (para reconocerlo cuando llaman). |
| `mensajes` | Twilio del negocio: `canal_link` (`ninguno`, `sms` o `whatsapp`), `whatsapp_desde`, `plantilla_link_pago`, `aviso_negocio_whatsapp`. |
| `derivacion` | `telefono` al que se pasa la llamada (en horario de atención) y `mensaje` si no se puede pasar. |
| `web.origenes_permitidos` | Las páginas donde se permite el botón (evita que otros usen la clave del negocio). |
| `gemini.api_key` | La clave gratuita del negocio (si no, usa la general del servidor). |
| `n8n.eventos_url` | Webhook de n8n que recibe turnos, pagos, derivaciones y llamadas. |

Para no dejar claves escritas en el archivo se puede poner `"${NOMBRE_VARIABLE}"` y cargarla como variable del servidor.

### Agenda, a elegir
- **Planilla de Google** (`"tipo": "planilla"`): pestaña **Turnos** con columnas Codigo, Estado, Servicio, Profesional, Fecha, Hora, Duracion (min), Cliente, Telefono, Email, Pago, Monto, Moneda, Link de pago, Origen, Creado, Notas (la cabecera se crea sola). Lo que el negocio cargue a mano también bloquea el horario. Opcional: pestaña **Servicios** (ID, Servicio, Descripcion, Duracion (min), Precio, Moneda, Pago previo, Activo) con `"servicios_desde_planilla": true`, así el negocio cambia precios sin tocar nada más. Se comparte la planilla, como editor, con el email de la cuenta de servicio de Google.
- **Google Calendar** (`"tipo": "google_calendar"`): `calendario_id` general o uno por profesional. Cualquier evento ocupado bloquea el horario. Se comparte el calendario con la cuenta de servicio ("Hacer cambios en eventos").
- **Cal.com** (`"tipo": "calcom"`): `api_key` y en cada servicio su `cal_event_type_id`. Cal.com calcula la disponibilidad.

La **cuenta de servicio de Google** es gratis: Google Cloud → nuevo proyecto (sin facturación) → habilitar Sheets API y Calendar API → Credenciales → Cuenta de servicio → Claves → JSON. Ese JSON va en `agenda.cuenta_servicio` (o en la variable `GOOGLE_CUENTA_SERVICIO`).

### Teléfono (Twilio)
En el número de Twilio → *A call comes in* → Webhook `https://voz.dmglobal.tech/twilio/voz?negocio=ID`, método POST. Listo. Las llamadas que lleguen con todas las líneas ocupadas escuchan un mensaje para volver a llamar.

### Botón en la web
Pegar antes de `</body>`:
```html
<script src="https://voz.dmglobal.tech/widget.js" data-negocio="ID" async></script>
```
Opcionales: `data-color="#0f766e"`, `data-posicion="izquierda"`, `data-texto="Hablar con Sofía"`, `data-contenedor="#mi-div"` (para ponerlo dentro de la página en vez de flotante). Página de prueba de cada negocio: `https://voz.dmglobal.tech/demo/ID`.

### Pagos
Los avisos de pago de Mercado Pago y dLocal Go llegan solos a `https://voz.dmglobal.tech/pagos/mp/ID` y `/pagos/dlocal/ID` (el servidor los pone en cada link). Cada aviso se verifica consultando al proveedor antes de confirmar el turno.

## Alta de clientes (formulario de Olivia)

Cómo entra un cliente nuevo:

1. **Angie** cierra la venta, deriva al equipo para el link de pago y le pasa al cliente el formulario de alta, prellenado con lo que ya sabe: `https://voz.dmglobal.tech/alta?plan=voz_web|voz_total&nombre=&email=&whatsapp=&negocio=&pais=AR|BR|…&lang=es|pt|en`. Si al cliente se le complica, Angie le pide los datos en el chat y los deriva al equipo.
2. **El cliente completa el formulario** (español, portugués o inglés): plan, contacto, negocio, nombre y voz del asistente, horarios, servicios con precio y duración, profesionales, reglas, agenda, cobros por adelantado, teléfono y su clave gratuita de Gemini. Las claves van solo ahí, nunca por chat.
3. **Queda en modo prueba**: el asistente se crea al instante pero solo funciona en `https://voz.dmglobal.tech/demo/ID` (el botón no anda en otras webs y el teléfono queda cortado). El cliente recibe un email de Olivia con ese link.
4. **El equipo recibe un email** en hola@dmglobal.tech con el resumen, lo que queda por hacer a mano (conectar Google Calendar, planilla o Cal.com; número de Twilio en Voz Total) y un **link de aprobación de un clic** (`/alta/aprobar/CLAVE`). Al aprobar, el asistente queda activo y el cliente recibe por email el código del botón para su web.
5. **Olivia** (OPS-01) conoce este procedimiento: si faltan datos, se los pide al cliente por email o le pide a Angie que se los pida en su chat.

Los emails salen desde hola@dmglobal.tech firmados por Olivia, a través del flujo **VOZ-02 · Emails de Olivia** de n8n (webhook `voz-avisos`, usa la credencial SMTP de Hostinger que ya existía). Para no dejar un relevo de correo abierto ni guardar claves en n8n, el servidor solo le manda a n8n un código de un solo uso; n8n busca el email en `https://voz.dmglobal.tech/correo/CODIGO` (dirección fija) y lo envía. El código vence a los 15 minutos. El archivo del flujo está en `n8n/VOZ-02-emails-olivia.json`.

El formulario tiene límite de 5 envíos por hora por visitante y una trampa para robots.

### Administración

El servidor tiene una puerta de administración protegida con la clave `ADMIN_TOKEN`:

| Acción | Pedido |
|---|---|
| Ver las altas recibidas, con su link de aprobación | `GET /admin/clientes/altas` |
| Dar de alta o actualizar un negocio | `PUT /admin/clientes/ID` con el JSON del negocio |
| Ver la lista | `GET /admin/clientes` |
| Ver uno (las claves salen tapadas) | `GET /admin/clientes/ID` |
| Pausar (baja) | `DELETE /admin/clientes/ID` (los turnos y llamadas quedan guardados) |

Siempre con el encabezado `Authorization: Bearer ADMIN_TOKEN`. La respuesta del alta trae el código del botón, la página de prueba y la URL para Twilio.

## Instalación en el VPS

Se despliega como un proyecto más del Docker Manager, detrás del Traefik que ya está funcionando (certificado HTTPS automático):
1. Registro DNS `A` de `voz.dmglobal.tech` → `179.236.84.75`.
2. Proyecto `dmglobal-voz` con `docker-compose.yml` y las variables de `.env.ejemplo` (el código se baja de la rama `agente-voz` del repo `dm_global`). Para actualizar: subir los cambios a esa rama y reiniciar el proyecto.
3. Comprobar `https://voz.dmglobal.tech/salud` y probar `https://voz.dmglobal.tech/demo/demo`.

También se puede construir con el `Dockerfile` incluido.

## Pruebas hechas

- 24 pruebas automáticas (`npm test`), entre ellas el alta completa (formulario, modo prueba, aprobación y emails): horarios y feriados, doble reserva, profesionales, teléfonos dictados de distintas formas, pago previo con Mercado Pago, pago parcial, liberación de turnos impagos, reprogramación y cancelación con plazos, planilla de Google, conversión de audio del teléfono, firma de seguridad de Twilio (comparada con la librería oficial), llamada telefónica completa, botón web, sitios no autorizados y administración.
- El botón probado en Chrome con micrófono simulado: captura la voz, reproduce la respuesta, muestra la conversación y el botón de pago.
- **Probado en producción con Gemini real** (11/12/2026, voz.dmglobal.tech): una clienta simulada con voz generada pidió precio de la limpieza facial y turno el martes a la tarde; Sofía dio el precio y dos horarios, reservó con nombre y teléfono dictados y dio el código; después lo pasó al miércoles a la mañana, reservó un peeling (servicio con pago previo), lo canceló a pedido y cortó sola al despedirse.

## Página de promoción

- **https://voz.dmglobal.tech** (raíz del mismo servidor): página en español, inglés y portugués con la estética de dmglobal.tech. Incluye qué hace, la demo en vivo de Sofía, cómo funciona, quién acompaña (Angie y Olivia), para qué negocios, precios y preguntas frecuentes.
- Idioma: `?lang=es|en|pt`, después lo último elegido y, si no, el del navegador. Moneda: según la zona horaria del visitante (Argentina → ARS, Brasil → BRL, resto → USD), con selector manual.
- Precios publicados: **Voz Web** USD 190 · $ 309.000 · R$ 990 de implementación y USD 39 · $ 64.900 · R$ 199 al mes; **Voz Total** USD 390 · $ 639.000 · R$ 1.990 y USD 79 · $ 128.900 · R$ 399 al mes (número y minutos de Twilio aparte). Lanzamiento: 50% en la implementación y primer mes sin cargo para los primeros 10 negocios. Garantía de 30 días.
- Contacto: chat con Angie dentro de la página (el servidor lo pasa a `n8n.dmglobal.tech/webhook/ventas-agente` por la ruta `/angie`, porque ese webhook solo acepta navegadores desde dmglobal.tech) y email a hola@dmglobal.tech, que también responde Angie. El primer mensaje del chat lleva la marca "[Desde la página del agente de voz…]" para que Angie sepa de dónde viene.
- Ojo: para n8n todos los mensajes de esta página llegan desde la IP del servidor, así que el límite por IP de Angie se comparte entre visitantes (el servidor ya limita a 25 mensajes cada 10 minutos por visitante).
- Archivo: `public/promo.html`. Si se cambian precios, hay que cambiarlos en la página (`PRECIOS` y textos) y en Angie.

## Estado de la instalación (11/12/2026)

- En marcha en **https://voz.dmglobal.tech** (proyecto `dmglobal-voz` del Docker Manager, detrás de Traefik con HTTPS). Prueba: https://voz.dmglobal.tech/demo/demo
- Código: rama `agente-voz` del repo `dm_global` (carpeta `agente-voz`). Cada reinicio del proyecto baja la última versión de esa rama.
- Clave de Gemini: la del proyecto **Automatizaciones** de Google AI Studio, que está en el plan gratuito. No usar la de DM Agentic: ese proyecto tiene facturación activa.
- `ADMIN_TOKEN` (para que Olivia dé de alta clientes): está en las variables del proyecto `dmglobal-voz` en el Docker Manager.
- La conexión con Gemini se hace directa por WebSocket, sin la librería de Google: la versión 3.9 de esa librería arma mal la dirección y Gemini responde 404.
- El demo no tiene token de Mercado Pago: en los servicios con pago previo dice que el link se envía después. Para probar el cobro, cargar `MP_ACCESS_TOKEN_DEMO` en las variables del proyecto.
- Alta probada en producción (11/12/2026): formulario → negocio en modo prueba → emails de Olivia por VOZ-02 (ejecuciones correctas) → aprobación con un clic. Los dos negocios de prueba quedaron pausados.
- Angie (VENTAS-01) y Olivia (OPS-01) ya tienen el procedimiento de alta en sus instrucciones (versiones publicadas "Alta agente de voz"). Probado: Angie pasa el formulario prellenado con los datos del cliente.
- Sigue siendo manual: el link de pago de los planes de voz (lo manda el equipo; VENTAS-05 no tiene cobro automático para estos planes), conectar Google Calendar, planilla o Cal.com (compartir con la cuenta de servicio) y el número de Twilio apuntando a `https://voz.dmglobal.tech/twilio/voz?negocio=ID`.

## Archivos

- `src/server.js` — servidor: web, teléfono, pagos, administración.
- `src/sesion.js` — conversación con Gemini Live (conexión directa por WebSocket).
- `src/herramientas.js` — lo que el asistente puede hacer (turnos, pagos, derivación).
- `src/prompt.js` — instrucciones del asistente.
- `src/agenda/` — planilla, Google Calendar, Cal.com y cálculo de horarios libres.
- `src/pagos/` — Mercado Pago y dLocal Go.
- `src/audio.js` — conversión de audio del teléfono.
- `public/widget.js` — botón de voz para la web; `public/demo.html` — página de prueba.
- `src/alta.js` — formulario de alta: arma el negocio, solicitudes, aprobación y textos de los emails.
- `src/avisos.js` — emails (vía VOZ-02 de n8n) y avisos por WhatsApp.
- `public/alta.html` — formulario de alta en tres idiomas; `public/promo.html` — página de promoción.
- `n8n/VOZ-02-emails-olivia.json` — flujo de n8n que envía los emails.
- `clientes/demo.json` — negocio de ejemplo.
