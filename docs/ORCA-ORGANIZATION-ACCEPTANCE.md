# Aceptación por organización de CPK y MSA

## Configuración del ensayo

Cada aplicación usa su propio cliente confidencial, redirect URI, cookie y SESSION_SECRET. ORCA debe registrar o confirmar ORCA_API_RESOURCE, ORCA_READ_SCOPE y ORCA_WRITE_SCOPE para cada herramienta. El dashboard abre la herramienta con organization_id como selección inicial. El callback coteja esa selección con el token firmado de la API y el sujeto del ID token. Solicita offline_access y usa el refresh grant en memoria; la cookie firmada guarda únicamente identidad, permisos y caducidad. Para máquinas, habilitar exclusivamente los sujetos de aplicación aprobados en ORCA_M2M_SUBJECTS. Una clave compartida de Core sirve al transporte y no representa al cliente en las APIs de negocio.

ORCA_SUBSCRIPTIONS_READ_URL debe provenir del administrador del registro central, con TLS verificado y un rol de solo lectura sobre public.subscriptions. La conexión de estudios DATABASE_URL es independiente. Confirmar los recursos, scopes y el registro con las suscripciones ccp y rma de la organización de ensayo. Un fallo temporal del registro bloquea el acceso y detiene el consumo antes de confirmar el cursor.

Core debe autenticar al productor y validar o insertar metadata.organization_id al guardar la entrada, y devolver esa propiedad en consultas y suscripciones. Tras documentar esa garantía para el destino autorizado, el operador puede configurar ORCA_CORE_OWNERSHIP_CONTRACT=producer-organization-v1. El cliente acredita las filas recibidas mediante HTTPS; el cuerpo de /invoke nunca acredita una fila de Core. Los eventos históricos sin propietario se conservan como legado. El seq histórico 220695 no acredita este ensayo.

## Migración y reversión

1. Preservar por herramienta el inventario completo de todas las réplicas, colas, cursores y operaciones manuales. Conciliar una copia restaurada. Conservar imagen anterior y destino anterior recuperables.
2. Usar una copia privada independiente de la base 003 verificada. Como propietario ejecutar sobre esa copia `psql -X -v ON_ERROR_STOP=1 -v runtime_role=ajtool_service -f db/migrate-organization.sql`. La migración 004 es transaccional. Solicita privilegios de propietario sólo al migrador. El servicio verifica que su rol carece de propiedad, membresías administrativas y BYPASSRLS.
3. Las filas históricas mantienen NULL. Para asignarlas, revisar evidencia de titularidad y reconciliar estudio, evento de entrada, salida, intentos y comandos en una copia antes de aprobar el lote. Los cursores, schema_migrations y runtime_identity son infraestructura. tenant_quarantine guarda secuencia, huella y motivo con escritura exclusiva del servicio. Sus recibos permiten al operador reconciliar con Core.
4. Ensayar en shadow por herramienta. Comparar conteos y huellas con el respaldo, duplicados, secuencias y ausencia de filas extranjeras. Verificar por separado inicio de sesión, suscripción vigente, historial vacío de la segunda organización y ausencia de acceso por ID conocido. Inspeccionar ambos sobres locales y acordar la recepción de ensayo con Core antes de un POST.
5. Aprobar el SHA exacto por separado en cpk-production y msa-production. Confirmar protección de ambos entornos y preservación del servicio RAM antes de permitir cualquier workflow de despliegue. Una base compartida exige destinos de transición independientes o una ventana coordinada que proteja ambos binarios. El binario 003 rechaza 004.
6. Si falla antes del corte, conservar el servicio original. Si ya hubo nuevas escrituras en 004, drenar y conciliar esas escrituras antes de volver a la imagen y copia anterior. Restaurar una copia anterior sin esa conciliación perdería cambios.

## Destino de Core en staging

Configurar AJTOOL_ENVIRONMENT=staging y ORCA_STAGING_CORE_ENDPOINT con la URL HTTPS canónica aprobada, terminada en /api/v1. ISOTOOLS_API_URL debe resolver exactamente a ese destino. El cliente no sigue redirecciones ni admite credenciales en la URL. La clave de máquina de staging se inyecta por el gestor de secretos. Registrar la confirmación del operador sobre el vínculo entre productor y organización antes de activar ORCA_CORE_OWNERSHIP_CONTRACT=producer-organization-v1. Los demás entornos conservan el destino oficial. CORE_PUBLISH=shadow durante la aceptación inicial.

## Corte y recuperación por herramienta

| Herramienta | Inventario final en azul | Verificación en verde | Recuperación |
|---|---|---|---|
| CPK / ccp | Detener nuevos comandos manuales y consumo CQM y de especificaciones. Registrar ambas posiciones, límites y versiones, estudios, inbox, outbox, intentos y claves de idempotencia. | Restaurar una copia sólo para CPK, migrar 004, arrancar CPK en shadow. Comparar recibos de CQM y especificaciones, resultados y alertas por organización. | Antes de aceptar escrituras, volver a la aplicación CPK compatible y a su base 003 intacta. Verificar /ready, cursores y el inventario. |
| MSA / rma | Detener nuevas capturas, publicaciones manuales y consumo MDR. Registrar estudios pendientes y capturados, observaciones, comandos, cursor y colas. | Restaurar otra copia para MSA, migrar 004, arrancar MSA en shadow. Comprobar captura, padre MDR, cuarentena y sobre MSA_VALIDATED por organización. | Antes de aceptar escrituras, volver a la aplicación MSA compatible y a su base 003 intacta. Verificar /ready, estudios pendientes y comandos. |

