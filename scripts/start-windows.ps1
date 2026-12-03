param(
  [switch]$Check,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $repo
try {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js 24 LTS is required.'
  }
  $nodeVersion = & node --version
  if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v24\.') {
    throw 'Switch to Node.js 24 LTS and retry.'
  }
  $npmVersion = & npm --version
  if ($LASTEXITCODE -ne 0 -or $npmVersion -notmatch '^\d+\.\d+\.\d+') {
    throw 'npm is unavailable. Repair the trusted Node.js installation and retry.'
  }
  if (-not (Test-Path -LiteralPath 'node_modules/tsx/package.json' -PathType Leaf) -or
      -not (Test-Path -LiteralPath 'node_modules/better-sqlite3/package.json' -PathType Leaf)) {
    throw 'Dependencies are missing. Run npm ci in the workbench repository.'
  }
  if (-not (Test-Path -LiteralPath '.env' -PathType Leaf)) {
    throw 'Create .env from .env.example and set BASE_URL, API_KEY, and MODEL_NAME.'
  }
  & node --env-file=.env --import tsx scripts/check-config.ts
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  if ($Check) {
    Write-Host 'Node, npm, dependencies, and configuration are ready.'
    exit 0
  }
  & npm run build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $nodeArgs = @('--env-file=.env', '--import', 'tsx', 'src/server/main.ts')
  if (-not $NoBrowser) { $nodeArgs += '--open-browser' }
  & node @nodeArgs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
