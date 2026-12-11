# Orden de pedido de Ayvú (script de Google)

Instalada el 11/12/2026 en el proyecto "Orden de pedido ayvu" de gsere@ayvu.com.ar. URL: https://script.google.com/a/macros/ayvu.com.ar/s/AKfycbzfhaxU9gLlajTHs6X362-QVOP_SPI0o6yoRo4dPCzkoCfvvVHc80wgARsEHdZtfqPB/exec

Datos: la cuenta de Gonzalo no tiene el rol BigQuery Job User en synagrosa, así que clientes, artículos y cotización salen de la planilla privada "Datos orden de pedido Ayvú (no editar)" (PLANILLA_DATOS en Code.gs). Con ese rol, el script pasa solo a leer BigQuery.

La orden de pedido corre como una web app de Google Apps Script en la cuenta de Gonzalo.
Así la lista de clientes de SYNAgro no queda pública: solo la abren cuentas @ayvu.com.ar.

Qué hace:
- Trae los clientes de SYNAgro (BigQuery, se refresca cada 6 horas) y los insumos con precio contado u$s de la app de stock.
- El comercial elige cliente, insumos y cantidades; el precio sale solo (se puede corregir).
- Al enviar: numera el pedido (P-00001, P-00002…), manda el flyer "Pedido de Insumos" por mail a logística con copia al comercial,
  y lo anota en la planilla **Pedidos Ayvú** (un renglón por insumo, con columnas Estado y OV SYNAgro).

## Instalación (una sola vez, unos 10 minutos)

1. Entrá a https://script.google.com con tu cuenta de Ayvú → **Nuevo proyecto**. Nombre: `Orden de pedido Ayvú`.
2. En **Configuración del proyecto** (engranaje) tildá **Mostrar el archivo de manifiesto "appsscript.json"**.
3. Reemplazá el contenido de `appsscript.json` por el de este repo, y el de `Código.gs` por `apps-script/Code.gs`.
4. Arriba de `Code.gs`, `LOGISTICA` ya tiene a mgadea y rgaina; agregá en `COPIA` a quien quieras que reciba todos los pedidos.
5. **+ Archivo → HTML**, nombre `Pedido` (sin .html) y pegá todo el contenido de `pedido.html` de este repo.
6. Elegí la función `probar` y tocá **Ejecutar**. Aceptá los permisos (BigQuery, mail, planillas). En el registro tiene que decir "1251 clientes, … artículos, cotización …".
7. **Implementar → Nueva implementación → Aplicación web**:
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario de Ayvú** (tu dominio)
8. Copiá la URL que termina en `/exec` y pasásela a Claude: se pone en `PEDIDO_URL` de `index.html` y aparece el botón **+ Pedido** en la app de stock.

Cuando cambie `pedido.html` o `Code.gs`: pegá la versión nueva y hacé **Implementar → Gestionar implementaciones → editar → Versión nueva** (la URL no cambia).

## Orden de venta en SYNAgro

El BigQuery de SYNAgro es una copia de solo lectura: desde ahí no se pueden crear órdenes de venta.
Para que el pedido se convierta solo en OV hace falta que SYNAgro dé una API o un importador de OV.
Mientras tanto, la planilla trae código de cliente y de artículo, cantidad y precio para cargarla rápido, y la columna "OV SYNAgro" para anotar el número.
