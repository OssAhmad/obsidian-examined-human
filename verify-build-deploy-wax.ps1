[CmdletBinding()]
param(
    [switch]$SkipDeploy,
    [string]$WaxPluginPath = (Join-Path $PSScriptRoot '..\..\ossaWaxVault\.obsidian\plugins\examined-human')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-CheckedCommand {
    param(
        [string]$Label,
        [string]$Executable,
        [string[]]$Arguments
    )

    Write-Host "`n==> $Label" -ForegroundColor Cyan
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Label failed with exit code $LASTEXITCODE. Deployment was not started."
    }
}

Push-Location -LiteralPath $PSScriptRoot
try {
    Invoke-CheckedCommand -Label 'Automated tests' -Executable npm.cmd -Arguments @('test')
    Invoke-CheckedCommand -Label 'Production build (includes TypeScript check)' -Executable npm.cmd -Arguments @('run', 'build')
    Invoke-CheckedCommand -Label 'Release metadata check' -Executable node.exe -Arguments @('scripts/check-release.mjs')
    Invoke-CheckedCommand -Label 'Bundled analytics worker smoke test' -Executable node.exe -Arguments @('scripts/verify-analytics-worker.mjs')

    if ($SkipDeploy) {
        Write-Host "`nChecks and build passed." -ForegroundColor Green
        return
    }

    $targetRoot = [System.IO.Path]::GetFullPath($WaxPluginPath).TrimEnd('\', '/')
    $expectedSuffix = '\.obsidian\plugins\examined-human'
    if (-not $targetRoot.EndsWith($expectedSuffix, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "The deployment folder must end with '$expectedSuffix'."
    }
    if (-not (Test-Path -LiteralPath $targetRoot -PathType Container)) {
        throw "Wax Vault plugin folder does not exist: $targetRoot"
    }

    $artifacts = @('main.js', 'manifest.json', 'styles.css')
    $hashes = @{}
    foreach ($artifact in $artifacts) {
        $hashes[$artifact] = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $artifact) -Algorithm SHA256).Hash
    }

    $settingsPath = Join-Path $targetRoot 'data.json'
    $settingsHash = if (Test-Path -LiteralPath $settingsPath -PathType Leaf) {
        (Get-FileHash -LiteralPath $settingsPath -Algorithm SHA256).Hash
    }

    Write-Host "`n==> Deploying to $targetRoot" -ForegroundColor Cyan
    foreach ($artifact in $artifacts) {
        $source = Join-Path $PSScriptRoot $artifact
        $destination = Join-Path $targetRoot $artifact
        Copy-Item -LiteralPath $source -Destination $destination -Force
        if ((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -ne $hashes[$artifact]) {
            throw "Hash verification failed for $artifact."
        }
        Write-Host "    $artifact  $($hashes[$artifact])"
    }

    $deployedSettingsHash = if (Test-Path -LiteralPath $settingsPath -PathType Leaf) {
        (Get-FileHash -LiteralPath $settingsPath -Algorithm SHA256).Hash
    }
    if ($settingsHash -ne $deployedSettingsHash) {
        throw 'Wax Vault settings changed during deployment.'
    }

    Write-Host "`nChecks passed. Wax Vault deployment verified." -ForegroundColor Green
} finally {
    Pop-Location
}
