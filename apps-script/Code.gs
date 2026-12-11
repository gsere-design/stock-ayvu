/**
 * Orden de pedido de Ayvú — web app de Google Apps Script.
 * Corre con la cuenta de quien la publica y solo la abren cuentas @ayvu.com.ar.
 *  - datos(): stock y precios (data.json de la app) + clientes de SYNAgro (BigQuery, privado).
 *  - enviarPedido(): numera el pedido, manda el flyer por mail a logística y lo anota en la planilla.
 * Cómo instalarla: ver LEEME.md.
 */

// ===== Configuración =====
const LOGISTICA = [];                 // mails de logística, ej.: ['logistica@ayvu.com.ar', 'otro@ayvu.com.ar']
const COPIA = [];                     // mails que reciben copia de todos los pedidos (opcional)
const COPIA_AL_COMERCIAL = true;      // el que carga el pedido recibe copia y es la dirección de respuesta
const PROYECTO_BQ = 'synagrosa';
const BASE_SYNAGRO = 9480;
const APP = 'https://gsere-design.github.io/stock-ayvu/';
// =========================

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Pedido')
    .setTitle('Orden de pedido · Ayvú')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setFaviconUrl(APP + 'icon-192.png');
}

function datos() {
  const stock = JSON.parse(UrlFetchApp.fetch(APP + 'data.json?t=' + Date.now()).getContentText());
  return { stock: stock, clientes: clientes_(), usuario: Session.getActiveUser().getEmail(), logo: APP + 'logo.png' };
}

// Clientes de SYNAgro: código, nombre, localidad y vendedor. Se guardan 6 horas en caché.
function clientes_() {
  const cache = CacheService.getScriptCache();
  const n = cache.get('cli_n');
  if (n) {
    const partes = cache.getAll(Array.from({ length: +n }, (_, i) => 'cli_' + i));
    const txt = Array.from({ length: +n }, (_, i) => partes['cli_' + i]).join('');
    if (txt && Object.keys(partes).length === +n) return JSON.parse(txt);
  }
  const sql = `
    SELECT c.codigo AS c, TRIM(c.nombre) AS n, l.nombre AS l, v.nombre AS v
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
  let r = BigQuery.Jobs.query({ query: sql, useLegacySql: false, timeoutMs: 30000 }, PROYECTO_BQ);
  const job = r.jobReference;
  while (!r.jobComplete) { Utilities.sleep(500); r = BigQuery.Jobs.getQueryResults(PROYECTO_BQ, job.jobId, { location: job.location }); }
  let rows = r.rows || [], tok = r.pageToken;
  while (tok) {
    const p = BigQuery.Jobs.getQueryResults(PROYECTO_BQ, job.jobId, { pageToken: tok, location: job.location });
    rows = rows.concat(p.rows || []); tok = p.pageToken;
  }
  const out = rows.map(x => ({ c: +x.f[0].v, n: x.f[1].v, l: x.f[2].v || '', v: x.f[3].v || '' }));
  const txt = JSON.stringify(out), TAM = 90000, obj = {};
  for (let i = 0; i * TAM < txt.length; i++) obj['cli_' + i] = txt.slice(i * TAM, (i + 1) * TAM);
  obj.cli_n = String(Object.keys(obj).length);
  cache.putAll(obj, 21600);
  return out;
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

// Planilla "Pedidos Ayvú" en el Drive de quien publica: un renglón por insumo, para pasar a orden de venta.
function registrar_(nro, d, total, usuario) {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('planilla'), ss;
  try { ss = id && SpreadsheetApp.openById(id); } catch (e) { ss = null; }
  if (!ss) {
    ss = SpreadsheetApp.create('Pedidos Ayvú');
    const h = ss.getSheets()[0].setName('Pedidos');
    h.appendRow(['Pedido', 'Fecha', 'Cargó', 'Comercial', 'Cód. cliente', 'Cliente', 'Modalidad', 'Lugar', 'Fecha entrega', 'Condición', 'Observaciones',
      'Cód. artículo', 'Artículo', 'Cantidad', 'Unidad', 'u$s/un', 'Subtotal u$s', 'Total pedido u$s', 'Estado', 'OV SYNAgro']);
    h.setFrozenRows(1); h.getRange(1, 1, 1, 20).setFontWeight('bold').setBackground('#1E6B22').setFontColor('#ffffff');
    props.setProperty('planilla', ss.getId());
  }
  const sh = ss.getSheetByName('Pedidos') || ss.getSheets()[0];
  const num = s => { s = String(s == null ? '' : s).trim(); if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); const n = parseFloat(s); return isFinite(n) ? n : ''; };
  const filas = d.items.map(it => {
    const q = num(it.qty), pr = num(it.pr);
    return [nro, new Date(), usuario, d.vend, d.cli.c, d.cli.n, d.modo === 'retira' ? 'Retira de IBU' : 'Entrega en campo', d.lugar || '', d.fEnt || '',
      d.cond || '', d.obs || '', it.k, it.p, q, it.u, pr, q !== '' && pr !== '' ? q * pr : '', total, 'Pendiente', ''];
  });
  sh.getRange(sh.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);
}

function textoPlano_(nro, d, total) {
  return ['Pedido de insumos ' + nro, 'Cliente: ' + d.cli.n + ' (cód. ' + d.cli.c + ')', 'Comercial: ' + d.vend, '']
    .concat(d.items.map(it => '- ' + it.p + (it.k !== '' ? ' (cód. ' + it.k + ')' : '') + ': ' + it.qty + ' ' + it.u + (it.pr ? ' a u$s ' + it.pr : '')))
    .concat(['', 'Total u$s ' + Number(total).toFixed(2), (d.modo === 'retira' ? 'Retira de IBU' : 'Entrega en campo: ' + (d.lugar || '')) + (d.fEnt ? ' · ' + d.fEnt : ''),
      d.cond ? 'Condición: ' + d.cond : '', d.obs ? 'Observaciones: ' + d.obs : '']).join('\n');
}

// Para probar desde el editor: corré esta función una vez y aceptá los permisos.
function probar() {
  const c = clientes_();
  Logger.log(c.length + ' clientes; primero: ' + JSON.stringify(c[0]));
}
