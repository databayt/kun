# =============================================================================
# Kun - Windows Installer (terminal only, no dialogs)
# =============================================================================
# Bootstrap:  iwr https://kun.databayt.org/install.ps1 | iex
# Direct:     iwr https://raw.githubusercontent.com/databayt/kun/main/.claude/scripts/installer.ps1 | iex
#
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
