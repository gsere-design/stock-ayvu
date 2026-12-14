#!/usr/bin/env python3
"""Pone en data.json los precios de las listas "PRECIO CONTADO AYVU" (pr) y
"PRECIO FINANCIADO AYVU" (pf) que están en precios.json.

Uso: python3 scripts/precios.py [precios.json]

precios.json: {fecha, listas: {nombre: {codigo_articulo: precio_sugerido_usd}}}, sacado de
Synagro CRM → Listas de Precios. Cada renglón toma el precio del primer código de "k" que
esté en la lista. Si un renglón no está en la lista contado, conserva el pr que tenía;
si no está en la financiada, queda sin pf (la orden de pedido muestra "Sin precio").
"""
import json
import sys

CAMPOS = {'PRECIO CONTADO AYVU': 'pr', 'PRECIO FINANCIADO AYVU': 'pf'}


def main():
    precios = json.load(open(sys.argv[1] if len(sys.argv) > 1 else 'precios.json', encoding='utf-8'))
    data = json.load(open('data.json', encoding='utf-8'))
    for lista, campo in CAMPOS.items():
        lp = {int(c): v for c, v in precios['listas'][lista].items()}
        con = 0
        for r in data['rows']:
            v = next((lp[c] for c in r.get('k') or [] if c in lp), None)
            if v is not None:
                r[campo] = v
                con += 1
            elif campo == 'pf':
                r.pop('pf', None)
        print(f'{lista}: {len(lp)} artículos en la lista, {con} de {len(data["rows"])} renglones con precio.')
    data['precios_fecha'] = precios['fecha']
    with open('data.json', 'w', encoding='utf-8') as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    main()
