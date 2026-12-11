#!/usr/bin/env python3
"""Actualiza data.json con el reporte "Stock Comprometido" de SYNAgro y el stock por depósito.

Uso:
  python3 scripts/actualizar.py REPORTE.xlsx ARTICULOS.json [DEPOSITOS.json]

- REPORTE.xlsx: exportación del reporte Stock Comprometido (centro de costo 1+2,
  solo OV, depósitos Propio/Consignado Lincoln y Pehuajó + Cruces y Ajustes).
- ARTICULOS.json: {codigo: denominacion} de synagro_bi.articulos (BigQuery).
- DEPOSITOS.json (opcional): lista de filas {codigo, deposito, stock} con el stock real
  por depósito (SUM(cantidad*signo) de fact_stock_articulos) para esos 5 depósitos.

Cada renglón de data.json lista en "k" los códigos de artículo que lo forman (varios cuando
agrupa productos equivalentes). Precios, dosis y textos no se tocan.
"""
import datetime
import json
import sys

import openpyxl

MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
DEPOSITOS = ['Dep. Propio Lincoln', 'Dep. Consignado Lincoln', 'Dep. Propio Pehuajo',
             'Dep. Consignado Pehuajo', 'Dep. Cruces y Ajustes']


def leer_reporte(path, nombre_a_codigo):
    ws = openpyxl.load_workbook(path, data_only=True).active
    enc = None
    rep, faltan = {}, []
    for fila in ws.iter_rows(values_only=True):
        if enc is None:
            if fila and 'Articulo' in fila and 'Stock Real' in fila:
                enc = {n: i for i, n in enumerate(fila) if n}
            continue
        nombre = fila[enc['Articulo']]
        if not nombre:
            continue
        nombre = str(nombre).strip()
        cod = nombre_a_codigo.get(nombre)
        if cod is None:
            faltan.append(nombre)
            continue
        v = lambda col: float(fila[enc[col]] or 0)
        rep[cod] = {'sr': v('Stock Real'), 'cm': v('Stock Comprometido'),
                    'so': v('Stock Solicitado'), 'q': v('Stock Neto')}
    if enc is None:
        sys.exit('No encontré el encabezado del reporte (Articulo, Stock Real...).')
    return rep, faltan


def num(x):
    x = round(x, 2)
    return int(x) if x == int(x) else x


def main():
    reporte, articulos = sys.argv[1], sys.argv[2]
    deps_path = sys.argv[3] if len(sys.argv) > 3 else None
    arts = json.load(open(articulos, encoding='utf-8'))
    nombre_a_codigo = {}
    for c, n in arts.items():
        nombre_a_codigo.setdefault(n.strip(), int(c))
    rep, faltan = leer_reporte(reporte, nombre_a_codigo)

    data = json.load(open('data.json', encoding='utf-8'))
    usados = set()
    for r in data['rows']:
        k = r.get('k') or []
        if not k or r.get('sr') is None:
            continue
        for f in ('sr', 'cm', 'so', 'q'):
            r[f] = num(sum(rep.get(c, {}).get(f, 0) for c in k))
        usados.update(k)

    ahora = datetime.datetime.now(datetime.timezone.utc)
    if deps_path:
        dp = {}
        for x in json.load(open(deps_path, encoding='utf-8')):
            if x['deposito'] in DEPOSITOS and abs(float(x['stock'])) >= 0.01:
                dp.setdefault(int(x['codigo']), {})[x['deposito']] = float(x['stock'])
        for r in data['rows']:
            s = {}
            for c in r.get('k') or []:
                for d, q in dp.get(c, {}).items():
                    s[d] = s.get(d, 0) + q
            s = {d: num(q) for d, q in s.items() if abs(q) >= 0.01}
            if s:
                r['dp'] = s
            else:
                r.pop('dp', None)
        data['depositos'] = DEPOSITOS
        data['dp_generado'] = ahora.strftime('%Y-%m-%dT%H:%MZ')

    ar = ahora - datetime.timedelta(hours=3)
    data['fecha'] = f'{ar.day}-{MESES[ar.month - 1]}-{ar.year}'
    data['generado'] = ahora.strftime('%Y-%m-%dT%H:%MZ')
    with open('data.json', 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(',', ':'))

    sin_renglon = [arts[str(c)] for c, v in rep.items()
                   if c not in usados and (v['sr'] or v['cm'] or v['so'])]
    print(f'Reporte: {len(rep)} artículos. No encontrados en SYNAgro: {len(faltan)}.')
    for n in faltan:
        print('  ?', n)
    print(f'Artículos con movimiento que no están en la app: {len(sin_renglon)}.')
    for n in sin_renglon:
        print('  +', n)


if __name__ == '__main__':
    main()
