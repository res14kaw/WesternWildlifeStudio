[CmdletBinding()]
param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
$executable = Join-Path $env:LOCALAPPDATA 'Programs\western-wildlife-studio\Western Wildlife Studio.exe'

try {
    if (-not (Test-Path -LiteralPath $executable -PathType Leaf)) {
        throw 'Install Western Wildlife Studio with its Windows MSI and try again.'
    }
    if ($CheckOnly) {
        [PSCustomObject]@{ Executable = $executable; Installed = $true } | ConvertTo-Json
        return
    }
    Start-Process -FilePath $executable -WorkingDirectory (Split-Path -Parent $executable) -WindowStyle Hidden
} catch {
    if ($CheckOnly) { throw }
    $shell = New-Object -ComObject WScript.Shell
    $shell.Popup($_.Exception.Message, 0, 'Western Wildlife Studio', 16) | Out-Null
    exit 1
}
