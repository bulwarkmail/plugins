<#
Start the plugin test environment, wait for health and seed it.

  .\up.ps1           Stalwart, Nextcloud, Paperless, Vikunja, mocks
  .\up.ps1 -WithAI   the same plus Ollama with a small model

Safe to run again: containers are reused and the seeds are idempotent.
#>
param([switch]$WithAI)
# Native tools write progress to stderr; with 'Stop' PowerShell 5.1 would
# treat that as an error once output is redirected. Exit codes are checked.
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot

# python3 can be the Microsoft Store stub, which only opens the Store: take
# the first one that runs.
$python = $null
foreach ($name in @('python', 'python3', 'py')) {
    $candidate = Get-Command $name -ErrorAction SilentlyContinue
    if ($null -eq $candidate) { continue }
    & $candidate.Source -c 'import sys; sys.exit(sys.version_info < (3, 8))' 2>$null
    if ($LASTEXITCODE -eq 0) { $python = $candidate; break }
}
if ($null -eq $python) { throw 'Python 3.8 or newer is needed for the seed scripts' }
$env:PYTHON = $python.Source

if (-not (Test-Path 'stalwart/stalwart-cli')) {
    Write-Host 'Fetching stalwart-cli for the Stalwart image'
    # Needs bash (Git Bash); it unpacks with the Python found above.
    & bash stalwart/prepare-stalwart-cli.sh
    if (-not (Test-Path 'stalwart/stalwart-cli')) { throw 'stalwart/stalwart-cli is missing' }
}

$composeArgs = @()
$seedArgs = @()
if ($WithAI) {
    $composeArgs = @('--profile', 'ai')
    $seedArgs = @('--with-ai')
}

& docker compose @composeArgs up -d --build --wait --wait-timeout 600
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed ($LASTEXITCODE)" }
& $python.Source seed/seed_all.py @seedArgs
if ($LASTEXITCODE -ne 0) { throw "seeding failed ($LASTEXITCODE)" }
