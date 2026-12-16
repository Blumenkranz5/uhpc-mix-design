param(
  [int]$Port = 3000,
  [switch]$NoOpen
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $RootDir.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
  $RootPrefix = $RootDir + [System.IO.Path]::DirectorySeparatorChar
} else {
  $RootPrefix = $RootDir
}

$MimeTypes = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.mjs'  = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.md'   = 'text/markdown; charset=utf-8'
  '.txt'  = 'text/plain; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.webp' = 'image/webp'
  '.ico'  = 'image/x-icon'
  '.wasm' = 'application/wasm'
  '.bcmap'= 'application/octet-stream'
  '.gz'   = 'application/gzip'
  '.csv'  = 'text/csv; charset=utf-8'
}

$listener = $null
$activePort = $Port
for ($p = $Port; $p -le ($Port + 20); $p++) {
  try {
    $tryListener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p)
    $tryListener.Start()
    $listener = $tryListener
    $activePort = $p
    break
  } catch {
    if ($tryListener) {
      try { $tryListener.Stop() } catch {}
    }
  }
}

if (-not $listener) {
  Write-Host "❌ 无法启动本地服务：端口 $Port ~ $($Port + 20) 均被占用。" -ForegroundColor Red
  exit 1
}

$url = "http://127.0.0.1:$activePort/index.html"
Write-Host ""
Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "🚀 UHPC 最紧密堆积三维可视化系统 (零依赖离线模式)" -ForegroundColor Green
Write-Host "📡 访问地址: $url" -ForegroundColor White
Write-Host "📂 项目目录: $RootDir" -ForegroundColor Gray
Write-Host "⚠️  使用期间请勿关闭此窗口；按 Ctrl+C 可停止服务。" -ForegroundColor Yellow
Write-Host "======================================================" -ForegroundColor Cyan
Write-Host ""

if (-not $NoOpen) {
  try {
    Start-Process $url
  } catch {
    Write-Host "请手动在浏览器中打开: $url" -ForegroundColor Yellow
  }
}

function Send-HttpResponse {
  param(
    [System.Net.Sockets.NetworkStream]$Stream,
    [int]$StatusCode,
    [string]$StatusText,
    [string]$ContentType,
    [byte[]]$BodyBytes
  )
  $headerText = "HTTP/1.1 $StatusCode $StatusText`r`nContent-Type: $ContentType`r`nContent-Length: $($BodyBytes.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
  $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headerText)
  $Stream.Write($headerBytes, 0, $headerBytes.Length)
  if ($BodyBytes.Length -gt 0) {
    $Stream.Write($BodyBytes, 0, $BodyBytes.Length)
  }
  $Stream.Flush()
}

try {
  $buffer = New-Object byte[] 8192
  while ($true) {
    $client = $listener.AcceptTcpClient()
    $stream = $null
    try {
      $client.ReceiveTimeout = 1500
      $client.SendTimeout = 5000
      $stream = $client.GetStream()

      $reqBuilder = [System.Text.StringBuilder]::new()
      $headerDone = $false
      while (-not $headerDone) {
        $bytesRead = 0
        try {
          $bytesRead = $stream.Read($buffer, 0, $buffer.Length)
        } catch {
          break
        }
        if ($bytesRead -le 0) { break }
        $chunk = [System.Text.Encoding]::ASCII.GetString($buffer, 0, $bytesRead)
        [void]$reqBuilder.Append($chunk)
        if ($reqBuilder.ToString().Contains("`r`n`r`n")) {
          $headerDone = $true
        }
        if ($reqBuilder.Length -gt 32768) { break }
      }

      $rawReq = $reqBuilder.ToString()
      if ([string]::IsNullOrWhiteSpace($rawReq)) { continue }

      $firstLine = ($rawReq -split "`r`n")[0]
      $parts = $firstLine -split ' '
      if ($parts.Length -lt 2) { continue }

      $method = $parts[0].ToUpperInvariant()
      $rawTarget = $parts[1]
      $qIndex = $rawTarget.IndexOf('?')
      if ($qIndex -ge 0) {
        $rawTarget = $rawTarget.Substring(0, $qIndex)
      }

      $decodedPath = [System.Uri]::UnescapeDataString($rawTarget)
      if ([string]::IsNullOrEmpty($decodedPath) -or $decodedPath -eq '/') {
        $decodedPath = '/index.html'
      }

      $relPath = $decodedPath.TrimStart('/').Replace('/', [System.IO.Path]::DirectorySeparatorChar)
      $candidatePath = [System.IO.Path]::GetFullPath((Join-Path $RootDir $relPath))

      if (-not ($candidatePath.Equals($RootDir, [System.StringComparison]::OrdinalIgnoreCase) -or $candidatePath.StartsWith($RootPrefix, [System.StringComparison]::OrdinalIgnoreCase))) {
        $errBytes = [System.Text.Encoding]::UTF8.GetBytes('403 Forbidden')
        Send-HttpResponse -Stream $stream -StatusCode 403 -StatusText 'Forbidden' -ContentType 'text/plain; charset=utf-8' -BodyBytes $errBytes
        continue
      }

      if (-not [System.IO.File]::Exists($candidatePath)) {
        $notFoundBytes = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $decodedPath")
        Send-HttpResponse -Stream $stream -StatusCode 404 -StatusText 'Not Found' -ContentType 'text/plain; charset=utf-8' -BodyBytes $notFoundBytes
        continue
      }

      $ext = [System.IO.Path]::GetExtension($candidatePath).ToLowerInvariant()
      $contentType = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { 'application/octet-stream' }
      if ($method -eq 'HEAD') {
        $fileLen = (Get-Item -LiteralPath $candidatePath).Length
        $headerText = "HTTP/1.1 200 OK`r`nContent-Type: $contentType`r`nContent-Length: $fileLen`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
        $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headerText)
        $stream.Write($headerBytes, 0, $headerBytes.Length)
        $stream.Flush()
      } else {
        $fileBytes = [System.IO.File]::ReadAllBytes($candidatePath)
        Send-HttpResponse -Stream $stream -StatusCode 200 -StatusText 'OK' -ContentType $contentType -BodyBytes $fileBytes
      }
    } catch {
      # 忽略浏览器预连接断开等瞬时 Socket 异常
    } finally {
      if ($stream) { try { $stream.Close() } catch {} }
      if ($client) { try { $client.Close() } catch {} }
    }
  }
} finally {
  if ($listener) {
    try { $listener.Stop() } catch {}
  }
}
