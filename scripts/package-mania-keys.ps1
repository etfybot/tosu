[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string] $Destination,
    [string] $OverlayDirectory
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$program = Join-Path $projectRoot 'packages/tosu/dist/tosu.exe'
if (-not $OverlayDirectory) {
    $OverlayDirectory = Join-Path $projectRoot 'packages/ingame-overlay/pack/win-unpacked'
}
$counter = Join-Path $projectRoot 'static/mania-keys'

foreach ($required in @($program, (Join-Path $OverlayDirectory 'tosu-ingame-overlay.exe'), (Join-Path $counter 'index.html'))) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
        throw "Required build output is missing: $required"
    }
}
if (Test-Path -LiteralPath $Destination) {
    throw 'Use a fresh destination directory.'
}

$staticPath = Join-Path $Destination 'static'
New-Item -ItemType Directory -Path $staticPath -Force | Out-Null
Copy-Item -LiteralPath $program -Destination $Destination
Copy-Item -LiteralPath $counter -Destination $staticPath -Recurse
Copy-Item -LiteralPath $OverlayDirectory -Destination (Join-Path $Destination 'game-overlay') -Recurse
$version = (Get-Content -LiteralPath (Join-Path $projectRoot 'packages/tosu/package.json') -Raw | ConvertFrom-Json).version
Set-Content -LiteralPath (Join-Path $Destination 'game-overlay/version') -Value $version -Encoding ascii
Copy-Item -LiteralPath (Join-Path $projectRoot 'README.mania-keys.md'), (Join-Path $projectRoot 'LICENSE') -Destination $Destination

@'
ENABLE_AUTOUPDATE=false
ENABLE_INGAME_OVERLAY=true
SERVER_IP=127.0.0.1
SERVER_PORT=24050
STATIC_FOLDER_PATH=./static
'@ | Set-Content -LiteralPath (Join-Path $Destination 'tosu.env') -Encoding ascii
