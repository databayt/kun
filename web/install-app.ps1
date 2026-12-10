# Kun desktop app - one-line install, no SmartScreen prompt.
#
#   irm https://kun.databayt.org/install-app.ps1 | iex
#
# Why no prompt: browsers add Mark-of-the-Web to downloads, and SmartScreen only checks
# marked files. Invoke-WebRequest does not add it. Per-user install: no administrator prompt.
# Works in Windows PowerShell 5.1 and pwsh.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

$base = if ($env:KUN_BASE_URL) { $env:KUN_BASE_URL } else { 'https://kun.databayt.org' }
$setup = Join-Path $env:TEMP 'Kun-windows-x64-setup.exe'

try {
    Write-Host '==> Downloading Kun'
    Invoke-WebRequest -UseBasicParsing -Uri "$base/download/windows" -OutFile $setup

    $running = Get-Process -Name 'Kun', 'machine' -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -and $_.Path -like '*\Kun\*' }
    if ($running) {
        Write-Host '==> Quitting the running Kun'
        $running | Stop-Process -Force
        Start-Sleep -Seconds 2
    }

    Write-Host '==> Installing Kun'
    $p = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "The installer exited with code $($p.ExitCode)." }

    # NSIS per-user default is %LOCALAPPDATA%\Kun; Tauri also uses %LOCALAPPDATA%\Programs\Kun.
    $exe = $null
    foreach ($dir in @("$env:LOCALAPPDATA\Kun", "$env:LOCALAPPDATA\Programs\Kun", "$env:ProgramFiles\Kun")) {
        foreach ($name in 'Kun.exe', 'machine.exe') {
            $c = Join-Path $dir $name
            if (Test-Path -LiteralPath $c) { $exe = $c; break }
        }
        if ($exe) { break }
    }
    if (-not $exe) {
        $hit = Get-ChildItem -Path $env:LOCALAPPDATA -Include 'Kun.exe', 'machine.exe' -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.DirectoryName -like '*\Kun*' } |
            Select-Object -First 1
        if ($hit) { $exe = $hit.FullName }
    }

    if ($exe) {
        Write-Host '==> Opening Kun'
        Start-Process -FilePath $exe
        Write-Host 'Done. Kun updates itself from now on.'
    } else {
        Write-Host 'Kun is installed. Open it from the Start menu.'
    }
}
finally {
    Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue
}
