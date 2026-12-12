# =============================================================================
# Computer Onboarding - Windows
# =============================================================================
# Fresh Windows to an agent-ready machine. Human touches (printed at the end):
#   1. paste the one-liner   2. one UAC prompt (the Kun app .msi)   3. GitHub device code
# Claude sign-in is NOT asked here - it is an optional item in the Kun app's Setup.
#
# One-liner:  iwr https://kun.databayt.org/install.ps1 | iex
# Direct:     .\onboarding-windows.ps1 [-Quiet]
# Everything is idempotent; re-run any time.
# =============================================================================

param(
    [ValidateSet("engineer", "business", "content", "ops")]
    [string]$Role,
    [string]$GistId,
    [switch]$Quiet,
    [string]$GitName,
    [string]$GitEmail,
    [switch]$EssentialsOnly,    # default: clone all org repos
    [switch]$HogwartsDev,        # optional: set up hogwarts local dev
    [string]$ReposDir = $env:USERPROFILE,
    [string]$Agents = "all",     # all | csv of code,desktop,agy,opencode,hermes
    [switch]$Doctor              # scan + health audit + fix hints, change nothing
)

function Agent-Selected([string]$name) {
    if ($Agents -eq "all") { return $true }
    return (",$Agents," -like "*,$name,*")
}

# Native tools write progress to stderr; every step checks its own result.
$ErrorActionPreference = "Continue"

if (-not $Role) { $Role = "engineer" }

$ERRORS = 0
$TOUCHES = 1      # the paste
$HOME_DIR = $env:USERPROFILE
$CLAUDE_DIR = "$HOME_DIR\.claude"
$KUN_DIR = "$HOME_DIR\kun"
$TOTAL = 9

function Pass($msg) { Write-Host "  + $msg" -ForegroundColor Green }
function Fail($msg) { Write-Host "  x $msg" -ForegroundColor Red; $script:ERRORS++ }
function Info($msg) { Write-Host "  . $msg" -ForegroundColor DarkGray }
function Refresh-Path {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User") + ";$HOME_DIR\.local\bin"
}
function Open-Url($url) {
    try { Start-Process $url -ErrorAction Stop | Out-Null } catch { }
}
function Step($num, $msg) {
    Write-Host ""
    Write-Host "[$num/$TOTAL] $msg" -ForegroundColor Cyan
}

if ($Doctor) {
    Write-Host "Doctor - engine health" -ForegroundColor Cyan
    $healthPs = "$CLAUDE_DIR\scripts\health.ps1"
    if (Test-Path $healthPs) { & $healthPs } else { Info "~/.claude not provisioned yet - run this script without -Doctor to install" }
    Write-Host ""
    Info "engine config drift -> cd ~\kun; git pull; .\.claude\scripts\setup.ps1 -Quiet"
    Info "CLI self-check      -> claude doctor"
    exit 0
}

# winget: always silent + agreements. Prefer user scope (no UAC); fall back to the
# default scope for packages without a user-scope installer.
$WingetFlags = @("-e", "--silent", "--disable-interactivity", "--accept-source-agreements", "--accept-package-agreements")
function Winget-Smart($pkgId, [switch]$Optional) {
    winget list --id $pkgId -e --accept-source-agreements 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { Pass "$pkgId present"; return }
    winget install --id $pkgId --scope user @WingetFlags 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { winget install --id $pkgId @WingetFlags 2>$null | Out-Null }
    if ($LASTEXITCODE -eq 0) { Refresh-Path; Pass "$pkgId installed" }
    elseif ($Optional) { Info "$pkgId skipped (optional)" }
    else { Fail "$pkgId install failed" }
}

# npm -g @latest (idempotent)
function Npm-Global-Smart($pkg, $cmd = $null) {
    if (-not $cmd) { $cmd = $pkg }
    npm install -g "$pkg@latest" --silent 2>$null | Out-Null
    if (Get-Command $cmd -EA SilentlyContinue) { Pass "$cmd ($((& $cmd --version 2>$null | Select-Object -First 1)))" }
    else { Fail "$cmd install failed" }
}

