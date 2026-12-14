# Aceptación por organización de CPK y MSA

## Configuración del ensayo

Cada aplicación usa su propio cliente confidencial, redirect URI, cookie y SESSION_SECRET. ORCA debe registrar o confirmar ORCA_API_RESOURCE, ORCA_READ_SCOPE y ORCA_WRITE_SCOPE para cada herramienta. El dashboard abre la herramienta con organization_id como selección inicial. El callback coteja esa selección con el token firmado de la API y el sujeto del ID token. Solicita offline_access y usa el refresh grant en memoria; la cookie firmada guarda únicamente identidad, permisos y caducidad. Para máquinas, habilitar exclusivamente los sujetos de aplicación aprobados en ORCA_M2M_SUBJECTS. Una clave compartida de Core sirve al transporte y no representa al cliente en las APIs de negocio.

ORCA_SUBSCRIPTIONS_READ_URL debe provenir del administrador del registro central, con TLS verificado y un rol de solo lectura sobre public.subscriptions. La conexión de estudios DATABASE_URL es independiente. Confirmar los recursos, scopes y el registro con las suscripciones ccp y rma de la organización de ensayo. Un fallo temporal del registro bloquea el acceso y detiene el consumo antes de confirmar el cursor.

Core debe autenticar al productor y validar o insertar metadata.organization_id al guardar la entrada, y devolver esa propiedad en consultas y suscripciones. Tras documentar esa garantía para el destino oficial, el operador puede configurar ORCA_CORE_OWNERSHIP_CONTRACT=producer-organization-v1. El cliente acredita las filas recibidas mediante HTTPS; el cuerpo de /invoke nunca acredita una fila de Core. Los eventos históricos sin propietario se conservan como legado. El seq histórico 220695 no acredita este ensayo.

## Migración y reversión

1. Preservar por herramienta el inventario completo de todas las réplicas, colas, cursores y operaciones manuales. Conciliar una copia restaurada. Conservar imagen anterior y destino anterior recuperables.
2. Usar una copia privada independiente de la base 003 verificada. Como propietario ejecutar sobre esa copia `psql -X -v ON_ERROR_STOP=1 -v runtime_role=ajtool_service -f db/migrate-organization.sql`. La migración 004 es transaccional. Solicita privilegios de propietario sólo al migrador. El servicio verifica que su rol carece de propiedad, membresías administrativas y BYPASSRLS.
3. Las filas históricas mantienen NULL. Para asignarlas, revisar evidencia de titularidad y reconciliar estudio, evento de entrada, salida, intentos y comandos en una copia antes de aprobar el lote. Los cursores, schema_migrations y runtime_identity son infraestructura. tenant_quarantine guarda secuencia, huella y motivo con escritura exclusiva del servicio. Sus recibos permiten al operador reconciliar con Core.
4. Ensayar en shadow por herramienta. Comparar conteos y huellas con el respaldo, duplicados, secuencias y ausencia de filas extranjeras. Verificar por separado inicio de sesión, suscripción vigente, historial vacío de la segunda organización y ausencia de acceso por ID conocido. Inspeccionar ambos sobres locales y acordar la recepción de ensayo con Core antes de un POST.
5. Aprobar el SHA exacto por separado en cpk-production y msa-production. Confirmar protección de ambos entornos y preservación del servicio RAM antes de permitir cualquier workflow de despliegue. Una base compartida exige destinos de transición independientes o una ventana coordinada que proteja ambos binarios. El binario 003 rechaza 004.
6. Si falla antes del corte, conservar el servicio original. Si ya hubo nuevas escrituras en 004, drenar y conciliar esas escrituras antes de volver a la imagen y copia anterior. Restaurar una copia anterior sin esa conciliación perdería cambios.

## Reproducción local

Con las dependencias bloqueadas de ambos backends instaladas, ejecutar desde la raíz `node --test db/test/organization-auth.mjs db/test/organization-isolation.mjs`. PG_BIN debe apuntar al directorio de PostgreSQL 17 que contiene initdb y pg_ctl. El ensayo levanta un clúster efímero en loopback con SCRAM, crea una segunda base de suscripciones y usa datos sintéticos. La red de Logto y Core se simula. La organización 3751swpd4m1z se usa sólo como identificador en estas pruebas.
