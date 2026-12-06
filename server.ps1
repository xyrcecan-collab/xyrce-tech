param(
    [int]$Port = 8080,
    [switch]$OpenBrowser
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PublicDir = [System.IO.Path]::GetFullPath((Join-Path $RootDir 'public'))
$ProjectsDir = [System.IO.Path]::GetFullPath((Join-Path $RootDir 'projects'))
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path -LiteralPath $ProjectsDir)) {
    New-Item -ItemType Directory -Path $ProjectsDir -Force | Out-Null
}
if (-not (Test-Path -LiteralPath $PublicDir)) {
    New-Item -ItemType Directory -Path $PublicDir -Force | Out-Null
}

$CustomCatalogPath = Join-Path $ProjectsDir '_custom_catalog.json'
$SettingsPath = Join-Path $ProjectsDir '_settings.json'

$MimeTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.mjs'  = 'application/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.svg'  = 'image/svg+xml; charset=utf-8'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.jpeg' = 'image/jpeg'
    '.ico'  = 'image/x-icon'
    '.txt'  = 'text/plain; charset=utf-8'
    '.csv'  = 'text/csv; charset=utf-8'
    '.xls'  = 'application/vnd.ms-excel; charset=utf-8'
}

function Send-Bytes {
    param(
        [System.Net.HttpListenerResponse]$Response,
        [byte[]]$Bytes,
        [int]$StatusCode = 200,
        [string]$ContentType = 'application/octet-stream'
    )
    $Response.StatusCode = $StatusCode
    $Response.ContentType = $ContentType
    $Response.Headers['Cache-Control'] = 'no-store'
    $Response.ContentLength64 = $Bytes.Length
    $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
}

function Send-Text {
    param(
        [System.Net.HttpListenerResponse]$Response,
        [string]$Text,
        [int]$StatusCode = 200,
        [string]$ContentType = 'application/json; charset=utf-8'
    )
    $bytes = $Utf8NoBom.GetBytes($Text)
    Send-Bytes -Response $Response -Bytes $bytes -StatusCode $StatusCode -ContentType $ContentType
}

function Send-JsonError {
    param(
        [System.Net.HttpListenerResponse]$Response,
        [int]$StatusCode,
        [string]$Message
    )
    $payload = @{ ok = $false; error = $Message } | ConvertTo-Json -Compress
    Send-Text -Response $Response -Text $payload -StatusCode $StatusCode -ContentType 'application/json; charset=utf-8'
}

function Read-RequestBody {
    param([System.Net.HttpListenerRequest]$Request)
    $reader = New-Object System.IO.StreamReader($Request.InputStream, [System.Text.Encoding]::UTF8)
    try {
        return $reader.ReadToEnd()
    }
    finally {
        $reader.Close()
    }
}

if ($OpenBrowser) {
    try {
        $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -Method Get -TimeoutSec 1 -ErrorAction Stop
        if ($health -and $health.app -eq 'xyrce-tech') {
            Write-Host "Xyrce Tech already running at http://127.0.0.1:$Port/ — opening browser..." -ForegroundColor Green
            Start-Process "http://127.0.0.1:$Port/"
            exit 0
        }
    }
    catch {}
}

$listener = $null
$boundUrl = $null

for ($p = $Port; $p -le ($Port + 10); $p++) {
    $candidate = New-Object System.Net.HttpListener
    $url = "http://127.0.0.1:$p/"
    $candidate.Prefixes.Add($url)
    try {
        $candidate.Start()
        $listener = $candidate
        $boundUrl = $url
        break
    }
    catch {
        try { $candidate.Close() } catch {}
        Write-Host "Port $p unavailable, trying next..." -ForegroundColor Yellow
    }
}

if ($null -eq $listener) {
    Write-Error "Failed to bind HttpListener on ports $Port..$($Port + 10)."
    exit 1
}

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "  Xyrce Tech (Slate Tech Local CAD)" -ForegroundColor Cyan
Write-Host "  Server running at: $boundUrl" -ForegroundColor Green
Write-Host "  Projects dir: $ProjectsDir" -ForegroundColor Gray
Write-Host "  Press Ctrl+C to stop." -ForegroundColor Gray
Write-Host "==========================================" -ForegroundColor Cyan

