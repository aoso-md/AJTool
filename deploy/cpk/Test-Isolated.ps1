$ErrorActionPreference='Stop'
$env:AJTOOL_TEST_CONTAINER='ajtool-durability-ci-'+[guid]::NewGuid().ToString('N')
$env:AJTOOL_TEST_POSTGRES_IMAGE='postgres:17'
$env:POSTGRES_PASSWORD=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$id=docker run --rm -d --label ajtool.durability-test=true --name $env:AJTOOL_TEST_CONTAINER -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD -e POSTGRES_USER=ajtool_migrator -e POSTGRES_DB=ajtool_test postgres:17
if ($LASTEXITCODE) {throw 'Could not start isolated database'}
try {
  $env:AJTOOL_TEST_PORT=(docker port $id 5432/tcp).Split(':')[-1]
  node "$PSScriptRoot/../../db/test/cpk-release.mjs"
  if ($LASTEXITCODE) {throw 'Isolated acceptance failed'}
} finally {docker stop $id | Out-Null; Remove-Item Env:POSTGRES_PASSWORD}
