$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  throw "Bun غير مثبت أو غير موجود في PATH. ثبّت Bun ثم أعد تشغيل الملف."
}

Write-Host "SALEO: تجهيز المكتبات..."
bun install
if ($LASTEXITCODE -ne 0) { throw "فشل تثبيت مكتبات المشروع." }

Write-Host "SALEO: بناء واجهة البرنامج والخادم..."
bun run build
if ($LASTEXITCODE -ne 0) { throw "فشل بناء المشروع؛ لم يتم تشغيل نسخة غير مكتملة." }

Write-Host "SALEO: تجهيز قاعدة البيانات المحلية..."
bun run db:push
if ($LASTEXITCODE -ne 0) { throw "فشل تجهيز قاعدة البيانات؛ لم يتم تشغيل البرنامج." }

$dataRoot = Join-Path $env:LOCALAPPDATA "SALEO\data"
New-Item -ItemType Directory -Force -Path $dataRoot | Out-Null
$env:SALEO_DATABASE_PATH = Join-Path $dataRoot "saleo.sqlite"
$env:PORT = "8787"

$server = Start-Process -FilePath "bun" -ArgumentList @("run", "start") -WorkingDirectory $root -PassThru -WindowStyle Hidden
try {
  $ready = $false
  for ($i = 0; $i -lt 40; $i++) {
    if ($server.HasExited) { throw "خادم SALEO توقف أثناء بدء التشغيل." }
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:8787/health" -TimeoutSec 2
      if ($health.ok -eq $true) { $ready = $true; break }
    } catch {}
    Start-Sleep -Milliseconds 750
  }
  if (-not $ready) { throw "الخادم لم يصبح جاهزًا خلال المهلة المحددة." }
  Start-Process "http://127.0.0.1:8787/"
  Write-Host "SALEO يعمل محليًا. قاعدة البيانات محفوظة في: $env:SALEO_DATABASE_PATH"
  Write-Host "لإيقاف SALEO أغلق نافذة التشغيل هذه أو أوقف عملية Bun."
  Wait-Process -Id $server.Id
} finally {
  if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force }
}