if ($OpenBrowser) {
    Start-Process $boundUrl
}

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $req = $context.Request
        $resp = $context.Response

        try {
            $method = $req.HttpMethod.ToUpperInvariant()
            $rawPath = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)

            if ($method -eq 'OPTIONS') {
                $resp.StatusCode = 204
                $resp.Headers['Access-Control-Allow-Origin'] = '*'
                $resp.Headers['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS'
                $resp.Headers['Access-Control-Allow-Headers'] = 'Content-Type'
                continue
            }

            if ($rawPath -eq '/api/health' -and $method -eq 'GET') {
                Send-Text -Response $resp -Text '{"ok":true,"app":"xyrce-tech","version":"1.0.0"}' -StatusCode 200
                continue
            }

            if ($rawPath -eq '/api/projects' -and $method -eq 'GET') {
                $items = New-Object System.Collections.Generic.List[object]
                $files = Get-ChildItem -LiteralPath $ProjectsDir -Filter '*.json' -File -ErrorAction SilentlyContinue |
                    Where-Object { -not $_.Name.StartsWith('_') } |
                    Sort-Object LastWriteTimeUtc -Descending

                foreach ($f in $files) {
                    try {
                        $txt = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8)
                        $proj = $txt | ConvertFrom-Json
                        $rowsVal = if ($proj.enclosure -and $proj.enclosure.rows) { [int]$proj.enclosure.rows } else { 0 }
                        $mprVal = if ($proj.enclosure -and $proj.enclosure.modulesPerRow) { [int]$proj.enclosure.modulesPerRow } else { 0 }
                        $devCount = if ($proj.devices) { @($proj.devices).Count } else { 0 }
                        $wireCount = if ($proj.wires) { @($proj.wires).Count } else { 0 }
                        $idVal = if ($proj.id) { [string]$proj.id } else { [System.IO.Path]::GetFileNameWithoutExtension($f.Name) }
                        $nameVal = if ($proj.name) { [string]$proj.name } else { $idVal }
                        $updVal = if ($proj.updatedAt) { [string]$proj.updatedAt } else { $f.LastWriteTimeUtc.ToString('o') }

                        $items.Add([pscustomobject]@{
                            id            = $idVal
                            name          = $nameVal
                            updatedAt     = $updVal
                            rows          = $rowsVal
                            modulesPerRow = $mprVal
                            deviceCount   = $devCount
                            wireCount     = $wireCount
                        })
                    }
                    catch {
                        # Skip malformed JSON file
                    }
                }

                if ($items.Count -eq 0) {
                    $jsonOut = '[]'
                }
                elseif ($items.Count -eq 1) {
                    $jsonOut = '[' + ($items[0] | ConvertTo-Json -Depth 4 -Compress) + ']'
                }
                else {
                    $jsonOut = ($items.ToArray() | ConvertTo-Json -Depth 4 -Compress)
                }
                Send-Text -Response $resp -Text $jsonOut -StatusCode 200
                continue
            }

            if ($rawPath -eq '/api/projects' -and $method -eq 'POST') {
                $body = Read-RequestBody -Request $req
                if ([string]::IsNullOrWhiteSpace($body)) {
                    Send-JsonError -Response $resp -StatusCode 400 -Message 'Empty request body'
                    continue
                }
                $parsed = $body | ConvertFrom-Json
                $projId = [string]$parsed.id
                if ($projId -notmatch '^[a-zA-Z0-9_-]+$') {
                    Send-JsonError -Response $resp -StatusCode 400 -Message 'Invalid project id (allowed: a-z, A-Z, 0-9, _, -)'
                    continue
                }
                $targetPath = Join-Path $ProjectsDir ($projId + '.json')
                [System.IO.File]::WriteAllText($targetPath, $body, $Utf8NoBom)
                $okJson = (@{ ok = $true; id = $projId } | ConvertTo-Json -Compress)
                Send-Text -Response $resp -Text $okJson -StatusCode 200
                continue
            }

            if ($rawPath -match '^/api/projects/([a-zA-Z0-9_-]+)$') {
                $projId = $Matches[1]
                $targetPath = Join-Path $ProjectsDir ($projId + '.json')

                if ($method -eq 'GET') {
                    if (-not (Test-Path -LiteralPath $targetPath)) {
                        Send-JsonError -Response $resp -StatusCode 404 -Message 'Project not found'
                        continue
                    }
                    $content = [System.IO.File]::ReadAllText($targetPath, [System.Text.Encoding]::UTF8)
                    Send-Text -Response $resp -Text $content -StatusCode 200
                    continue
                }

                if ($method -eq 'DELETE') {
                    if (-not (Test-Path -LiteralPath $targetPath)) {
                        Send-JsonError -Response $resp -StatusCode 404 -Message 'Project not found'
                        continue
                    }
                    Remove-Item -LiteralPath $targetPath -Force
                    $delJson = (@{ ok = $true; id = $projId } | ConvertTo-Json -Compress)
                    Send-Text -Response $resp -Text $delJson -StatusCode 200
                    continue
                }
            }

            if ($rawPath -eq '/api/catalog') {
                if ($method -eq 'GET') {
                    if (Test-Path -LiteralPath $CustomCatalogPath) {
                        $catJson = [System.IO.File]::ReadAllText($CustomCatalogPath, [System.Text.Encoding]::UTF8)
                        if ([string]::IsNullOrWhiteSpace($catJson)) { $catJson = '[]' }
                    }
                    else {
                        $catJson = '[]'
                    }
                    Send-Text -Response $resp -Text $catJson -StatusCode 200
                    continue
                }
                if ($method -eq 'POST') {
                    $body = Read-RequestBody -Request $req
                    if ([string]::IsNullOrWhiteSpace($body)) { $body = '[]' }
                    $null = $body | ConvertFrom-Json
                    [System.IO.File]::WriteAllText($CustomCatalogPath, $body, $Utf8NoBom)
                    Send-Text -Response $resp -Text '{"ok":true}' -StatusCode 200
                    continue
                }
            }

            if ($rawPath -eq '/api/settings') {
                if ($method -eq 'GET') {
                    if (Test-Path -LiteralPath $SettingsPath) {
                        $setJson = [System.IO.File]::ReadAllText($SettingsPath, [System.Text.Encoding]::UTF8)
                        if ([string]::IsNullOrWhiteSpace($setJson)) { $setJson = '{}' }
                    }
                    else {
                        $setJson = '{}'
                    }
                    Send-Text -Response $resp -Text $setJson -StatusCode 200
                    continue
                }
                if ($method -eq 'POST') {
                    $body = Read-RequestBody -Request $req
                    if ([string]::IsNullOrWhiteSpace($body)) { $body = '{}' }
                    $null = $body | ConvertFrom-Json
                    [System.IO.File]::WriteAllText($SettingsPath, $body, $Utf8NoBom)
                    Send-Text -Response $resp -Text '{"ok":true}' -StatusCode 200
                    continue
                }
            }

            if ($rawPath.StartsWith('/api/')) {
                Send-JsonError -Response $resp -StatusCode 404 -Message 'API endpoint not found'
                continue
            }

            # Static file serving
            if ($rawPath.Contains('..')) {
                Send-Text -Response $resp -Text 'Forbidden' -StatusCode 403 -ContentType 'text/plain; charset=utf-8'
                continue
            }

            $rel = if ($rawPath -eq '/' -or [string]::IsNullOrEmpty($rawPath)) { 'index.html' } else { $rawPath.TrimStart('/') }
            $relOs = $rel -replace '/', '\'
            $candidateFile = [System.IO.Path]::GetFullPath((Join-Path $PublicDir $relOs))

            if (-not $candidateFile.StartsWith($PublicDir, [System.StringComparison]::OrdinalIgnoreCase)) {
                Send-Text -Response $resp -Text 'Forbidden' -StatusCode 403 -ContentType 'text/plain; charset=utf-8'
                continue
            }

            if ((Test-Path -LiteralPath $candidateFile -PathType Container)) {
                $candidateFile = Join-Path $candidateFile 'index.html'
            }

            if (-not (Test-Path -LiteralPath $candidateFile -PathType Leaf)) {
                Send-Text -Response $resp -Text 'Not Found' -StatusCode 404 -ContentType 'text/plain; charset=utf-8'
                continue
            }

            $ext = [System.IO.Path]::GetExtension($candidateFile).ToLowerInvariant()
            $ctype = if ($MimeTypes.ContainsKey($ext)) { $MimeTypes[$ext] } else { 'application/octet-stream' }
            $fileBytes = [System.IO.File]::ReadAllBytes($candidateFile)
            Send-Bytes -Response $resp -Bytes $fileBytes -StatusCode 200 -ContentType $ctype
        }
        catch {
            try {
                Send-JsonError -Response $resp -StatusCode 500 -Message $_.Exception.Message
            }
            catch {}
        }
        finally {
            try { $resp.Close() } catch {}
        }
    }
}
finally {
    if ($listener) {
        try { $listener.Stop() } catch {}
        try { $listener.Close() } catch {}
    }
}
