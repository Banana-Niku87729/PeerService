# Windows版を作る。できたセットアップは dist\PeerLINE-Setup.exe
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$out = Join-Path $root 'PeerLINE\bin\Release\net48'
$dist = Join-Path (Split-Path $root) 'dist'

if (Test-Path $out) { Remove-Item $out -Recurse -Force }
dotnet build (Join-Path $root 'PeerLINE\PeerLINE.csproj') -c Release --nologo -v q
if ($LASTEXITCODE) { throw 'アプリを作れませんでした' }
Get-ChildItem $out -Recurse -Include *.xml, *.pdb, *Wpf.dll | Remove-Item

$zip = Join-Path $root 'Setup\payload.zip'
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive (Join-Path $out '*') $zip
dotnet build (Join-Path $root 'Setup\Setup.csproj') -c Release --nologo -v q
if ($LASTEXITCODE) { throw 'セットアップを作れませんでした' }

New-Item -ItemType Directory -Force $dist | Out-Null
Copy-Item (Join-Path $root 'Setup\bin\Release\net48\PeerLINE-Setup.exe') $dist -Force
Get-Item (Join-Path $dist 'PeerLINE-Setup.exe') | Select-Object Name, Length
