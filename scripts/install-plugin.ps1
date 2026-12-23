param(
  [switch]$Junction,
  [string]$PluginName = "cloud-soul"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PluginsDir = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$TargetDir = Join-Path $PluginsDir $PluginName

Write-Host "[CloudSoul] Building TypeScript project..."
Push-Location $RepoRoot
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "Build failed." }
} finally {
  Pop-Location
}

New-Item -ItemType Directory -Force -Path $PluginsDir | Out-Null

if (Test-Path $TargetDir) {
  $item = Get-Item $TargetDir -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    cmd /c rmdir "$TargetDir" | Out-Null
  } elseif ($Junction) {
    throw "Target directory already exists as a real folder: $TargetDir"
  }
}

if ($Junction) {
  Write-Host "[CloudSoul] Linking workspace as Junction -> $TargetDir"
  New-Item -ItemType Junction -Path $TargetDir -Target $RepoRoot | Out-Null
} else {
  Write-Host "[CloudSoul] Copying plugin bundle to $TargetDir..."
  New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
  $entries = @("plugin.json", "mcp_config.json", "hooks.json", "package.json", "package-lock.json", "README.md", "assets", "dist", "rules", "sidecars", "skills")
  $dstNodeModules = Join-Path $TargetDir "node_modules"
  $srcLock = Join-Path $RepoRoot "package-lock.json"
  $dstLock = Join-Path $TargetDir "package-lock.json"
  $needNodeModules = (-not (Test-Path $dstNodeModules)) -or (-not (Test-Path $dstLock)) -or ((Get-FileHash $srcLock).Hash -ne (Get-FileHash $dstLock).Hash)
  if ($needNodeModules) {
    $entries += "node_modules"
  }
  foreach ($entry in $entries) {
    $src = Join-Path $RepoRoot $entry
    $dst = Join-Path $TargetDir $entry
    if (Test-Path $src) {
      if (Test-Path $src -PathType Container) {
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        robocopy "$src" "$dst" /MIR /NFL /NDL /NJH /NJS /NC /NS | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $entry (exit code $LASTEXITCODE)" }
      } else {
        Copy-Item -Force $src $dst
      }
    }
  }
}

Write-Host "[CloudSoul] Installed successfully at: $TargetDir"
Write-Host "Open in Antigravity: customization://$PluginName"