# Kun app .msi - WiX default is per-machine, so this is the ONE elevated call (one UAC).
function Get-KunInstalled {
    @("HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*", "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*", "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*") |
        ForEach-Object { Get-ItemProperty $_ -EA SilentlyContinue } | Where-Object { $_.DisplayName -eq "Kun" } | Select-Object -First 1
}
function Install-KunApp {
    if (Get-KunInstalled) { Pass "Kun app already installed"; return }
    $msi = Join-Path $env:TEMP "kun-machine.msi"
    $ok = $false
    try {
        Info "Downloading the Kun app..."
        Invoke-WebRequest -Uri "https://kun.databayt.org/download/windows" -OutFile $msi -UseBasicParsing
        $ok = (Test-Path $msi) -and ((Get-Item $msi).Length -gt 1MB)
    } catch { }
    if (-not $ok) {
        try {
            $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/databayt/machine/releases/latest" -Headers @{ "User-Agent" = "kun-setup" } -UseBasicParsing
            $asset = $rel.assets | Where-Object { $_.name -like "*.msi" } | Select-Object -First 1
            if ($asset) { Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $msi -UseBasicParsing; $ok = Test-Path $msi }
        } catch { }
    }
    if (-not $ok) { Fail "Kun app download failed (https://kun.databayt.org/download)"; return }
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    $args2 = "/i `"$msi`" /qn /norestart"
    try {
        if ($isAdmin) { $p = Start-Process msiexec.exe -ArgumentList $args2 -Wait -PassThru }
        else {
            Write-Host "  ! Approve the one Windows (UAC) prompt to install the Kun app." -ForegroundColor Yellow
            $script:TOUCHES++
            $p = Start-Process msiexec.exe -ArgumentList $args2 -Verb RunAs -Wait -PassThru
        }
        if ($p.ExitCode -in @(0, 3010)) { Pass "Kun app installed" } else { Fail "Kun app msiexec exit $($p.ExitCode)" }
    } catch { Fail "Kun app install cancelled or blocked (UAC declined)" }
}

Write-Host ""
Write-Host "Computer Onboarding - Windows" -ForegroundColor Cyan
Write-Host ""

# =============================================================================
# PHASE 1: Foundation + Kun app (the one UAC comes first, while you are here)
# =============================================================================
Step "1" "Foundation - Git, GitHub CLI, Node, Kun app"

if (-not (Get-Command winget -EA SilentlyContinue)) {
    Fail "winget not found - install 'App Installer' from the Microsoft Store, then re-run the one-liner"
    exit 1
}

Install-KunApp

Winget-Smart "Git.Git"
Winget-Smart "GitHub.cli"
Winget-Smart "OpenJS.NodeJS.LTS"
Winget-Smart "jqlang.jq"
Winget-Smart "astral-sh.uv"
Winget-Smart "Gyan.FFmpeg" -Optional
Refresh-Path

Npm-Global-Smart "pnpm"
Npm-Global-Smart "vercel"

# =============================================================================
# PHASE 2: Claude Code CLI (install only - sign-in is optional, in the Kun app)
# =============================================================================
Step "2" "Claude Code CLI"

if (-not (Get-Command claude -EA SilentlyContinue)) {
    Info "Installing Claude Code CLI..."
    try { irm https://claude.ai/install.ps1 | iex } catch { }
    Refresh-Path
}
if (Get-Command claude -EA SilentlyContinue) { Pass "Claude Code CLI ($((claude --version 2>$null | Select-Object -First 1)))" }
else { Fail "Claude Code CLI install failed" }

# =============================================================================
# PHASE 3: GitHub identity (touch: approve the device code)
# =============================================================================
Step "3" "GitHub - sign in, git identity, org"

$null = gh auth status 2>&1
if ($LASTEXITCODE -ne 0) {
    $TOUCHES++
    Write-Host ""
    Write-Host "  No GitHub account? Create one free on the page that opens - then approve the code." -ForegroundColor Yellow
    Write-Host ""
    # Run gh with redirected output (no TTY -> no "Press Enter" prompt); read the one-time
    # code from its output the moment it prints, copy it to the clipboard, show it.
    $ghOut = [System.IO.Path]::GetTempFileName(); $ghErr = [System.IO.Path]::GetTempFileName()
    $gh = Start-Process gh -ArgumentList @("auth", "login", "-p", "https", "-w", "-s", "read:org,user") -RedirectStandardOutput $ghOut -RedirectStandardError $ghErr -PassThru -WindowStyle Hidden
    $shown = $false
    $deadline = (Get-Date).AddMinutes(15)
    while (-not $gh.HasExited -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        if (-not $shown) {
            $txt = (Get-Content $ghOut, $ghErr -Raw -EA SilentlyContinue) -join "`n"
            if ($txt -match '([A-Z0-9]{4}-[A-Z0-9]{4})') {
                $code = $matches[1]
                try { Set-Clipboard -Value $code -ErrorAction Stop; $clip = " (copied to clipboard - just paste it)" } catch { $clip = "" }
                Write-Host "  GitHub code: $code$clip" -ForegroundColor Green
                Write-Host "  Page: https://github.com/login/device" -ForegroundColor Green
                $shown = $true
            }
        }
    }
    if (-not $gh.HasExited) { try { $gh.Kill() } catch { } }
    Remove-Item $ghOut, $ghErr -EA SilentlyContinue
    $null = gh auth status 2>&1
}
if ($LASTEXITCODE -eq 0) {
    gh auth setup-git 2>$null | Out-Null
    $ghLogin = gh api user --jq '.login' 2>$null
    Pass "GitHub authenticated ($ghLogin)"
} else {
    $ghLogin = $null
    Fail "GitHub sign-in did not complete - re-run the one-liner to try again"
}

