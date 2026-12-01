param([switch]$CheckOnly)
$ErrorActionPreference = 'Stop'
# Only the legacy development overlay; never touch other Electron or Node apps.
$legacy = @(Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" | Where-Object {
    $exe = $_.ExecutablePath
    if (!$exe -or $exe -notmatch '(?i)\\SC-Bug-Overlay\\node_modules\\electron\\dist\\electron\.exe$' -or $_.CommandLine -match '(?i)--type=') { return $false }
    $root = Split-Path (Split-Path (Split-Path (Split-Path $exe -Parent) -Parent) -Parent) -Parent
    try { return (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).name -eq 'sc-bug-overlay' } catch { return $false }
})
if (!$legacy.Count) { exit 0 }
if ($CheckOnly) { exit 2 }
foreach ($entry in $legacy) {
    $overlayProcess = Get-Process -Id $entry.ProcessId -ErrorAction SilentlyContinue
    if (!$overlayProcess) { continue }
    # Normal window close runs the overlay's recorder shutdown and cleanup.
    if (!$overlayProcess.CloseMainWindow()) { exit 3 }
    if (!$overlayProcess.WaitForExit(10000)) { exit 3 }
}
exit 0
