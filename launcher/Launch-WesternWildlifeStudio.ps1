[CmdletBinding()]
param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$runtime = Join-Path $env:LOCALAPPDATA 'WesternWildlifeStudio'
$log = Join-Path $runtime 'launcher.log'
$baseUrl = 'http://localhost:3456'
$healthUrl = "$baseUrl/api/health"
$mutex = [Threading.Mutex]::new($false, 'Local\WesternWildlifeStudio.Launcher')
$ownsMutex = $false
$server = $null
$serverReady = $false

function Write-LauncherLog([string]$Message) {
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss zzz'
    Add-Content -LiteralPath $log -Value "$stamp $Message" -Encoding utf8
}

function Find-Chrome {
    $candidates = @(
        $env:WWS_CHROME,
        (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
        (Join-Path ([Environment]::GetEnvironmentVariable('ProgramFiles(x86)')) 'Google\Chrome\Application\chrome.exe'),
        (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
    )
    $candidate = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
    if (-not $candidate) { throw 'Google Chrome was not found. Reinstall Chrome and try again.' }
    return [IO.Path]::GetFullPath($candidate)
}

function Get-AppHealth {
    try {
        $reply = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 3 -Headers @{ 'Cache-Control' = 'no-cache' }
        $body = $reply.Content | ConvertFrom-Json
        if ($body.app -ceq 'Western Wildlife Studio') { return 'ready' }
    } catch {
        return 'waiting'
    }
    return 'unrelated'
}

function Test-PortBusy {
    $client = [Net.Sockets.TcpClient]::new()
    try {
        $result = $client.BeginConnect('127.0.0.1', 3456, $null, $null)
        if (-not $result.AsyncWaitHandle.WaitOne(700)) { return $false }
        $client.EndConnect($result)
        return $true
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

try {
    $ownsMutex = $mutex.WaitOne(0)
    if (-not $ownsMutex) { exit 0 }
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $tools = Join-Path $env:LOCALAPPDATA 'WesternWildlifeStudio\tools'
    $portableNode = Join-Path $tools 'node-v26.14.0-win-x64'
    $portablePython = Join-Path $tools 'python312'
    $ffmpegBuild = Get-ChildItem -LiteralPath $tools -Directory -Filter 'ffmpeg-*-essentials_build' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1
    $ffmpegBin = if ($ffmpegBuild) { Join-Path $ffmpegBuild.FullName 'bin' } else { '' }
    $env:Path = "$portableNode;$portablePython;$ffmpegBin;$machinePath;$userPath"
    $env:WWS_PYTHON = Join-Path $portablePython 'python.exe'
    if ($ffmpegBin -and (Test-Path -LiteralPath (Join-Path $ffmpegBin 'ffmpeg.exe') -PathType Leaf) -and
        (Test-Path -LiteralPath (Join-Path $ffmpegBin 'ffprobe.exe') -PathType Leaf)) {
        $env:WWS_FFMPEG = Join-Path $ffmpegBin 'ffmpeg.exe'
        $env:WWS_FFPROBE = Join-Path $ffmpegBin 'ffprobe.exe'
    }
    $chrome = Find-Chrome
    $env:WWS_CHROME = $chrome
    $node = (Get-Command node.exe -ErrorAction Stop).Source
    $npm = (Get-Command npm.cmd -ErrorAction Stop).Source
    $next = Join-Path $root 'node_modules\next\dist\bin\next'
    if (-not (Test-Path -LiteralPath $next -PathType Leaf)) { throw 'Application components are missing. Complete the app setup first.' }
    if (-not (Test-Path -LiteralPath (Join-Path $root '.next\BUILD_ID') -PathType Leaf)) { throw 'The production app is not built yet. Complete the app build first.' }
    if ($CheckOnly) {
        [PSCustomObject]@{
            Root=$root; Node=$node; Npm=$npm; Python=$env:WWS_PYTHON
            Chrome=$chrome; FFmpeg=$env:WWS_FFMPEG; FFprobe=$env:WWS_FFPROBE
            Health=(Get-AppHealth); PortBusy=(Test-PortBusy); Log=$log
        } | ConvertTo-Json
        exit 0
    }
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    $health = Get-AppHealth
    if ($health -ne 'ready' -and (Test-PortBusy)) {
        throw 'Port 3456 is already in use by an application that did not identify as Western Wildlife Studio. Close that application and retry.'
    }
    if ($health -ne 'ready') {
        $stdout = Join-Path $runtime 'server.stdout.log'
        $stderr = Join-Path $runtime 'server.stderr.log'
        $arguments = '/d /s /c ""{0}" run start"' -f $npm
        $server = Start-Process -FilePath $env:ComSpec -ArgumentList $arguments -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
        Write-LauncherLog "Started production server process $($server.Id)."
        $deadline = (Get-Date).AddSeconds(90)
        do {
            $health = Get-AppHealth
            if ($health -eq 'ready') { break }
            if ($server.HasExited) { throw 'The application server stopped during startup. See server.stderr.log in the launcher log folder.' }
            Start-Sleep -Milliseconds 500
        } while ((Get-Date) -lt $deadline)
        if ($health -ne 'ready') { throw 'The application did not become ready within 90 seconds. See the server logs before trying again.' }
        $serverReady = $true
    }
    $profile = Join-Path $runtime 'chrome-profile'
    $existingWindow = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profile) } |
        ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue } |
        Where-Object { $_.MainWindowHandle -ne 0 } |
        Select-Object -First 1
    if ($existingWindow) {
        $shell = New-Object -ComObject WScript.Shell
        $shell.AppActivate($existingWindow.Id) | Out-Null
        Write-LauncherLog 'Activated the existing application window.'
        exit 0
    }
    $chromeArguments = '--app={0} --user-data-dir="{1}" --no-first-run --no-default-browser-check' -f $baseUrl, $profile
    Start-Process -FilePath $chrome -ArgumentList $chromeArguments -WorkingDirectory $root | Out-Null
    Write-LauncherLog 'Opened the ready application in a Chrome app window.'
} catch {
    if ($server -and -not $serverReady -and -not $server.HasExited) {
        $stopArguments = '/PID {0} /T /F' -f $server.Id
        Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\taskkill.exe') -ArgumentList $stopArguments -WindowStyle Hidden -Wait | Out-Null
    }
    Write-LauncherLog $_.Exception.Message
    if ($CheckOnly) { throw }
    $shell = New-Object -ComObject WScript.Shell
    $lines = @('Western Wildlife Studio could not open.', '', $_.Exception.Message, '', "Log: $log")
    $shell.Popup(($lines -join [Environment]::NewLine), 0, 'Western Wildlife Studio', 16) | Out-Null
    exit 1
} finally {
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
