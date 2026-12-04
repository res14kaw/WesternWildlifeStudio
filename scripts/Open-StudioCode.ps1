# Start the Studio editor with the installed tools and a clean process environment.
# Close existing VS Code windows first when using this to repair inherited PATH.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$toolsRoot = Join-Path $env:LOCALAPPDATA 'WesternWildlifeStudio\tools'
$nodeRoot = Join-Path $toolsRoot 'node-v26.14.0-win-x64'
$venvScripts = Join-Path $projectRoot '.venv\Scripts'
$env:Path = "C:\Program Files\Git\cmd;$venvScripts;$nodeRoot;$machinePath;$userPath"
# Temporary Git configuration injected by a caller can lose empty values when
# Electron starts child processes. Ordinary Git config and gh credentials stay intact.
Get-ChildItem Env: | Where-Object Name -Match '^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$' | ForEach-Object {
    Remove-Item -LiteralPath ('Env:' + $_.Name)
}
# These belong to the calling desktop session, not a standalone VS Code agent.
# Let the extension use its own managed Windows setup and permission selection.
foreach ($variable in @('CODEX_PERMISSION_PROFILE', 'CODEX_WINDOWS_REGISTERED_CORE', 'CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY')) {
    Remove-Item -LiteralPath ('Env:' + $variable) -ErrorAction SilentlyContinue
}
$codeExecutable = Join-Path $env:LOCALAPPDATA 'Programs\Microsoft VS Code\Code.exe'
if (-not (Test-Path -LiteralPath $codeExecutable)) { throw 'Visual Studio Code is not installed at its expected location.' }
& $codeExecutable --new-window $projectRoot
