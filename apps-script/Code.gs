/**
 * Orden de pedido de Ayvú — web app de Google Apps Script.
 * Corre con la cuenta de quien la publica y solo la abren cuentas @ayvu.com.ar.
 *  - datos(): stock y precios (data.json de la app) + clientes de SYNAgro (BigQuery, privado).
 *  - enviarPedido(): numera el pedido, manda el flyer por mail a logística y lo anota en la planilla.
 * Cómo instalarla: ver LEEME.md.
 */

// ===== Configuración =====
const LOGISTICA = ['mgadea@ayvu.com.ar', 'rgaina@ayvu.com.ar'];  // mails de logística que reciben cada pedido
const COPIA = [];                     // mails que reciben copia de todos los pedidos (opcional)
const COPIA_AL_COMERCIAL = true;      // el que carga el pedido recibe copia y es la dirección de respuesta
const PROYECTO_BQ = 'synagrosa';
const BASE_SYNAGRO = 9480;
const APP = 'https://gsere-design.github.io/stock-ayvu/';
// Si tu cuenta no puede correr consultas en BigQuery (falta el rol "BigQuery Job User" en synagrosa),
// los clientes, artículos y cotización se leen de esta planilla privada de tu Drive, que actualiza Claude.
const PLANILLA_DATOS = '1ukGVic_Y1ynWFgIxgFA91mm6txApXfiUsm9wkFKmNso';
// =========================

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Pedido')
    .setTitle('Orden de pedido · Ayvú')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setFaviconUrl(APP + 'icon-192.png');
}

function datos() {
  const stock = JSON.parse(UrlFetchApp.fetch(APP + 'data.json?t=' + Date.now()).getContentText());
  const maestros = maestros_();
  return { stock: stock, clientes: maestros.clientes, articulos: maestros.articulos, cotizacion: maestros.cotizacion,
           usuario: Session.getActiveUser().getEmail(), logo: APP + 'logo.png' };
}

function consulta_(sql) {
  let r = BigQuery.Jobs.query({ query: sql, useLegacySql: false, timeoutMs: 30000 }, PROYECTO_BQ);
  const job = r.jobReference;
  while (!r.jobComplete) { Utilities.sleep(500); r = BigQuery.Jobs.getQueryResults(PROYECTO_BQ, job.jobId, { location: job.location }); }
  let rows = r.rows || [], tok = r.pageToken;
  while (tok) {
    const p = BigQuery.Jobs.getQueryResults(PROYECTO_BQ, job.jobId, { pageToken: tok, location: job.location });
    rows = rows.concat(p.rows || []); tok = p.pageToken;
  }
  return rows.map(x => x.f.map(c => c.v));
}

// Clientes, artículos (envase, unidad, IVA) y cotización del dólar de SYNAgro. Se guardan 6 horas en caché.
function maestros_() {
  const cache = CacheService.getScriptCache();
  const n = cache.get('m_n');
  if (n) {
    const keys = Array.from({ length: +n }, (_, i) => 'm_' + i), partes = cache.getAll(keys);
    if (Object.keys(partes).length === +n) return JSON.parse(keys.map(k => partes[k]).join(''));
  }
  let out;
  try {
    out = { clientes: clientes_(), articulos: articulos_(), cotizacion: cotizacion_(), origen: 'BigQuery' };
  } catch (e) {
    if (!PLANILLA_DATOS) throw e;
    out = desdePlanilla_();
    out.origen = 'Planilla (' + (out.generado || '') + ')';
  }
  const txt = JSON.stringify(out), TAM = 90000, obj = {};
  for (let i = 0; i * TAM < txt.length; i++) obj['m_' + i] = txt.slice(i * TAM, (i + 1) * TAM);
  obj.m_n = String(Object.keys(obj).length);
  cache.putAll(obj, 21600);
  return out;
}

// Copia de los datos de SYNAgro en una planilla: columna A con el JSON partido en pedazos que empiezan con "~".
function desdePlanilla_() {
  const v = SpreadsheetApp.openById(PLANILLA_DATOS).getSheets()[0].getDataRange().getValues();
  return JSON.parse(v.map(r => String(r[0]).replace(/^~/, '')).join(''));
}

