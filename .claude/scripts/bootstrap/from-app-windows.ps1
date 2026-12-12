# =============================================================================
# from-app-windows.ps1 - the single user-level entry the Kun app runs (kun#254)
# =============================================================================
# powershell.exe -NoProfile -ExecutionPolicy Bypass -File <dir>\bootstrap\from-app-windows.ps1
# No UAC (the Kun .msi was the one), no stdin, no browser. winget installs are user-scope only:
# a package that needs elevation reports STEP_FAIL instead of raising a prompt.
# Prints the contract lines of bootstrap/CONTRACT.md section 4: PROGRESS, STEP_OK, STEP_FAIL,
# TOUCH, GH_CODE, GH_DONE, ORG, DONE | FAILED. Logic mirrors onboarding-windows.ps1.
# -DryRun prints the lines a real run would emit and executes nothing.
# =============================================================================

param([switch]$DryRun)

$ErrorActionPreference = "Continue"
$HOME_DIR = $env:USERPROFILE
$KUN_DIR = "$HOME_DIR\kun"
$script:ERRORS = 0

function Ok($id) { Write-Output "STEP_OK:$id" }
function Bad($id, $msg) { Write-Output "STEP_FAIL:${id}:$msg"; $script:ERRORS++ }
function Refresh-Path {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User") + ";$HOME_DIR\.local\bin"
}

if ($DryRun) {
    Write-Output "# dry run - the contract lines a real run would print (nothing is executed)"
    Write-Output "PROGRESS:foundation:System Foundation - Git, GitHub CLI, Node, pnpm"
    foreach ($id in "git", "gh", "node", "jq", "uv", "pnpm") { Write-Output "STEP_OK:$id   # or STEP_FAIL:${id}:<message>" }
    Write-Output "PROGRESS:agents:Claude Code CLI"
    Write-Output "STEP_OK:claude.cli"
    Write-Output "PROGRESS:github:GitHub - sign in, git identity, org"
    Write-Output "TOUCH:github-device   # only when gh is not signed in yet"
    Write-Output "GH_CODE:XXXX-XXXX"
    Write-Output "GH_DONE:<login>"
    Write-Output "STEP_OK:gh.auth"
    Write-Output "STEP_OK:git.identity"
    Write-Output "ORG:<active|pending|none>"
    Write-Output "PROGRESS:kun:The kun repository"
    Write-Output "STEP_OK:repo.kun"
    Write-Output "STEP_OK:profile"
    Write-Output "DONE"
    exit 0
}

function Fail-Run($msg) { Write-Output "FAILED:$msg"; exit 1 }

if (-not (Get-Command winget -EA SilentlyContinue)) { Fail-Run "winget not found - install 'App Installer' from the Microsoft Store" }
Refresh-Path

# --- 1. Foundation ----------------------------------------------------------
Write-Output "PROGRESS:foundation:System Foundation - Git, GitHub CLI, Node, pnpm"
$WingetFlags = @("-e", "--silent", "--disable-interactivity", "--accept-source-agreements", "--accept-package-agreements")
function Winget-User($id, $cmd, $pkgId) {
    if (Get-Command $cmd -EA SilentlyContinue) { Ok $id; return }
    winget install --id $pkgId --scope user @WingetFlags 2>&1 | Out-Null
    Refresh-Path
    if (Get-Command $cmd -EA SilentlyContinue) { Ok $id } else { Bad $id "$pkgId did not install in user scope (no administrator prompt is allowed here)" }
}
Winget-User "git" "git" "Git.Git"
Winget-User "gh" "gh" "GitHub.cli"
Winget-User "node" "node" "OpenJS.NodeJS.LTS"
Winget-User "jq" "jq" "jqlang.jq"
Winget-User "uv" "uv" "astral-sh.uv"
if (Get-Command npm -EA SilentlyContinue) {
    npm install -g "pnpm@latest" --silent 2>$null | Out-Null
    if (Get-Command pnpm -EA SilentlyContinue) { Ok "pnpm" } else { Bad "pnpm" "pnpm did not install" }
} else { Bad "pnpm" "npm missing (Node did not install)" }

