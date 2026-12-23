param(
  [string]$OutDir = "release",
  [string]$PluginName = "cloud-soul"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$AbsOutDir = Join-Path $RepoRoot $OutDir
$ZipPath = Join-Path $AbsOutDir "$PluginName-bundle.zip"
$StageRoot = Join-Path $env:TEMP ("cloud-soul-pack-" + [guid]::NewGuid().ToString("N"))
$StagePlugin = Join-Path $StageRoot $PluginName

Write-Host "[CloudSoul] Building latest TypeScript output..."
Push-Location $RepoRoot
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "Build failed." }
} finally {
  Pop-Location
}

New-Item -ItemType Directory -Force -Path $AbsOutDir | Out-Null
New-Item -ItemType Directory -Force -Path $StagePlugin | Out-Null

try {
  Write-Host "[CloudSoul] Staging self-contained plugin bundle (no secrets included)..."
  $entries = @(
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "package.json",
    "package-lock.json",
    "README.md",
    "assets",
    "dist",
    "node_modules",
    "rules",
    "sidecars",
    "skills"
  )

  foreach ($entry in $entries) {
    $src = Join-Path $RepoRoot $entry
    $dst = Join-Path $StagePlugin $entry
    if (Test-Path $src) {
      if (Test-Path $src -PathType Container) {
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        robocopy "$src" "$dst" /E /NFL /NDL /NJH /NJS /NC /NS | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $entry" }
      } else {
        Copy-Item -Force $src $dst
      }
    }
  }

  # Standalone install.ps1 inside bundle (zero npm/tsc required on target PC)
  $installerPs1 = @'
param([string]$PluginName = "cloud-soul")
$ErrorActionPreference = "Stop"
$BundleDir = Join-Path $PSScriptRoot $PluginName
if (-not (Test-Path $BundleDir)) { throw "Bundle directory not found: $BundleDir" }

$nodeVer = & node -v 2>$null
if (-not $nodeVer) {
  throw "Node.js (>= 22.5) is required. Please install Node.js LTS first."
}
Write-Host "[CloudSoul] Detected Node.js $nodeVer"

$PluginsDir = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$TargetDir = Join-Path $PluginsDir $PluginName
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

Write-Host "[CloudSoul] Installing to $TargetDir ..."
robocopy "$BundleDir" "$TargetDir" /MIR /NFL /NDL /NJH /NJS /NC /NS | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Installation failed (robocopy exit $LASTEXITCODE)." }

Write-Host ""
Write-Host "[CloudSoul] Installed successfully!"
Write-Host "1. Open or restart Antigravity."
Write-Host "2. Enable CloudSoul in Customizations (customization://$PluginName)."
Write-Host "3. Open CloudSoul Console -> Cloud tab -> Paste your pairing code and click Import."
'@
  Set-Content -Path (Join-Path $StageRoot "install.ps1") -Value $installerPs1 -Encoding UTF8

  # Double-clickable Windows .bat launcher
  $installerBat = @'
@echo off
chcp 65001 >nul
powershell -ExecutionPolicy Bypass -File "%~dp0install.ps1"
echo.
pause
'@
  Set-Content -Path (Join-Path $StageRoot "双击安装-CloudSoul.bat") -Value $installerBat -Encoding UTF8

  if (Test-Path $ZipPath) {
    Remove-Item -Force $ZipPath
  }

  Write-Host "[CloudSoul] Compressing bundle to $ZipPath ..."
  Compress-Archive -Path (Join-Path $StageRoot "*") -DestinationPath $ZipPath -CompressionLevel Optimal

  $sizeMB = [Math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
  Write-Host "[CloudSoul] Release bundle ready: $ZipPath ($sizeMB MB)"
} finally {
  Remove-Item -Recurse -Force $StageRoot -ErrorAction SilentlyContinue
}