function articulos_() {
  const sql = `
    WITH iva AS (
      SELECT articulo_id, database_id, ARRAY_AGG(iva_porcentaje ORDER BY original_id DESC LIMIT 1)[OFFSET(0)] iva
      FROM \`synagrosa.synagro_bi.fact_ordenes_venta_items\` WHERE iva_porcentaje IS NOT NULL GROUP BY 1, 2)
    SELECT a.codigo, a.denominacion, c.denominacion, a.contenedor_cantidad, u.denominacion, iva.iva
    FROM \`synagrosa.synagro_bi.articulos\` a
    LEFT JOIN \`synagrosa.synagro_bi.articulo_contendedores\` c ON c.id = a.articulo_contenedor_id AND c.database_id = a.database_id
    LEFT JOIN \`synagrosa.synagro_bi.articulo_unidades_medida\` u ON u.id = a.articulo_unidad_medida_id AND u.database_id = a.database_id
    LEFT JOIN iva ON iva.articulo_id = a.id AND iva.database_id = a.database_id
    WHERE a.database_id = ${BASE_SYNAGRO}`;
  const m = {};
  consulta_(sql).forEach(r => { m[r[0]] = { d: r[1], ct: r[2] || '', cc: +r[3] || 0, um: r[4] || '', iva: r[5] == null ? 21 : +r[5] }; });
  return m;
}

function cotizacion_() {
  const r = consulta_(`
    SELECT CAST(c.fecha AS STRING), c.valor_venta FROM \`synagrosa.synagro_bi.cotizaciones\` c
    JOIN \`synagrosa.synagro_bi.monedas\` m ON m.id = c.moneda_id AND m.database_id = c.database_id
    WHERE c.database_id = ${BASE_SYNAGRO} AND m.nombre LIKE 'D%lar%' ORDER BY c.fecha DESC LIMIT 1`);
  return r.length ? { f: r[0][0], v: +r[0][1] } : null;
}

// Clientes de SYNAgro: código, nombre, CUIT, localidad y vendedor; primero los que compraron.
function clientes_() {
  const sql = `
    SELECT c.codigo, TRIM(c.nombre) AS n, l.nombre, v.nombre, c.cuit
    FROM \`synagrosa.synagro_bi.clientes\` c
    LEFT JOIN \`synagrosa.synagro_bi.localidades\` l ON l.id = c.localidad_id AND l.database_id = c.database_id
    LEFT JOIN \`synagrosa.synagro_bi.vendedores\` v ON v.id = c.vendedor_id AND v.database_id = c.database_id
    LEFT JOIN (
      SELECT cliente_id, database_id, MAX(fecha) ult FROM (
        SELECT cliente_id, database_id, fecha FROM \`synagrosa.synagro_bi.fact_ventas\`
        UNION ALL SELECT cliente_id, database_id, fecha FROM \`synagrosa.synagro_bi.fact_ordenes_venta\`)
      GROUP BY 1, 2) a ON a.cliente_id = c.id AND a.database_id = c.database_id
    WHERE c.database_id = ${BASE_SYNAGRO}
    ORDER BY a.ult IS NULL, n`;
  return consulta_(sql).map(r => ({ c: +r[0], n: r[1], l: r[2] || '', v: r[3] || '', cuit: r[4] || '' }));
}

function enviarPedido(d, asunto, total, html) {
  if (!LOGISTICA.length) throw new Error('Falta cargar los mails de logística en el script (LOGISTICA)');
  if (!d || !d.cli || !d.items || !d.items.length) throw new Error('El pedido está incompleto');
  const usuario = Session.getActiveUser().getEmail();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let nro;
  try {
    const props = PropertiesService.getScriptProperties();
    const n = (+props.getProperty('ultimoPedido') || 0) + 1;
    props.setProperty('ultimoPedido', String(n));
    nro = 'P-' + String(n).padStart(5, '0');
    registrar_(nro, d, total, usuario);
  } finally { lock.releaseLock(); }

  const logo = UrlFetchApp.fetch(APP + 'logo.png').getBlob().setName('logo.png');
  const cuerpo = '<div style="background:#D6E4D6;padding:24px 12px">' + String(html).split('%%NRO%%').join(nro) + '</div>';
  const cc = COPIA.concat(COPIA_AL_COMERCIAL && usuario ? [usuario] : []).join(',');
  MailApp.sendEmail({
    to: LOGISTICA.join(','),
    cc: cc,
    replyTo: usuario || undefined,
    subject: 'Pedido ' + nro + ' · ' + String(asunto).replace(/^Pedido de insumos · /, ''),
    htmlBody: cuerpo,
    body: textoPlano_(nro, d, total),
    inlineImages: { logo: logo },
    name: 'Pedidos Ayvú'
  });
  return nro;
}

