$ErrorActionPreference = 'Stop'
$registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.youtube_cacher.downloader'
if (Test-Path -LiteralPath $registryPath) { Remove-Item -LiteralPath $registryPath -Force }
Write-Host 'Native host registration removed. Downloaded videos and the helper files were left in place.'
