param([ValidatePattern('^[a-p]{32}$')][string]$ExtensionId = 'fjbddblikllmcgopjhjbnmapgjgpipge')
$ErrorActionPreference = 'Stop'
$installRoot = Join-Path $env:LOCALAPPDATA 'YouTube Cacher\NativeHost'
$executable = Join-Path $installRoot 'YouTubeCacher.NativeHost.exe'
$manifestPath = Join-Path $installRoot 'com.youtube_cacher.downloader.json'
$hostName = 'com.youtube_cacher.downloader'

$compiler = @('C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe', 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe') | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $compiler) { throw 'The Windows .NET Framework C# compiler was not found.' }
New-Item -ItemType Directory -Force -Path $installRoot | Out-Null
$source = Join-Path $PSScriptRoot 'Program.cs'
& $compiler /nologo /target:exe /optimize+ "/out:$executable" /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll $source
if ($LASTEXITCODE -ne 0) { throw 'Native helper build failed.' }
if (-not (Test-Path -LiteralPath $executable)) { throw "Native helper executable not found: $executable" }

$manifest = @{
  name = $hostName
  description = 'YouTube Cacher local downloader'
  path = $executable
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($manifestPath, $manifest, (New-Object System.Text.UTF8Encoding($false)))
$registryPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
New-Item -Path $registryPath -Force | Out-Null
Set-Item -Path $registryPath -Value $manifestPath
Write-Host "Native helper installed. yt-dlp is checked on first download and fetched from the official yt-dlp GitHub release if missing."
Write-Host "Chrome extension ID: $ExtensionId"
Write-Host 'Restart Chrome after reloading the extension.'