// Planilla "Pedidos Ayvú" en el Drive de quien publica: un renglón por ítem, con las mismas columnas que la OV de SYNAgro.
const COLS = ['Pedido', 'Fecha', 'Cargó', 'Vendedor', 'Cód. cliente', 'Cliente', 'CUIT', 'Unidad de negocio', 'Moneda', 'Cotización',
  'Lista de precios', 'Condición de venta', 'Nº Ord. Compra', 'Observaciones OV', 'Cód. Art.', 'Artículo', 'Cant. Cont.', 'Contenedor', 'U. Med.',
  'Cantidad', 'Precio', '% Bonif.', 'Subtotal s/IVA', '% IVA', 'Importe IVA', 'Subtotal c/IVA', 'Fecha entrega', 'Total pedido c/IVA', 'Estado', 'OV SYNAgro'];
function registrar_(nro, d, total, usuario) {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('planilla'), ss;
  try { ss = id && SpreadsheetApp.openById(id); } catch (e) { ss = null; }
  if (!ss) {
    ss = SpreadsheetApp.create('Pedidos Ayvú');
    const h = ss.getSheets()[0].setName('Pedidos');
    h.appendRow(COLS);
    h.setFrozenRows(1); h.getRange(1, 1, 1, COLS.length).setFontWeight('bold').setBackground('#1E6B22').setFontColor('#ffffff');
    props.setProperty('planilla', ss.getId());
  }
  const sh = ss.getSheetByName('Pedidos') || ss.getSheets()[0];
  const num = s => { s = String(s == null ? '' : s).trim(); if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); const n = parseFloat(s); return isFinite(n) ? n : ''; };
  const obsOV = [d.modo === 'retira' ? 'Retira de IBU' : 'Entrega en campo' + (d.lugar ? ': ' + d.lugar : ''), d.obs].filter(String).join('. ');
  const filas = d.items.map(it => {
    const q = num(it.qty), pr = num(it.pr), b = num(it.bon) || 0, iva = it.iva == null ? 21 : +it.iva;
    const neto = q !== '' && pr !== '' ? Math.round(q * pr * (1 - b / 100) * 100) / 100 : '';
    const imp = neto !== '' ? Math.round(neto * iva) / 100 : '';
    return [nro, new Date(), usuario, d.vend, d.cli.c, d.cli.n, d.cli.cuit || '', d.un, 'Dólar', d.cot ? d.cot.v : '',
      d.lista || 'PRECIO CONTADO AYVU', d.cond, d.oc || '', obsOV, it.k, it.d || it.p, it.cc && q !== '' ? Math.round(q / it.cc * 100) / 100 : '', it.ct || '', it.u,
      q, pr, b, neto, iva, imp, neto !== '' ? neto + imp : '', d.fEnt || '', total, 'Pendiente', ''];
  });
  sh.getRange(sh.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);
}

function textoPlano_(nro, d, total) {
  return ['Pedido de insumos ' + nro, 'Cliente: ' + d.cli.n + ' (cód. ' + d.cli.c + ')', 'Comercial: ' + d.vend, '']
    .concat(d.items.map(it => '- ' + it.p + (it.k !== '' ? ' (cód. ' + it.k + ')' : '') + ': ' + it.qty + ' ' + it.u + (it.pr ? ' a u$s ' + it.pr : '')))
    .concat(['', 'Total u$s con IVA ' + Number(total).toFixed(2), 'Vendedor: ' + d.vend + ' · ' + d.un + ' · ' + d.cond + ' · ' + (d.lista || 'PRECIO CONTADO AYVU') + (d.oc ? ' · OC ' + d.oc : ''), (d.modo === 'retira' ? 'Retira de IBU' : 'Entrega en campo: ' + (d.lugar || '')) + (d.fEnt ? ' · ' + d.fEnt : ''),
      d.cond ? 'Condición: ' + d.cond : '', d.obs ? 'Observaciones: ' + d.obs : '']).join('\n');
}

// Para probar desde el editor: corré esta función una vez y aceptá los permisos.
function probar() {
  const m = maestros_();
  Logger.log('Origen: ' + m.origen + '. ' + m.clientes.length + ' clientes, ' + Object.keys(m.articulos).length + ' artículos, cotización ' + JSON.stringify(m.cotizacion));
}
