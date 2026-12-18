# Collecte quotidienne puis rapport. Lancé chaque jour par la tâche planifiée « Veille Vinted ».
$ErrorActionPreference = 'Continue'
Set-Location -Path $PSScriptRoot
$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = 'node' }
& $node --no-warnings cli.js collect
& $node --no-warnings cli.js report
