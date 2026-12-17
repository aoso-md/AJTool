$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$Host.UI.RawUI.WindowTitle = 'AJTool - Clave de Core - SOLO LECTURA'
Write-Host 'AJTool | ORCA Core | SOLO LECTURA' -ForegroundColor Cyan
Write-Host $PSScriptRoot
Write-Host 'Pega solo la clave con Ctrl+V o clic derecho. Veras asteriscos. Pulsa Enter.' -ForegroundColor Yellow
try {
  $secret = Read-Host 'ISOTOOLS_API_KEY' -AsSecureString
  if (!$secret.Length) {throw 'Sin entrada'}
  $node = New-Object System.Diagnostics.Process
  $node.StartInfo.FileName = 'C:\Program Files\nodejs\node.exe'
  $node.StartInfo.WorkingDirectory = $PSScriptRoot
  $node.StartInfo.Arguments = 'consultar-core.mjs'
  $node.StartInfo.UseShellExecute = $false
  $node.StartInfo.RedirectStandardInput = $true
  $null = $node.Start()
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try { $node.StandardInput.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) }
  finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $secret.Dispose()
    $node.StandardInput.Close()
  }
  $node.WaitForExit()
} catch { Write-Host 'No se completo la consulta.' -ForegroundColor Yellow }
Write-Host 'Pulsa Enter para cerrar.'
$null = Read-Host