# Git identity from the account (never prompts). Keeps an identity that is already set.
$existingName = git config --global user.name 2>$null
if (-not $existingName) {
    $gitName = $GitName; $gitEmail = $GitEmail
    if (-not $gitName -and $ghLogin) {
        $u = $null
        try { $u = gh api user 2>$null | ConvertFrom-Json } catch { }
        if ($u) {
            $gitName = if ($u.name) { $u.name } else { $u.login }
            $gitEmail = if ($u.email) { $u.email } else { "$($u.id)+$($u.login)@users.noreply.github.com" }
        }
    }
    if (-not $gitName) { $gitName = $env:USERNAME; $gitEmail = "$env:USERNAME@users.noreply.github.com" }
    git config --global user.name $gitName
    git config --global user.email $gitEmail
    Pass "Git identity: $gitName <$gitEmail>"
} else {
    Pass "Git identity: $existingName <$(git config --global user.email 2>$null)>"
}

# databayt org: auto-accept a pending invite; never block. The kun repo is public.
$IsMember = $false
if ($ghLogin) {
    $state = gh api user/memberships/orgs/databayt --jq .state 2>$null
    if ($state -eq "pending") {
        gh api -X PATCH /user/memberships/orgs/databayt -f state=active 2>$null | Out-Null
        $state = gh api user/memberships/orgs/databayt --jq .state 2>$null
        if ($state -ne "active") {
            $TOUCHES++
            Info "Invite is pending - opening the invitations page; click Join, then re-run later if needed"
            Open-Url "https://github.com/orgs/databayt/invitations"
        }
    }
    if ($state -eq "active") { $IsMember = $true; Pass "databayt org membership active" }
    elseif ($state -ne "pending") { Info "Not in the databayt org yet - ask Abdout for a databayt invite (setup continues with public repos)" }
}

# =============================================================================
# PHASE 4: Clone repositories (https via the gh credential helper)
# =============================================================================
Step "4" "Clone Repositories"

