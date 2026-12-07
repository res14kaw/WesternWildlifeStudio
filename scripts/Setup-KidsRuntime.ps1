[CmdletBinding()]
param (
    [string] $RuntimeRoot = $env:WWS_KIDS_RUNTIME,
    [string] $PythonSource = "$env:LOCALAPPDATA/Programs/western-wildlife-studio/resources/runtime/python",
    [string] $VoicePackages,
    [string] $ModelSource,
    [string] $RhubarbSource
)

$ErrorActionPreference = 'Stop'
if (-not $RuntimeRoot) { $RuntimeRoot = "$env:LOCALAPPDATA/WesternWildlifeStudio/kids-runtime" }
$destination = [IO.Path]::GetFullPath($RuntimeRoot)
$parent = Split-Path -Parent $destination
$leaf = Split-Path -Leaf $destination
if (-not $parent -or -not $leaf) { throw 'Choose a directory for the Kids Story runtime.' }

$modelName = 'kokoro-v1.0.int8.onnx'
$voicesName = 'voices-v1.0.bin'
$modelHash = 'ae315a79b623f244700e4afb9246c46a26066782e049ba174bf3ba433970ee9c'
$voicesHash = 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d'
$rhubarbHash = '9e289c6b5939ef6b306a61e8105ec721fd8d52b3ce950d08891ea3cc7df5718d'
$archiveHash = '62fa416a8d5e382a3828ee4bef358ce520d0b4cabdeaea75a7ac266d098d1fe3'

function Confirm-FileHash([string] $File, [string] $Expected) {
    if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $Expected) {
        throw "The downloaded or supplied file did not match its pinned SHA-256. $File"
    }
}

function Read-ToolStatus([string] $Directory) {
    $exe = Join-Path $Directory 'python/python.exe'
    $rh = Join-Path $Directory 'rhubarb/rhubarb.exe'
    Confirm-FileHash (Join-Path $Directory "models/$modelName") $modelHash
    Confirm-FileHash (Join-Path $Directory "models/$voicesName") $voicesHash
    Confirm-FileHash $rh $rhubarbHash
    & $exe -I -c 'import numpy, onnxruntime; from kokoro_onnx import Kokoro; assert "CPUExecutionProvider" in onnxruntime.get_available_providers()'
    if ($LASTEXITCODE -ne 0) { throw 'The local Kokoro Python dependencies did not pass the import check.' }
    & $rh --version
    if ($LASTEXITCODE -ne 0) { throw 'The local Rhubarb recognizer did not start.' }
}

if (Test-Path -LiteralPath $destination) {
    Read-ToolStatus $destination
    Write-Output "Kids Story runtime is already ready at $destination"
    return
}

$embed = (Resolve-Path -LiteralPath $PythonSource).Path
if (-not (Test-Path -LiteralPath (Join-Path $embed 'python312.zip') -PathType Leaf)) {
    throw 'Select the installed Studio Python 3.12 embeddable directory with -PythonSource.'
}
$null = New-Item -ItemType Directory -Path $parent -Force
$stageName = "$leaf.setup.$([Guid]::NewGuid().ToString('N'))"
$stage = Join-Path $parent $stageName
$stageFull = [IO.Path]::GetFullPath($stage)
$expectedParent = (Resolve-Path -LiteralPath $parent).Path
if ($stageFull -ne (Join-Path $expectedParent $stageName)) { throw 'The setup directory must stay next to the runtime.' }

try {
    $python = Join-Path $stage 'python'
    $packages = Join-Path $python 'Lib/site-packages'
    $models = Join-Path $stage 'models'
    $rh = Join-Path $stage 'rhubarb'
    $null = New-Item -ItemType Directory -Path $packages,$models,$rh
    Get-ChildItem -LiteralPath $embed -File | Where-Object {
        $_.Name -match '^(pythonw?\.exe|python312\.zip|[^.]+\.(dll|pyd|cat)|LICENSE\.txt)$'
    } | Copy-Item -Destination $python
    [IO.File]::WriteAllText((Join-Path $python 'python312._pth'), "python312.zip`n.`nLib/site-packages`n")

    if ($VoicePackages) {
        Get-ChildItem -LiteralPath $VoicePackages | Copy-Item -Destination $packages -Recurse
    } else {
        $installer = (Get-Command 'py.exe' -ErrorAction Stop).Source
        & $installer -3.12 -I -m pip --isolated install --disable-pip-version-check --no-compile `
            --only-binary=:all: --no-deps --target $packages --requirement (Join-Path $PSScriptRoot 'requirements-kids.txt')
        if ($LASTEXITCODE -ne 0) { throw 'The pinned Kids Story Python packages could not be installed.' }
    }

    foreach ($name in @($modelName, $voicesName)) {
        $file = Join-Path $models $name
        if ($ModelSource) {
            Copy-Item -LiteralPath (Join-Path $ModelSource $name) -Destination $file
        } else {
            Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.1/$name" -OutFile $file
        }
    }

    if (-not $RhubarbSource) {
        $archive = Join-Path $stage 'rhubarb.zip'
        $extract = Join-Path $stage 'rhubarb-unpack'
        $asset = 'Rhubarb-Lip-Sync-1.14.0-Windows'
        Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/DanielSWolf/rhubarb-lip-sync/releases/download/v1.14.0/$asset.zip" -OutFile $archive
        Confirm-FileHash $archive $archiveHash
        Expand-Archive -LiteralPath $archive -DestinationPath $extract
        $RhubarbSource = Join-Path $extract $asset
    }
    foreach ($entry in @('rhubarb.exe', 'res', 'LICENSE.md')) {
        Copy-Item -LiteralPath (Join-Path $RhubarbSource $entry) -Destination $rh -Recurse
    }

    Read-ToolStatus $stage
    [IO.File]::WriteAllText((Join-Path $stage 'sources.txt'), @'
Kokoro-82M voice models, Apache-2.0: https://huggingface.co/hexgrad/Kokoro-82M
Kokoro ONNX files: https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.1
Rhubarb Lip Sync 1.14.0, MIT and bundled dependencies: https://github.com/DanielSWolf/rhubarb-lip-sync/releases/tag/v1.14.0
'@)
    if ($archive) { Remove-Item -LiteralPath $archive }
    if ($extract) {
        if ((Resolve-Path -LiteralPath $extract).Path -ne (Join-Path $stageFull 'rhubarb-unpack')) { throw 'Unexpected extraction path.' }
        Remove-Item -LiteralPath $extract -Recurse
    }
    if ((Resolve-Path -LiteralPath $stage).Path -ne $stageFull -or (Test-Path -LiteralPath $destination)) {
        throw 'The destination changed during provisioning.'
    }
    Move-Item -LiteralPath $stageFull -Destination $destination
    Write-Output "Kids Story runtime is ready at $destination"
} finally {
    if ((Test-Path -LiteralPath $stage) -and (Resolve-Path -LiteralPath $stage).Path -eq $stageFull) {
        Remove-Item -LiteralPath $stageFull -Recurse -Force
    }
}
