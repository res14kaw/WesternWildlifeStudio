param([Parameter(Mandatory)][ValidateSet('Start','Verify','Preview')][string]$Action,[string]$ProjectId)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$toolsDir=Join-Path $env:LOCALAPPDATA 'WesternWildlifeStudio/tools'
$runtime=Join-Path $toolsDir 'node-v26.14.0-win-x64'
$media=Join-Path $toolsDir 'ffmpeg-9.1-essentials_build/bin'
$env:Path="$runtime;$media;$env:Path"
$npm=(Get-Command npm.cmd -ErrorAction Stop).Source
$node=(Get-Command node.exe -ErrorAction Stop).Source
$env:WWS_FFMPEG=(Get-Command ffmpeg.exe -ErrorAction Stop).Source
$env:WWS_FFPROBE=(Get-Command ffprobe.exe -ErrorAction Stop).Source
$env:NEXT_TELEMETRY_DISABLED='1'

if($Action -eq 'Verify'){
    if($ProjectId){ & $node 'scripts/verify-upgrade.mjs' "--id=$ProjectId" }
    else { & $node 'scripts/verify-upgrade.mjs' }
    exit $LASTEXITCODE
}
if($Action -eq 'Preview'){
    & $npm exec --yes --package=@remotion/cli@4.0.548 -- remotion studio src/video/index.jsx --port=3457 --no-open
    exit $LASTEXITCODE
}
$listener=Get-NetTCPConnection -LocalPort 3456 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if($listener){
    $ownerProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
    $identity=Invoke-RestMethod 'http://127.0.0.1:3456/api/health' -TimeoutSec 4
    $snapshot=Invoke-RestMethod 'http://127.0.0.1:3456/api/studio' -TimeoutSec 5
    if($identity.app -ne 'Western Wildlife Studio' -or $ownerProcess.Name -ne 'node.exe'){
        throw 'Port 3456 is in use by another program.'
    }
    if($snapshot.projects | Where-Object { $_.status -in 'queued','preparing','rendering','swapping' -or $_.youtubeUpload.state -eq 'uploading' }){
        throw 'Allow the active export or YouTube transfer to finish before rebuilding.'
    }
    Stop-Process -Id $listener.OwningProcess -ErrorAction Stop
    Wait-Process -Id $listener.OwningProcess -Timeout 10 -ErrorAction SilentlyContinue
}
& $npm run build
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
& $npm run start
exit $LASTEXITCODE