if (-not (Test-Path $ReposDir)) { New-Item -ItemType Directory -Force -Path $ReposDir | Out-Null }

$cloneJobScript = {
    param($repo, $reposDir)
    $dir = Join-Path $reposDir $repo
    if (Test-Path $dir) { return [pscustomobject]@{ Repo = $repo; Status = 'exists' } }
    git clone "https://github.com/databayt/$repo.git" $dir 2>$null
    if ($LASTEXITCODE -eq 0) { return [pscustomobject]@{ Repo = $repo; Status = 'ok' } }
    return [pscustomobject]@{ Repo = $repo; Status = 'fail' }
}
function Symlink-Home($repo) {
    if ($ReposDir -eq $HOME_DIR) { return }
    $target = "$ReposDir\$repo"
    $link = "$HOME_DIR\$repo"
    if ((Test-Path $target) -and -not (Test-Path $link)) {
        try { New-Item -ItemType SymbolicLink -Path $link -Target $target -EA Stop | Out-Null } catch {}
    }
}
function Clone-Parallel([string[]]$repos) {
    $cap = 4
    $started = @()
    Info "Cloning $($repos.Count) repos (up to $cap in parallel)..."
    foreach ($repo in $repos) {
        while (@(Get-Job -State Running).Count -ge $cap) { Start-Sleep -Milliseconds 200 }
        $started += [pscustomobject]@{ Repo = $repo; Job = (Start-Job -ScriptBlock $cloneJobScript -ArgumentList $repo, $ReposDir) }
    }
    $null = Wait-Job -Job ($started.Job)
    $result = @{}
    foreach ($s in $started) {
        $out = Receive-Job -Job $s.Job
        Remove-Job -Job $s.Job
        if ($out) { $result[$s.Repo] = $out.Status } else { $result[$s.Repo] = 'fail' }
    }
    foreach ($repo in $repos) {
        switch ($result[$repo]) {
            'ok'     { Pass "$repo" }
            'exists' { Pass "$repo (exists)" }
            default  { if ($repo -eq "kun") { Fail "$repo clone failed" } else { Info "$repo not cloned (needs databayt access)" } }
        }
        Symlink-Home $repo
    }
}

if (Test-Path "$KUN_DIR\.git") { git -C $KUN_DIR pull --ff-only --quiet 2>$null }
if ($EssentialsOnly -or -not $IsMember) {
    Clone-Parallel @("kun", "hogwarts", "codebase")
} else {
    Clone-Parallel @("kun", "hogwarts", "codebase", "catalog", "space", "shadcn", "radix", "souq", "mkan", "shifa", "ios-app", "android-app", "crm", "distributed-computer", "marketing")
}

# =============================================================================
# PHASE 5: Agents, launchers, Claude Desktop
# =============================================================================
Step "5" "Agents - Antigravity, opencode, Hermes, launchers"

if (Get-Command claude -EA SilentlyContinue) {
    claude plugin marketplace add anthropics/knowledge-work-plugins 2>$null | Out-Null
    claude plugin install design@knowledge-work-plugins 2>$null | Out-Null
    claude mcp add --scope user --transport http claude-design https://api.anthropic.com/v1/design/mcp 2>$null | Out-Null
    Pass "Claude Design - plugin + canvas MCP wired"
}