# --- 2. Claude Code CLI -----------------------------------------------------
Write-Output "PROGRESS:agents:Claude Code CLI"
if (-not (Get-Command claude -EA SilentlyContinue)) {
    try { irm https://claude.ai/install.ps1 | iex } catch { }
    Refresh-Path
}
if (Get-Command claude -EA SilentlyContinue) { Ok "claude.cli" } else { Bad "claude.cli" "the Claude Code installer left no claude on PATH" }

# --- 3. GitHub --------------------------------------------------------------
Write-Output "PROGRESS:github:GitHub - sign in, git identity, org"
$ghLogin = $null
if (Get-Command gh -EA SilentlyContinue) {
    $null = gh auth status 2>&1
    if ($LASTEXITCODE -ne 0) {
        Write-Output "TOUCH:github-device"
        # Redirected output means no TTY: gh prints the code and opens no browser.
        $ghOut = [System.IO.Path]::GetTempFileName(); $ghErr = [System.IO.Path]::GetTempFileName()
        $env:BROWSER = "cmd /c exit 0"; $env:GH_BROWSER = "cmd /c exit 0"
        $gh = Start-Process gh -ArgumentList @("auth", "login", "-h", "github.com", "-p", "https", "-w", "-s", "read:org,user,admin:public_key") -RedirectStandardOutput $ghOut -RedirectStandardError $ghErr -RedirectStandardInput ([System.IO.Path]::GetTempFileName()) -PassThru -WindowStyle Hidden
        $shown = $false
        $deadline = (Get-Date).AddMinutes(15)
        while (-not $gh.HasExited -and (Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds 500
            if (-not $shown) {
                $txt = (Get-Content $ghOut, $ghErr -Raw -EA SilentlyContinue) -join "`n"
                if ($txt -match '([A-Z0-9]{4}-[A-Z0-9]{4})') { Write-Output "GH_CODE:$($matches[1])"; $shown = $true }
            }
        }
        if (-not $gh.HasExited) { try { $gh.Kill() } catch { } }
        if (-not $shown) {
            $txt = (Get-Content $ghOut, $ghErr -Raw -EA SilentlyContinue) -join "`n"
            if ($txt -match '([A-Z0-9]{4}-[A-Z0-9]{4})') { Write-Output "GH_CODE:$($matches[1])" }
        }
        Remove-Item $ghOut, $ghErr -EA SilentlyContinue
        $null = gh auth status 2>&1
    }
    if ($LASTEXITCODE -eq 0) {
        gh auth setup-git 2>$null | Out-Null
        $ghLogin = gh api user --jq '.login' 2>$null
        Write-Output "GH_DONE:$ghLogin"
        Ok "gh.auth"
    } else { Bad "gh.auth" "GitHub sign-in did not complete" }
} else { Bad "gh.auth" "gh is not installed" }

# Git identity from the account; keeps one that is already set.
if (Get-Command git -EA SilentlyContinue) {
    if (-not (git config --global user.name 2>$null)) {
        $gitName = $null; $gitEmail = $null
        if ($ghLogin) {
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
    }
    Ok "git.identity"
} else { Bad "git.identity" "git is not installed" }

# databayt org: accept a pending invite with the token we hold; never opens a browser.
$state = ""
if ($ghLogin) {
    $state = gh api user/memberships/orgs/databayt --jq .state 2>$null
    if ($state -ne "active") {
        gh api -X PATCH /user/memberships/orgs/databayt -f state=active 2>$null | Out-Null
        $state = gh api user/memberships/orgs/databayt --jq .state 2>$null
    }
}
if ($state -eq "active") { Write-Output "ORG:active" } elseif ($state -eq "pending") { Write-Output "ORG:pending" } else { Write-Output "ORG:none" }

if ($script:ERRORS -gt 0) { Fail-Run "$($script:ERRORS) step(s) failed (the STEP_FAIL lines say which; re-run - it resumes)" }

# --- 4. kun clone + profile ---------------------------------------------------
Write-Output "PROGRESS:kun:The kun repository"
if (Test-Path "$KUN_DIR\.git") { Ok "repo.kun" }
else {
    $env:GIT_TERMINAL_PROMPT = "0"
    $cloneOut = git clone https://github.com/databayt/kun.git $KUN_DIR 2>&1
    if ($LASTEXITCODE -eq 0) { Ok "repo.kun" }
    else { Bad "repo.kun" ("" + ($cloneOut | Select-Object -Last 1)); Fail-Run "could not clone databayt/kun (is github.com reachable?)" }
}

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
    return $true
}
if ($ghLogin -and (Write-MachineSettings (Resolve-MachineLogin $ghLogin))) { Ok "profile" }
else { Write-Output "STEP_FAIL:profile:no machine profile written - the Kun app will ask who you are" }

Write-Output "DONE"
exit 0
