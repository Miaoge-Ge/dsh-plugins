param([ValidatePattern('^[A-Za-z0-9_-]+$')][string]$Profile = 'desktop')
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$plugins = @('dsh-session-cost', 'dsh-theme-atelier', 'dsh-code-mode-preset', 'dsh-todo-widget', 'dsh-scratch-lab', 'dsh-version-updater')
$paths = @($plugins | ForEach-Object { (Resolve-Path -LiteralPath (Join-Path $repoRoot $_)).Path })
# Desktop's bundled CLI can manage the desktop profile even when dsh is not on PATH.
$dshCommand = $null
if ($Profile -eq 'desktop' -and $env:DSH_PROFILE -eq 'desktop' -and $env:DSH_NODE_EXECUTABLE) {
    $bundledCli = Join-Path (Split-Path -Parent $env:DSH_NODE_EXECUTABLE) 'resources/runtime/cli/bin/dsh.cmd'
    if (Test-Path -LiteralPath $bundledCli -PathType Leaf) { $dshCommand = $bundledCli }
}
if (-not $dshCommand) {
    $dshCommand = (Get-Command dsh -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $dshCommand) { throw 'DSH CLI not found. Use Plugins > Add plugin in Desktop, or install the Desktop CLI on PATH.' }
}
& $dshCommand plugin --profile $Profile add @paths
if ($LASTEXITCODE -ne 0) { throw "Plugin linking failed: exit $LASTEXITCODE" }
Write-Output 'All six plugins are linked. Restart DeepSeek Harness to load them.'
