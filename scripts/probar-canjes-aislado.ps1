# Requiere initdb y pg_ctl de PostgreSQL en PATH. Crea y elimina solo una instancia temporal propia.
$ErrorActionPreference = 'Stop'
$initdb = (Get-Command initdb -ErrorAction Stop).Source
$pgctl = (Get-Command pg_ctl -ErrorAction Stop).Source
$temporal = Join-Path $env:LOCALAPPDATA ('Temp\opencode\canjes-pg-' + [guid]::NewGuid().ToString('N'))
$datos = Join-Path $temporal 'datos'
$archivoClave = Join-Path $temporal 'clave'
$registro = Join-Path $temporal 'postgres.log'
$clave = [guid]::NewGuid().ToString('N')
$urlAnterior = $env:CANJES_DATABASE_URL_TEST
$sqlAnterior = $env:F309_SQL_OFICIAL
$arrancado = $false
$codigo = 1

New-Item -ItemType Directory -Path $temporal | Out-Null
[IO.File]::WriteAllText($archivoClave, $clave)
Push-Location (Join-Path $PSScriptRoot '..')
try {
    & $initdb -D $datos -U postgres --auth=scram-sha-256 --pwfile=$archivoClave --encoding=UTF8 --locale=C
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo inicializar PostgreSQL temporal.' }
    Remove-Item $archivoClave

    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $puerto = $listener.LocalEndpoint.Port
    $listener.Stop()
    & $pgctl -D $datos -l $registro -o "-h 127.0.0.1 -p $puerto" -w start
    if ($LASTEXITCODE -ne 0) { throw "No se pudo iniciar PostgreSQL. Registro: $registro" }
    $arrancado = $true
    $env:CANJES_DATABASE_URL_TEST = "postgresql://postgres:${clave}@127.0.0.1:${puerto}/postgres"
    $sqlHermano = Join-Path $PSScriptRoot '..\..\Eco_Reciclaje\backend\eco_reciclaje'
    if (-not $env:F309_SQL_OFICIAL -and (Test-Path (Join-Path $sqlHermano '17_beneficios_vigencia.sql'))) {
        $env:F309_SQL_OFICIAL = (Resolve-Path $sqlHermano).Path
    }
    & npx.cmd vitest run tests/canjes-admin.test.ts tests/canjes-admin-consultas.test.ts tests/canjes-transacciones.test.ts tests/alertas-transacciones.test.ts tests/moderacion-transacciones.test.ts tests/sugerencias-transacciones.test.ts tests/gamificacion-transacciones.test.ts tests/eventos-transacciones.test.ts tests/servicios-transacciones.test.ts tests/misiones-app-sql.test.ts tests/selectores-eventos-consultas.test.ts
    $codigo = $LASTEXITCODE
} finally {
    $env:CANJES_DATABASE_URL_TEST = $urlAnterior
    $env:F309_SQL_OFICIAL = $sqlAnterior
    if ($arrancado) {
        & $pgctl -D $datos -m fast -w stop
        if ($LASTEXITCODE -eq 0) { Remove-Item $temporal -Recurse -Force }
        else { Write-Warning "No se elimino la instancia temporal: $temporal" }
    }
    Pop-Location
}
exit $codigo
