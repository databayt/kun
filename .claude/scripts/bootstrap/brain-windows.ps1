# =============================================================================
# brain-windows.ps1 - the brain, first (kun#254, machine#41)
# =============================================================================
# powershell.exe -NoProfile -ExecutionPolicy Bypass -File <dir>\bootstrap\brain-windows.ps1 -Pick codex|claude|agy|none [-DryRun]
# 1. opencode, always: the release zip from github.com/anomalyco/opencode (what opencode's own install script
#    downloads on Windows) into %USERPROFILE%\.opencode\bin, no node, no account -> proven on its free model
#    -> BRAIN_READY:opencode
# 2. the pick, native installs only (claude.ai/install.ps1, the Codex .exe release asset, the Antigravity
#    install.ps1), sign-in started without a browser: AUTH:<task>:<url>:<code>, then poll the CLI's own
#    status every 3 s up to 15 min -> BRAIN_READY:<driver> | STEP_FAIL:brain.<driver>:<why>
# Contract: bootstrap/CONTRACT.md 3.0 and 4. No UAC, no stdin, no browser. Exit 0 when opencode is ready.
# NOT RUN on a Windows machine yet (written without pwsh available).
# =============================================================================

param([string]$Pick = "none", [switch]$DryRun)

$ErrorActionPreference = "Continue"
$HOME_DIR = $env:USERPROFILE
$Pick = $Pick.ToLower()
if ($Pick -notin @("codex", "claude", "agy", "none")) { Write-Output "FAILED:usage: brain-windows.ps1 -Pick <codex|claude|agy|none> [-DryRun]"; exit 1 }
$LoginTimeoutS = if ($env:KUN_BRAIN_LOGIN_TIMEOUT) { [int]$env:KUN_BRAIN_LOGIN_TIMEOUT } else { 900 }

function Progress($label) { Write-Output "PROGRESS:brain:$label" }
function Refresh-Path {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User") + ";$HOME_DIR\.opencode\bin;$HOME_DIR\.local\bin"
}
$env:BROWSER = "cmd /c exit 0"; $env:GH_BROWSER = "cmd /c exit 0"

if ($DryRun) {
    Write-Output "# dry run - the contract lines a real run would print (pick: $Pick), nothing is executed"
    Write-Output "PROGRESS:brain:opencode"
    Write-Output "BRAIN_READY:opencode"
    switch ($Pick) {
        "claude" { Write-Output "PROGRESS:brain:Claude Code"; Write-Output "TOUCH:claude-login"; Write-Output "AUTH:claude-login:<url>:"; Write-Output "BRAIN_READY:claude   # or STEP_FAIL:brain.claude:timed out" }
        "codex"  { Write-Output "PROGRESS:brain:Codex"; Write-Output "TOUCH:codex-device"; Write-Output "AUTH:codex-device:https://auth.openai.com/codex/device:XXXX-XXXXX"; Write-Output "BRAIN_READY:codex   # or STEP_FAIL:brain.codex:timed out" }
        "agy"    { Write-Output "PROGRESS:brain:Antigravity"; Write-Output "STEP_FAIL:brain.agy:needs sign-in in the app" }
    }
    Write-Output "DONE"
    exit 0
}

