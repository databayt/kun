# =============================================================================
# Kun - Windows Installer (terminal only, no dialogs)
# =============================================================================
# Bootstrap:  iwr https://kun.databayt.org/install.ps1 | iex
# Direct:     iwr https://raw.githubusercontent.com/databayt/kun/main/.claude/scripts/installer.ps1 | iex
#
# App-first by default (kun#254): installs and opens the Kun app, which runs the rest; the
# steps below are the fallback (KUN_NO_APP=1 or a failure).
# Human touches: (1) paste this, (2) one UAC prompt for the Kun app, (3) approve the
# GitHub device code in the browser. Claude sign-in is optional, inside the Kun app.
# Wraps onboarding-windows.ps1. Resume state: $env:APPDATA\Databayt\installer-state.json
# =============================================================================

$ErrorActionPreference = "Continue"

$stateDir = "$env:APPDATA\Databayt"
$stateFile = "$stateDir\installer-state.json"
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null

function Set-State($key, $value) {
    $h = @{}
    if (Test-Path $stateFile) {
        try { (Get-Content $stateFile -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $h[$_.Name] = $_.Value } } catch { }
    }
    $h[$key] = $value
    $h | ConvertTo-Json | Set-Content $stateFile -Encoding UTF8
}
function Refresh-Path {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
}

# ---------------------------------------------------------------------------
# App-first (kun#254): the default. Install the Kun app (per-user setup, no UAC; an older .msi asked once), open it
# and stop - the app runs bootstrap\from-app-windows.ps1 itself (bootstrap/CONTRACT.md).
# The full terminal flow below is the fallback: KUN_NO_APP=1, a non-interactive session,
# or the download / install failing.
# ---------------------------------------------------------------------------
function Get-KunInstalled {
    @("HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*", "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*", "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*") |
        ForEach-Object { Get-ItemProperty $_ -EA SilentlyContinue } | Where-Object { $_.DisplayName -eq "Kun" } | Select-Object -First 1
}
function Find-KunExe {
    $inst = Get-KunInstalled
    $cands = @()
    if ($inst -and $inst.InstallLocation) { $cands += (Join-Path $inst.InstallLocation "Kun.exe") }
    if ($inst -and $inst.DisplayIcon) { $cands += ($inst.DisplayIcon -replace ',\d+$', '').Trim('"') }
    $cands += "$env:ProgramFiles\Kun\Kun.exe", "$env:LOCALAPPDATA\Kun\Kun.exe", "$env:LOCALAPPDATA\Programs\Kun\Kun.exe"
    $cands | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}