Cerrar la entrada en **todas** las réplicas y esperar los commits, leases y entregas en curso. Una captura inicial con tráfico requiere una copia final después del drenaje, o un registro completo de deltas con IDs y hashes reconciliados. Los eventos de Core pueden reconstruir sólo las entradas que Core conserva. Los comandos UI, cambios de criterio y reintentos internos requieren evidencia propia. Investigar cada salida ambigua por event_id antes de considerar una reentrega. Escalar al propietario cualquier operación pendiente sin titularidad demostrable. Si la aplicación RAM no puede drenarse o extraerse coherentemente, conservarla activa y aplazar su corte.

Después de una primera escritura en verde, congelar ambos lados y conservar una copia 004. Conciliar cambios e identidades antes de cambiar de destino; si 003 no puede representar la titularidad, mantener 004 en recuperación o avanzar con una corrección compatible. El ensayo sólo acredita la vuelta al punto de corte. No autoriza descartar escrituras posteriores.

| Caso para Carlos | Evidencia local CPK y MSA | Evidencia oficial pendiente |
|---|---|---|
| Identidad y suscripción | Token de organización, audiencia, expiración y permisos; ccp/rma activo y rechazo inactivo | Login de la cuenta dummy y lectura central |
| Segunda organización | Historial vacío, escritura propia, ID ajeno inaccesible, filas históricas ocultas | Repetir contra ambas URLs de staging |
| Eventos | CQM y MDR procesados; cuarentena y replay; salidas CAPABILITY_BELOW_TARGET y MSA_VALIDATED en shadow con organización y causa | Entradas autorizadas y verificación independiente de cada acuse y seq |
| Persistencia | PostgreSQL 17, conexiones reutilizadas, recuperación 003 y arranque 004 | Backup, imagen y drenaje comprobados por herramienta |

## Reproducción local

Con las dependencias bloqueadas de ambos backends instaladas, ejecutar desde la raíz `node --test db/test/organization-auth.mjs db/test/organization-isolation.mjs`. PG_BIN debe apuntar al directorio de PostgreSQL 17 que contiene initdb y pg_ctl. El ensayo levanta un clúster efímero en loopback con SCRAM, crea una segunda base de suscripciones y usa datos sintéticos. La red de Logto y Core se simula. La organización 3751swpd4m1z se usa sólo como identificador en estas pruebas.

### Evidencia del ensayo local de transición

PostgreSQL 17, datos sintéticos en las 13 tablas de 003. La huella conjunta de los conteos y hashes canónicos de esta ejecución fue 1d7e159c185a9717666122494be3e1f10c015da2867c380e0461d16bf7e02245. Se compararon las columnas originales; la versión de runtime y el registro nuevo de migración se comprobaron por separado. Ambas copias verdes conservaron las dos operaciones históricas retry_wait sin titular. La falla provocada antes del commit revirtió DDL y registro 004. Se arrancó cada servidor en verde y se comprobó /ready durable/shadow. Se arrancaron después los servidores compatibles de bfb0610d9495b19d5ac95161c02e15b3e221bd56 en otras copias restauradas del snapshot 003. Se utilizó clonación nativa de bases detenidas dentro de un clúster efímero; quedan pendientes la restauración desde el mecanismo de backup real del destino y la conciliación del tráfico real. La prueba ejecuta la transacción SQL de db/migrate-organization.sql expandiendo sus directivas psql mediante el cliente pg.

### Drenaje de versiones con control privado en Linux

Dentro de cada réplica autorizada usar el socket anunciado en el log de arranque. Ejecutar desde el directorio de la herramienta:

    node src/maintenance-cli.js "$SOCKET" pause
    node src/maintenance-cli.js "$SOCKET" status

Esperar phase=paused y activeRequests=0 en **todas** las réplicas de todos los escritores de la misma base. Conservar la lista de réplicas y sus acuses. Si cambia el conjunto, repetir el corte. En el destino PostgreSQL, obtener un backup consistente con el mecanismo del proveedor o pg_dump; restaurarlo en otra base y conciliar los conteos, hashes, cursores y estados de operaciones antes de liberar el corte. Para reanudar cada réplica ejecutar:

    node src/maintenance-cli.js "$SOCKET" resume

CPK y MSA productivos requieren PostgreSQL. El socket de MSA informa actividad local y permite el drenaje. La copia de datos se obtiene de PostgreSQL. Estos controles requieren el nuevo binario.

### Demostración en servicios independientes

En noble-surprise crear únicamente dos servicios con URL propia y destinos 004 privados, restaurados a partir de copias. Mantener la ruta y los procesos de los servicios antiguos. Usar los Dockerfiles correspondientes al SHA revisado. Configurar las conexiones operativas en DATABASE_URL y la conexión TLS de consulta central en ORCA_SUBSCRIPTIONS_READ_URL con un rol limitado a SELECT. Configurar los clientes y callbacks Logto de estas URL, verificar el recurso y los scopes por herramienta y ejecutar en shadow con el poller desactivado. Comprobar /ready durable y probar dos sesiones de organizaciones autorizadas antes de habilitar consumo. Para probar la visibilidad en Core, comprobar primero el enrutamiento del tipo de evento y guardar el acuse seguido de lectura independiente por ID.
