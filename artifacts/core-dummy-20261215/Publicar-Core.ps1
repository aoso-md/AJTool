$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$Host.UI.RawUI.WindowTitle = 'AJTool - Core - Ensayo dummy MSA'
Write-Host 'AJTool | Core oficial | MSA_VALIDATED | 3751swpd4m1z' -ForegroundColor Cyan
Write-Host 'ID c66201cb-dbef-55c4-991c-911879dd9416 | verdict=unacceptable'
Write-Host 'Pega solo la clave con Ctrl+V o clic derecho y pulsa Enter.' -ForegroundColor Yellow
try {
  $secret = Read-Host 'ISOTOOLS_API_KEY' -AsSecureString
  if (!$secret.Length) {throw 'Sin entrada'}
  $node = New-Object System.Diagnostics.Process
  $node.StartInfo.FileName = 'C:\Program Files\nodejs\node.exe'
  $node.StartInfo.WorkingDirectory = $PSScriptRoot
  $node.StartInfo.Arguments = 'publicar.mjs publish'
  $node.StartInfo.UseShellExecute = $false
  Write-Host 'Primero se consulta Core. Si se solicita referencia, confirma SOLO si se verifico que CCC y otros consumidores no cambian registros con este ensayo. Ante duda pulsa Enter en blanco para cancelar.' -ForegroundColor Yellow
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try {
    $node.StartInfo.EnvironmentVariables['ISOTOOLS_API_KEY'] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $null = $node.Start()
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secret.Dispose()
    $node.StartInfo.EnvironmentVariables.Remove('ISOTOOLS_API_KEY')
  }
  $node.WaitForExit()
} catch { Write-Host 'Entrada cancelada o proceso no disponible.' -ForegroundColor Yellow }
Write-Host 'Pulsa Enter para cerrar.'
$null = Read-Host