function Install-KunAppFirst {
    if (-not (Get-KunInstalled)) {
        $pkg = Join-Path $env:TEMP "kun-machine-setup"
        $ok = $false
        try {
            Write-Host "Downloading the Kun app..." -ForegroundColor DarkGray
            Invoke-WebRequest -Uri "https://kun.databayt.org/download/windows" -OutFile $pkg -UseBasicParsing
            $ok = (Test-Path $pkg) -and ((Get-Item $pkg).Length -gt 1MB)
        } catch { }
        if (-not $ok) { return $false }
        # Since machine 0.3.6 the download is the per-user NSIS setup (no UAC, ever); before, a
        # per-machine .msi (one UAC). Tell them apart by the file's first bytes (an .msi starts D0 CF 11 E0).
        $head = [System.IO.File]::ReadAllBytes($pkg)[0..3]
        $isMsi = ($head[0] -eq 0xD0) -and ($head[1] -eq 0xCF) -and ($head[2] -eq 0x11) -and ($head[3] -eq 0xE0)
        try {
            if ($isMsi) {
                $msi = "$pkg.msi"; Move-Item -Force $pkg $msi
                Write-Host "  ! Approve the one Windows (UAC) prompt to install the Kun app." -ForegroundColor Yellow
                $p = Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /qn /norestart" -Verb RunAs -Wait -PassThru
            } else {
                $exe = "$pkg.exe"; Move-Item -Force $pkg $exe
                $p = Start-Process $exe -ArgumentList "/S" -Wait -PassThru
            }
            if ($p.ExitCode -notin @(0, 3010)) { return $false }
        } catch { return $false }
    }
    $exe = Find-KunExe
    if ($exe) {
        Start-Process $exe | Out-Null
        Write-Host "Kun is open - it takes it from here" -ForegroundColor Green
    } else {
        Write-Host "Kun is installed - open it from the Start menu, it takes it from there" -ForegroundColor Green
    }
    return $true
}
# App-first only once the released app has the Install screen (machine#39, >= 0.4.0); older releases would
# open on a computer they can't set up. Switches on by itself the day that release is published.
function Test-KunAppInstalls {
    $min = if ($env:KUN_APP_FIRST_MIN) { $env:KUN_APP_FIRST_MIN } else { "0.4.0" }
    try {
        $latest = Invoke-RestMethod -UseBasicParsing -TimeoutSec 10 "https://github.com/databayt/machine/releases/latest/download/latest.json"
        if ([version]$latest.version -ge [version]$min) { return $true }
        Write-Host "The Kun app release can't install yet (v$($latest.version) is older than v$min) - using the terminal installer."
        return $false
    } catch {
        Write-Host "The Kun app release can't install yet (its release feed is unreachable) - using the terminal installer."
        return $false
    }
}
if ($env:KUN_NO_APP -ne "1" -and [Environment]::UserInteractive -and (Test-KunAppInstalls)) {
    if (Install-KunAppFirst) {
        Set-State lastStep "app-opened"
        exit 0
    }
    Write-Host "Could not install the Kun app - continuing in this terminal." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "Kun setup - about 15 minutes. You will be asked for: a GitHub approval, and one Windows (UAC) prompt." -ForegroundColor Cyan
Write-Host ""

# git is needed to clone the repo that holds the rest of the installer (user scope: no UAC).
if (-not (Get-Command git -EA SilentlyContinue)) {
    if (Get-Command winget -EA SilentlyContinue) {
        Write-Host "  . Installing git..." -ForegroundColor DarkGray
        winget install --id Git.Git -e --scope user --silent --disable-interactivity --accept-source-agreements --accept-package-agreements 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) {
            winget install --id Git.Git -e --silent --disable-interactivity --accept-source-agreements --accept-package-agreements 2>$null | Out-Null
        }
        Refresh-Path
    }
}
if (-not (Get-Command git -EA SilentlyContinue)) {
    Write-Host "git could not be installed automatically. Install Git for Windows (https://git-scm.com/download/win), then re-run:" -ForegroundColor Red
    Write-Host "  iwr https://kun.databayt.org/install.ps1 | iex"
    exit 1
}

# kun is public: clone over https, no sign-in needed yet.
if (-not (Test-Path "$env:USERPROFILE\kun")) {
    Write-Host "  . Cloning kun..." -ForegroundColor DarkGray
    $cloneOut = git clone https://github.com/databayt/kun.git "$env:USERPROFILE\kun" 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Host ($cloneOut -join "`n") -ForegroundColor Red
        Write-Host "Could not clone databayt/kun. If github.com is blocked on your network (proxy/VPN/firewall), that is the likely cause." -ForegroundColor Red
        exit 1
    }
}

$Backend = "$env:USERPROFILE\kun\.claude\scripts\onboarding-windows.ps1"
if (-not (Test-Path $Backend)) {
    Write-Host "Backend missing: $Backend" -ForegroundColor Red
    exit 1
}

# No questions: repos live in %USERPROFILE%, every agent is installed.
# Git identity comes from the GitHub account; the backend never prompts.
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Backend -Role engineer -Quiet
$rc = $LASTEXITCODE

if ($rc -ne 0) {
    Write-Host "Install hit an issue (exit $rc). Re-run the one-liner - it resumes where it stopped." -ForegroundColor Yellow
    Set-State lastStep "failed"
    exit $rc
}
Set-State lastStep "done"
Set-State timestamp (Get-Date -Format "yyyy-MM-ddTHH:mm:ssZ")