Refresh-Path
$Work = Join-Path ([IO.Path]::GetTempPath()) ("kun-brain-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $Work | Out-Null

function Strip-Ansi($t) { return ($t -replace "\x1b\[[0-9;?]*[A-Za-z]", "" -replace "\x1b\][^\x07]*\x07", " ") }

# Run a command with redirected output, a PROGRESS heartbeat every 30 s, and a cap. Returns the exit code (124 = capped).
function Run-Capped($file, $argList, $capSeconds, $label, $outFile) {
    $errFile = "$outFile.err"
    $p = Start-Process $file -ArgumentList $argList -RedirectStandardOutput $outFile -RedirectStandardError $errFile -RedirectStandardInput "$Work\empty.txt" -PassThru -WindowStyle Hidden -EA SilentlyContinue
    if (-not $p) { return 127 }
    $n = 0
    while (-not $p.HasExited) {
        Start-Sleep -Seconds 1; $n++
        if ($n % 30 -eq 0) { Progress $label }
        if ($n -ge $capSeconds) { try { $p.Kill() } catch { }; return 124 }
    }
    return $p.ExitCode
}
New-Item -ItemType File -Force -Path "$Work\empty.txt" | Out-Null

function Download($url, $dest) {
    try { Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing -TimeoutSec 600; return $true } catch { return $false }
}

# --- 1. opencode ------------------------------------------------------------
function Brain-Opencode {
    Progress "opencode"
    if (-not (Get-Command opencode -EA SilentlyContinue)) {
        $bin = "$HOME_DIR\.opencode\bin"
        New-Item -ItemType Directory -Force -Path $bin | Out-Null
        $zip = "$Work\opencode.zip"
        if (Download "https://github.com/anomalyco/opencode/releases/latest/download/opencode-windows-x64.zip" $zip) {
            Expand-Archive -Path $zip -DestinationPath $bin -Force
            $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
            if ($userPath -notlike "*$bin*") { [Environment]::SetEnvironmentVariable("Path", "$userPath;$bin", "User") }
        }
        Refresh-Path
    }
    if (-not (Get-Command opencode -EA SilentlyContinue)) { Write-Output "STEP_FAIL:brain.opencode:the opencode download left no opencode.exe"; return $false }
    Progress "opencode - checking it answers"
    $out = ""
    foreach ($try in 1..2) {
        $null = Run-Capped "opencode" @("run", "-m", "opencode/deepseek-v4.1-flash-free", "Reply with exactly: ok") 60 "opencode" "$Work\oc.out"
        $out = Strip-Ansi ((Get-Content "$Work\oc.out", "$Work\oc.out.err" -Raw -EA SilentlyContinue) -join "`n")
        if ($out -match "(?i)(^|[^A-Za-z0-9])ok([^A-Za-z0-9]|$)") { Write-Output "BRAIN_READY:opencode"; return $true }
    }
    $last = ($out -split "`n" | Where-Object { $_.Trim() } | Select-Object -Last 1)
    Write-Output "STEP_FAIL:brain.opencode:opencode did not answer on its free model ($last)"
    return $false
}

# --- 2. the pick ------------------------------------------------------------
function Await-Login($driver, $proc, [scriptblock]$signedIn) {
    $deadline = (Get-Date).AddSeconds($LoginTimeoutS)
    $n = 0
    while ((Get-Date) -lt $deadline) {
        if (& $signedIn) { if ($proc -and -not $proc.HasExited) { try { $proc.Kill() } catch { } }; Write-Output "BRAIN_READY:$driver"; return }
        Start-Sleep -Seconds 3; $n++
        if ($n % 10 -eq 0) { Progress "$driver - waiting for you to sign in" }
    }
    if ($proc -and -not $proc.HasExited) { try { $proc.Kill() } catch { } }
    Write-Output "STEP_FAIL:brain.${driver}:timed out"
}

function Start-Login($file, $argList, $outFile) {
    return Start-Process $file -ArgumentList $argList -RedirectStandardOutput $outFile -RedirectStandardError "$outFile.err" -RedirectStandardInput "$Work\empty.txt" -PassThru -WindowStyle Hidden
}
function Read-Log($outFile) { return Strip-Ansi ((Get-Content $outFile, "$outFile.err" -Raw -EA SilentlyContinue) -join "`n") }

function Brain-Claude {
    Progress "Claude Code"
    if (-not (Get-Command claude -EA SilentlyContinue)) { try { irm https://claude.ai/install.ps1 | iex } catch { }; Refresh-Path }
    if (-not (Get-Command claude -EA SilentlyContinue)) { Write-Output "STEP_FAIL:brain.claude:the Claude Code installer left no claude"; return }
    $signed = { ((claude auth status --json 2>$null) -join "") -match '"loggedIn"\s*:\s*true' }
    if (& $signed) { Write-Output "BRAIN_READY:claude"; return }
    Progress "Claude Code - sign-in"
    $log = "$Work\claude.login"
    $proc = Start-Login "claude" @("auth", "login") $log
    $url = $null
    foreach ($i in 1..60) { if ((Read-Log $log) -match "(https://[^\s`"<>]+)") { $url = $matches[1]; break }; if ($proc.HasExited) { break }; Start-Sleep -Seconds 1 }
    if (-not $url) { Write-Output "STEP_FAIL:brain.claude:claude auth login printed no sign-in link"; return }
    Write-Output "TOUCH:claude-login"
    Write-Output "AUTH:claude-login:${url}:"
    Await-Login "claude" $proc $signed
}

function Brain-Codex {
    Progress "Codex"
    if (-not (Get-Command codex -EA SilentlyContinue)) {
        $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "aarch64" } else { "x86_64" }
        $bin = "$HOME_DIR\.local\bin"
        New-Item -ItemType Directory -Force -Path $bin | Out-Null
        if (Download "https://github.com/openai/codex/releases/latest/download/codex-$arch-pc-windows-msvc.exe" "$bin\codex.exe") { Refresh-Path }
    }
    if (-not (Get-Command codex -EA SilentlyContinue)) { Write-Output "STEP_FAIL:brain.codex:the Codex download failed (github.com/openai/codex releases)"; return }
    $signed = { ((codex login status 2>&1) -join "") -match "(?i)logged in" }
    if (& $signed) { Write-Output "BRAIN_READY:codex"; return }
    Progress "Codex - sign-in"
    $log = "$Work\codex.login"
    $proc = Start-Login "codex" @("login", "--device-auth") $log
    $url = $null; $code = $null
    foreach ($i in 1..60) {
        $t = Read-Log $log
        if ($t -match "(https://[^\s`"<>]+)") { $url = $matches[1] }
        if ($t -match "(?s)one-time code[^\r\n]*[\r\n]+\s*([A-Z0-9][A-Z0-9-]+)") { $code = $matches[1] }
        if ($url -and $code) { break }
        if ($proc.HasExited) { break }
        Start-Sleep -Seconds 1
    }
    if (-not $url -or -not $code) { Write-Output "STEP_FAIL:brain.codex:codex login --device-auth printed no link or code"; return }
    Write-Output "TOUCH:codex-device"
    Write-Output "AUTH:codex-device:${url}:${code}"
    Await-Login "codex" $proc $signed
}

function Brain-Agy {
    Progress "Antigravity"
    if (-not (Get-Command agy -EA SilentlyContinue)) { try { irm https://antigravity.google/cli/install.ps1 | iex } catch { }; Refresh-Path }
    if (-not (Get-Command agy -EA SilentlyContinue)) { Write-Output "STEP_FAIL:brain.agy:the Antigravity installer left no agy"; return }
    # agy has no headless sign-in command: the app finishes it.
    Write-Output "STEP_FAIL:brain.agy:needs sign-in in the app"
}

if (-not (Brain-Opencode)) { Write-Output "FAILED:opencode did not become ready"; exit 1 }
switch ($Pick) {
    "claude" { Brain-Claude }
    "codex"  { Brain-Codex }
    "agy"    { Brain-Agy }
}
Remove-Item -Recurse -Force $Work -EA SilentlyContinue
Write-Output "DONE"
exit 0