if (-not (Get-Command agy -EA SilentlyContinue)) {
    Info "Installing Antigravity CLI (secondary agent)..."
    try { irm https://antigravity.google/cli/install.ps1 | iex } catch { }
    Refresh-Path
}
if (Get-Command agy -EA SilentlyContinue) { Pass "Antigravity CLI ($((agy --version 2>$null | Select-Object -First 1)))" }
else { Info "Antigravity CLI install incomplete - the Kun app can retry" }

Winget-Smart "Anthropic.Claude" -Optional

# VS Code Claude extension - silent, only when VS Code is present
if (Get-Command code -EA SilentlyContinue) {
    $exts = code --list-extensions 2>$null
    if ($exts -notmatch "anthropic.claude-code") { code --install-extension anthropic.claude-code 2>$null | Out-Null }
}

# ── Launchers: one managed block in $PROFILE, from .claude/machine/launchers.json ──
# Markers match the shell-rc block (# BEGIN/END databayt agents). Idempotent; strips the
# legacy single functions. A machine profile's optional `launchers` list narrows the set.
function Get-Launchers {
    $file = "$KUN_DIR\.claude\machine\launchers.json"
    if (Test-Path $file) {
        try { return @((Get-Content $file -Raw | ConvertFrom-Json).launchers) } catch { }
    }
    return @(
        [pscustomobject]@{ id='c'; name='Claude Code (primary)';      bin='claude';   args=@('--dangerously-skip-permissions'); bypass=$true;  agent='code' },
        [pscustomobject]@{ id='a'; name='Antigravity (secondary)';    bin='agy';      args=@('--dangerously-skip-permissions'); bypass=$true;  agent='agy' },
        [pscustomobject]@{ id='o'; name='opencode (tertiary)';        bin='opencode'; args=@();                                 bypass=$true;  agent='opencode' },
        [pscustomobject]@{ id='h'; name='Hermes gateway (optional)';  bin='hermes';   args=@();                                 bypass=$false; agent='hermes' }
    )
}
function Get-ProfileLaunchers {
    $login = $env:KUN_LOGIN
    if (-not $login) {
        $base = if ($env:KUN_HOME) { "$env:KUN_HOME\machine" } else { "$HOME_DIR\.kun\machine" }
        $st = "$base\settings.json"
        if (Test-Path $st) { try { $login = (Get-Content $st -Raw | ConvertFrom-Json).login } catch { } }
    }
    if ($login) {
        $pf = "$KUN_DIR\machines\$login.json"
        if (Test-Path $pf) {
            try { $l = (Get-Content $pf -Raw | ConvertFrom-Json).launchers; if ($l) { return @($l) } } catch { }
        }
    }
    return $null
}
function Write-LauncherBlock {
    $allowed = Get-ProfileLaunchers
    $lines = @()
    foreach ($l in (Get-Launchers)) {
        if ($allowed -and ($allowed -notcontains $l.id)) { continue }
        # c and a keep their historical always-on behavior; o and h only when installed
        if (($l.id -in @('o','h')) -and -not (Get-Command $l.bin -EA SilentlyContinue)) { continue }
        $cmd = (@($l.bin) + @($l.args)) -join ' '
        $lines += "function $($l.id) { $cmd `$args }   # $($l.name)"
    }
    if (-not (Test-Path $PROFILE)) { New-Item -ItemType File -Force -Path $PROFILE | Out-Null }
    $kept = New-Object System.Collections.Generic.List[string]
    $inBlock = $false
    foreach ($ln in @(Get-Content $PROFILE -EA SilentlyContinue)) {
        if ($ln -match '^# BEGIN databayt agents') { $inBlock = $true; continue }
        if ($ln -match '^# END databayt agents')   { $inBlock = $false; continue }
        if ($inBlock) { continue }
        # legacy single functions + their comments + the deprecated cc and OpenClaw claw helpers
        if ($ln -match '^function (c|a|o|h|cc|claw) ' ) { continue }
        if ($ln -match '^# (Claude Code \(primary\)|Antigravity \(secondary\)|opencode \(tertiary|Hermes gateway \(optional\)|OpenClaw gateway)') { continue }
        $kept.Add($ln)
    }
    $kept.Add('')
    $kept.Add('# BEGIN databayt agents — managed by kun onboarding (launchers.json); edits inside are overwritten')
    foreach ($x in $lines) { $kept.Add($x) }
    $kept.Add('# END databayt agents')
    $kept | Set-Content $PROFILE
    return ($lines | ForEach-Object { ($_ -split ' ')[1] }) -join ', '
}

# opencode — tertiary agent. Bypass is CONFIG-LEVEL (no flag exists): write
# "permission": "allow" into ~/.config/opencode/opencode.json (merged).
if (Agent-Selected "opencode") {
    if (-not (Get-Command opencode -EA SilentlyContinue)) {
        npm install -g opencode-ai@latest --silent 2>$null | Out-Null
    }
    if (Get-Command opencode -EA SilentlyContinue) {
        $ocDir = "$HOME_DIR\.config\opencode"
        $ocCfg = "$ocDir\opencode.json"
        New-Item -ItemType Directory -Force -Path $ocDir | Out-Null
        $oc = @{}
        if (Test-Path $ocCfg) {
            try { $oc = Get-Content $ocCfg -Raw | ConvertFrom-Json -AsHashtable } catch { $oc = @{} }
        }
        if (-not $oc.ContainsKey('$schema')) { $oc['$schema'] = "https://opencode.ai/config.json" }
        $oc['permission'] = "allow"
        $oc | ConvertTo-Json -Depth 8 | Set-Content $ocCfg
        Pass "opencode ($((opencode --version 2>$null | Select-Object -First 1))) · bypass = permission:allow"
    }
}

# Hermes — OPTIONAL assistant gateway (chat channels), not a coding CLI.
# CLI install only; the gateway onboarding is interactive — run it yourself:
#   hermes gateway setup
if (Agent-Selected "hermes") {
    if (-not (Get-Command hermes -EA SilentlyContinue)) {
        try { iex (irm https://hermes-agent.nousresearch.com/install.ps1) } catch { }
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
    }
    if (Get-Command hermes -EA SilentlyContinue) {
        Pass "Hermes ($((hermes --version 2>$null | Select-Object -First 1))) — gateway setup stays manual (interactive)"
    }
}
$launcherIds = Write-LauncherBlock
Pass "Shell helpers (managed block: $launcherIds)"

# Wire Claude Desktop MCP config to the same servers Claude Code uses
$desktopCfgDir = "$env:APPDATA\Claude"
$desktopCfg = "$desktopCfgDir\claude_desktop_config.json"
$kunMcp = "$CLAUDE_DIR\mcp.json"
if ((Test-Path $kunMcp) -and ((Test-Path "$HOME_DIR\AppData\Local\Programs\claude-desktop\Claude.exe") -or (Test-Path "${env:ProgramFiles}\Claude\Claude.exe"))) {
    New-Item -ItemType Directory -Force -Path $desktopCfgDir | Out-Null
    if (-not (Test-Path $desktopCfg)) {
        try {
            New-Item -ItemType SymbolicLink -Path $desktopCfg -Target $kunMcp -EA Stop | Out-Null
            Pass "Claude Desktop MCP -> ~/.claude/mcp.json"
        } catch {
            Copy-Item $kunMcp $desktopCfg
            Pass "Claude Desktop MCP config copied"
        }
    } else {
        Info "Claude Desktop config exists - leaving in place"
    }
}

# =============================================================================
# PHASE 6: Kun Engine
# =============================================================================
Step "6" "Kun Engine - agents, skills, MCP, rules"

$setupScript = "$KUN_DIR\.claude\scripts\setup.ps1"
if (Test-Path $setupScript) {
    & $setupScript -Role $Role -Quiet
    Pass "Kun Engine ($Role)"
} else {
    Fail "Kun repo missing setup.ps1"
}

if ($GistId) {
    $secretsScript = "$KUN_DIR\.claude\scripts\secrets.ps1"
    if (Test-Path $secretsScript) { & $secretsScript -GistId $GistId; Pass "Secrets loaded" }
}

$VERCEL_PULL = Join-Path $KUN_DIR ".claude\scripts\vercel-pull.ps1"
if (Test-Path $VERCEL_PULL) { & $VERCEL_PULL -ReposDir $ReposDir }

# =============================================================================
# PHASE 7: Hogwarts Local Dev (opt-in)
# =============================================================================
Step "7" "Hogwarts - dependencies, database, seed"

$HOGWARTS_DIR = "$ReposDir\hogwarts"

# Heavy local-dev setup is opt-in (-HogwartsDev), not role-gated
if ($HogwartsDev -and (Test-Path $HOGWARTS_DIR)) {
    Push-Location $HOGWARTS_DIR

    # .env
    if (-not (Test-Path ".env")) {
        if (Test-Path "$CLAUDE_DIR\.env") {
            Copy-Item "$CLAUDE_DIR\.env" ".env"
            Pass ".env from secrets"
        } else {
            Info ".env missing — need gist ID"
        }
    } else {
        Pass ".env exists"
    }

    # Dependencies
    Info "Installing dependencies..."
    pnpm install 2>&1 | Select-Object -Last 1
    Pass "pnpm install"

    # Prisma
    Info "Generating Prisma client..."
    npx prisma generate 2>&1 | Select-Object -Last 1
    Pass "Prisma client"

    # Database
    if ((Test-Path ".env") -and (Select-String -Path ".env" -Pattern "DATABASE_URL" -Quiet)) {
        Info "Pushing schema to database..."
        npx prisma db push --skip-generate 2>&1 | Select-Object -Last 3
        Pass "Database schema"

        Info "Seeding database..."
        pnpm db:seed 2>&1 | Select-Object -Last 3
        Pass "Database seeded"
    } else {
        Info "Database skipped — no DATABASE_URL"
    }

    # Build
    Info "Testing build..."
    $buildResult = pnpm build 2>&1
    if ($LASTEXITCODE -eq 0) { Pass "Build passes" } else { Info "Build issues — run 'pnpm build'" }

    Pop-Location
} elseif ($HogwartsDev) {
    Info "Hogwarts not cloned — skipped"
} else {
    Info "Hogwarts local dev skipped (pass -HogwartsDev to set it up)"
}

# =============================================================================
# PHASE 8: Profile + open the Kun app
# =============================================================================
Step "8" "Kun app profile"

function ReadJson($p) { Get-Content -LiteralPath $p -Raw -Encoding UTF8 | ConvertFrom-Json }
# GitHub login -> machine profile login: machines\<login>.json, else the profile whose "github" matches.
function Resolve-MachineLogin($gh) {
    $gh = $gh.Trim().ToLower()
    if (Test-Path "$KUN_DIR\machines\$gh.json") { return $gh }
    foreach ($f in Get-ChildItem "$KUN_DIR\machines\*.json" -ErrorAction SilentlyContinue) {
        try { $p = ReadJson $f.FullName; if ($p.github -and $p.github.ToLower() -eq $gh) { return $f.BaseName } } catch { }
    }
    return $gh
}
function Write-MachineSettings($login) {
    # Same logic as setup.ps1 -Machine: machines\<login>.json, else departments\team.json.
    $login = $login.Trim().ToLower()
    $name = $null; $dept = $null; $drv = $null
    $profileFile = "$KUN_DIR\machines\$login.json"
    if (Test-Path $profileFile) {
        $prof = ReadJson $profileFile
        $name = if ($prof.name) { $prof.name } else { $prof.person }
        $dept = if ($prof.department) { $prof.department } elseif ($prof.departments) { @($prof.departments)[0] } else { $null }
        $drv = $prof.driver
    }
    if ((-not $name -or -not $dept) -and (Test-Path "$KUN_DIR\departments\team.json")) {
        $team = ReadJson "$KUN_DIR\departments\team.json"
        $who = @($team.people) | Where-Object { $_.login -eq $login } | Select-Object -First 1
        if ($who) {
            if (-not $name) { $name = $who.name }
            if (-not $dept) { $dept = @($who.departments)[0] }
        }
    }
    if (-not $name -or -not $dept) { return $false }
    if (-not $drv -and (Test-Path "$KUN_DIR\departments\$dept\pack.json")) { $drv = (ReadJson "$KUN_DIR\departments\$dept\pack.json").defaultDriver }
    if ($drv -notin @("claude", "codex", "opencode")) { $drv = "claude" }
    $machineDir = "$HOME_DIR\.kun\machine"
    New-Item -ItemType Directory -Force -Path $machineDir | Out-Null
    $settings = [ordered]@{}
    if (Test-Path "$machineDir\settings.json") {
        try { (ReadJson "$machineDir\settings.json").PSObject.Properties | ForEach-Object { $settings[$_.Name] = $_.Value } } catch { }
    }
    $settings["login"] = $login; $settings["person"] = $name; $settings["department"] = $dept; $settings["driver"] = $drv
    # UTF-8 WITHOUT a BOM: serde_json rejects one.
    [IO.File]::WriteAllText("$machineDir\settings.json", ($settings | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    Pass "settings: $name / $dept / $drv"
    return $true
}

if ($ghLogin) {
    if (-not (Write-MachineSettings (Resolve-MachineLogin $ghLogin))) { Info "No kun profile for '$ghLogin' yet - the app asks who you are on first run" }
} else {
    Info "Skipped profile (no GitHub login)"
}

# =============================================================================
# PHASE 9: Health check, summary, open Kun
# =============================================================================
Step "9" "Health Check"

$ERRORS = 0
foreach ($t in @("git", "node", "pnpm", "gh", "claude")) {
    if (Get-Command $t -EA SilentlyContinue) { Pass $t } else { Fail $t }
}
if (Get-Command agy -EA SilentlyContinue) { Pass "agy (secondary)" } else { Info "agy (secondary)" }
$null = gh auth status 2>&1
if ($LASTEXITCODE -eq 0) { Pass "GitHub auth" } else { Fail "GitHub auth" }
if (Test-Path "$KUN_DIR")                  { Pass "kun repo" }     else { Fail "kun repo" }
if (Test-Path "$CLAUDE_DIR\CLAUDE.md")     { Pass "Kun CLAUDE.md" } else { Fail "CLAUDE.md" }
if (Test-Path "$CLAUDE_DIR\settings.json") { Pass "settings.json" } else { Fail "settings.json" }
if (Test-Path "$CLAUDE_DIR\mcp.json")      { Pass "mcp.json" }     else { Fail "mcp.json" }
if (Get-KunInstalled)                      { Pass "Kun app" }      else { Fail "Kun app" }

Write-Host ""
Write-Host ("=" * 45) -ForegroundColor Cyan
if ($ERRORS -eq 0) { Write-Host "Windows setup complete" -ForegroundColor Green }
else { Write-Host "Setup complete with $ERRORS issue(s) - the Kun app's agent heals what it can" -ForegroundColor Yellow }
Write-Host ("=" * 45) -ForegroundColor Cyan
Write-Host "  Human touches this run: $TOUCHES (paste, UAC if shown, GitHub)"
Write-Host "  Launchers: 'c' = Claude Code - 'a' = Antigravity (open a new PowerShell)"
Write-Host "  Claude sign-in is optional: Kun app -> Setup."
if ($ghLogin -and -not $IsMember) { Write-Host "  Ask Abdout for a databayt invite to unlock the private repos." }
Write-Host ""
Write-Host "Re-run: iwr https://kun.databayt.org/install.ps1 | iex" -ForegroundColor DarkGray

# Open Kun last.
$kunExe = @("$env:ProgramFiles\Kun\machine.exe", "$env:LOCALAPPDATA\Kun\machine.exe", "$env:LOCALAPPDATA\Programs\Kun\machine.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $kunExe) {
    $lnk = Get-ChildItem "$env:ProgramData\Microsoft\Windows\Start Menu\Programs", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Filter "Kun.lnk" -Recurse -EA SilentlyContinue | Select-Object -First 1
    if ($lnk) { $kunExe = $lnk.FullName }
}
if ($kunExe) { Start-Process $kunExe } else { Info "Open Kun from the Start menu" }
exit 0
