# calculate_cpk_ppk — Calcular Cpk y Ppk

Tool federada de la plataforma ORCA · ISO 9001:2015 **9.1.3** · `ccp.orcalabs.mx`

Consume `MEASUREMENTS_CAPTURED` por poll, toma los límites de
`PRODUCT_SPEC_UPDATED`, calcula Cp/Cpk (σ dentro) y Pp/Ppk (σ global) con ppm
esperado, y publica `CAPABILITY_BELOW_TARGET` cuando el Cpk queda bajo el
mínimo. Un ingeniero también puede capturar estudios en la interfaz y escalarlos
con su firma. Contrato completo: [`docs/CONTRATO.md`](../../docs/CONTRATO.md).

| Ruta | Acceso | Qué |
|---|---|---|
| `GET /health` | abierta | liveness (la sonda del dashboard) |
| `GET /ready` | abierta | persistencia, poller, modo de publicación |
| `GET /auth/me` | abierta | sesión (o modo abierto) |
| `GET /api/status` | credencial | configuración efectiva y estado de la suscripción |
| `GET /api/studies` · `/api/studies/:id` | credencial | estudios |
| `POST /api/studies` | rol de calidad | estudio manual |
| `POST /api/studies/:id/publish` | rol de calidad | escalar a especificaciones |
| `GET /api/specs` | credencial | especificaciones conocidas |
| `GET /api/summary` | credencial | conteo por urgencia y «qué atender primero» |
| `GET /api/settings` | credencial | criterios vigentes, límites, versión e historial |
| `POST /api/settings/preview` | rol de calidad | vista previa: cambios, desviaciones de la referencia e impacto (no escribe) |
| `PUT /api/settings` | rol de calidad | aplicar un cambio de criterios: exige `confirm: true`, la versión vista y un motivo |
| `POST /api/invoke` | credencial | calcular un evento IES sin guardar ni publicar |
| `/` | sesión (si hay SSO) | interfaz |

```powershell
pnpm install
pnpm test                         # 60 pruebas: cálculo, criterios, prioridad, contrato, poller, HTTP
cd web; pnpm install; pnpm run build; cd ..
$env:UI_DIST_DIR = "web/dist"; pnpm start      # http://localhost:8108
```

Variables: [`.env.example`](.env.example) · Despliegue: [`docs/DESPLIEGUE.md`](../../docs/DESPLIEGUE.md)

## Criterios de aceptación editables

Los umbrales que deciden «capaz / aceptable» se pueden ajustar desde la pestaña
**Criterios**, y el cambio es deliberadamente de dos pasos: primero una vista
previa (qué cambia, qué se aparta de la referencia, qué habría significado para
los estudios ya registrados) y después una confirmación con motivo. El servidor
rechaza (428) cualquier cambio sin `confirm: true`, y cada cambio queda en el
historial con quién, cuándo, por qué y antes/después.

Los cambios aplican solo a estudios **nuevos**: cada estudio guarda los criterios
con los que se evaluó, y el evento publicado a la plataforma los lleva dentro.

### Mantenimiento del proceso de CPK en Linux

Desde la consola autorizada de **cada réplica**, usar la ruta que imprime el servidor al arrancar como `CPK maintenance socket`. El directorio del socket es privado. Los comandos se ejecutan en el contenedor, con el mismo usuario del proceso. Ejemplo usando la variable local `SOCKET` con esa ruta:

```sh
node src/maintenance-cli.js "$SOCKET" pause
node src/maintenance-cli.js "$SOCKET" status
```

Esperar `phase=paused` en cada réplica. Los trabajos ya iniciados terminan, las nuevas escrituras HTTP reciben 503 y las lecturas siguen disponibles. El cursor avanza sólo por procesamiento normal de la tanda en curso. Comprobar el identificador de cada réplica contra el inventario oficial y conservar sus acuses. En PostgreSQL los conteos de inbox y outbox son compartidos, no deben sumarse entre réplicas. La pausa es local al proceso y se pierde cuando se reemplaza. Detener el corte si cambia el conjunto de réplicas.

En RAM, con la réplica aún pausada, exportar a un archivo **nuevo** en un directorio privado. Copiarlo a custodia cifrada autorizada antes de retirar la réplica. El archivo contiene datos de estudios y no debe incluirse en Git ni en logs.

```sh
node src/maintenance-cli.js "$SOCKET" snapshot /ruta/privada/cpk-replica.json
sha256sum /ruta/privada/cpk-replica.json
```

El formato `cpk-ram-v1` guarda las entradas de cada mapa: estudios, cursores, especificaciones, configuración e historial, identidad, inbox, outbox y comandos manuales. Refleja los registros que conserva ese proceso en ese momento. En PostgreSQL, usar el respaldo consistente de la base una vez pausadas todas las réplicas. La captura no certifica una restauración ni incluye eventos todavía en Core. Para cancelar el mantenimiento, ejecutar `node src/maintenance-cli.js "$SOCKET" resume` por réplica y comprobar `phase=running`. Los workers respetan su configuración de inicio.
