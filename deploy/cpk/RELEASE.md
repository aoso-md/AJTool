# Entrega exclusiva CPK

Trabajar desde la raíz del paquete. REVISION contiene el commit de construcción. La imagen usa Node fijado por digest y los lockfiles del backend y del frontend.

```powershell
$rev=(Get-Content REVISION -Raw).Trim()
docker build --build-arg "AJTOOL_RELEASE_REVISION=$rev" -t "ajtool-cpk:$rev" -f docker/calculate_cpk_ppk.Dockerfile .
Push-Location tools/calculate-cpk-ppk
pnpm install --frozen-lockfile
node --test 'test/*.test.js'
Pop-Location
./deploy/cpk/Test-Isolated.ps1
```

El ensayo crea PostgreSQL 17 temporal en loopback y un Core simulado con autenticación. La muestra sintética tiene 25 observaciones alternas y un activo de ensayo. La publicación del ensayo se limita al destino local.

## Corte preservando RAM

1. Usar la identidad de servicio autorizada RAILWAY_TOKEN_CCP en el trabajo de despliegue. Verificar el proyecto y entorno del token, el servicio calculate-cpk-ppk y el dominio ccp.orcalabs.mx. Registrar las réplicas e imagen previa. Usar el paquete extraído como raíz. Evitar el workflow multiherramienta de main.
2. Conservar cada instancia previa. Bloquear nuevas escrituras y consumo con un mecanismo ya autorizado que no reinicie el proceso. Conciliar inventario de cada réplica, cursores de captura y especificaciones, historial manual, publicaciones pendientes, reintentos y eventos posteriores al respaldo. Verificar restauración aislada con el manifiesto final. Si algún estado no se puede inspeccionar o recuperar, mantener el servicio actual.
3. Validar contra PostgreSQL 17 el esquema 001–003, sus privilegios y RLS. Para una base dedicada, el administrador aplica `psql -X -v ON_ERROR_STOP=1 -f db/migrate.sql` y `psql -X -v ON_ERROR_STOP=1 -v runtime_role=ajtool_service -f db/runtime-role.sql` sobre el destino explícito ya verificado. En una base compartida comprobar la versión instalada y el alcance antes de cualquier DDL. El servicio utiliza una identidad de aplicación sin permisos de migración.
4. Restaurar el corte y cotejarlo con el manifiesto final. Entregar al trabajo de CI la decisión auténtica `preserve_current_ram` en AJTOOL_DATA_DECISION_JSON. Revisar deploy/official/cpk.env.example. Mantener DATABASE_REQUIRED=true, CORE_PUBLISH=shadow y POLL_ENABLED=false. Configurar la URL autorizada de Core y la revisión de compilación.
5. Desde el paquete validado, el trabajo exclusivo de CPK ejecuta las comprobaciones siguientes. La entrada de variables va directamente por tubería y se desactiva la traza de comandos. El operador confirma por separado la correspondencia dominio–servicio y la imagen de reversión antes de la sustitución.

```powershell
node deploy/official/check-transition-decision.mjs --tool calculate_cpk_ppk --revision $rev
if ($LASTEXITCODE) { throw 'Corte no acreditado' }
railway variables --service calculate-cpk-ppk --json | node deploy/official/check-railway-cutover.mjs calculate-cpk-ppk $rev
if ($LASTEXITCODE) { throw 'Configuración no acreditada' }
railway up --service calculate-cpk-ppk --ci
```

6. Comprobar /health, /ready y /api/status: herramienta, SHA compilado, persistencia durable y shadow. Comparar el fingerprint con el del paquete y verificar por ID los estudios, ambas posiciones de consumo, especificaciones y trabajo pendiente antes de habilitar un único consumidor. Si falla, aislar la candidata, conciliar cambios posteriores y restaurar la imagen y el estado del corte aprobado. No reiniciar una imagen RAM esperando recuperar memoria.
7. Para aceptar una salida en Core real: usar una captura adecuada de ensayo, un sobre ya generado, aislamiento de manage_product_specs e identidad de escritura autorizada. Consultar el ID antes de un único envío y confirmar por lectura ID, secuencia y linaje. El evento de una lectura de César no cumple los requisitos de cálculo.
