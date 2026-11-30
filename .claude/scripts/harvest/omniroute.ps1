# omniroute.ps1 - the token-harvest gateway on a Windows laptop: OmniRoute on 127.0.0.1:20128, as a
# Scheduled Task that starts at logon, with its secrets generated once and its keys in Credential Manager.
# The Windows twin of omniroute.sh (launchd + Keychain + openssl); same verbs, same one-line answers.
#
#   omniroute.ps1 init        write ~/.omniroute/.env (secrets, loopback, API key required) once
#   omniroute.ps1 install     init + Scheduled Task "Databayt OmniRoute" (logon, restarts on failure) + start it
#   omniroute.ps1 uninstall   remove the task (data in ~/.omniroute stays)
#   omniroute.ps1 status      ok | down | missing - one line, exit 0/1/2 (readiness probe)
#   omniroute.ps1 key         print the OmniRoute API key (Credential Manager OMNIROUTE_API_KEY); never into a log
#   omniroute.ps1 admin       print the dashboard password (Credential Manager OMNIROUTE_ADMIN_PASSWORD)
#   --dry-run                 init / install / uninstall: say what would change, change nothing
#
# Why each setting is as in omniroute.sh: a random admin password and REQUIRE_API_KEY=true even on
# loopback; it runs from ~/.omniroute because OmniRoute reads a .env from its working folder. No admin
# rights: the task runs as the signed-in person, only when they are signed in.
# Secrets live in the store Machine's keyring uses (lib/credstore.ps1 documents the item layout).
# Windows PowerShell 5.1 compatible: no &&, no ternary. Canonical copy in kun.

$ErrorActionPreference = "Stop"

$Verb = "status"
$DryRun = $false
if ($args.Count -gt 0 -and -not ($args[0].StartsWith("-"))) { $Verb = $args[0] }
foreach ($a in $args) { if ($a -eq "--dry-run" -or $a -eq "-DryRun") { $DryRun = $true } }
$script:Rc = 0

$HomeDir = Join-Path $env:USERPROFILE ".omniroute"
$EnvFile = Join-Path $HomeDir ".env"
$RunFile = Join-Path $HomeDir "run.ps1"
$LogFile = Join-Path $HomeDir "omniroute.log"
$TaskName = "Databayt OmniRoute"
$Port = $env:OMNIROUTE_PORT
if ([string]::IsNullOrEmpty($Port)) { $Port = "20128" }

. (Join-Path $PSScriptRoot "..\lib\credstore.ps1")

function Find-Bin {
    # npm puts omniroute.cmd, omniroute.ps1 and a sh shim on PATH; the .cmd runs without any policy.
    $c = Get-Command "omniroute.cmd" -ErrorAction SilentlyContinue
    if ($c -eq $null) { $c = Get-Command "omniroute" -ErrorAction SilentlyContinue }
    if ($c -eq $null) { return $null }
    return $c.Source
}

function New-Hex([int]$Bytes) {
    $b = New-Object byte[] $Bytes
    $r = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $r.GetBytes($b)
    $r.Dispose()
    return (($b | ForEach-Object { $_.ToString("x2") }) -join "")
}

function New-B64([int]$Bytes) {
    $b = New-Object byte[] $Bytes
    $r = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $r.GetBytes($b)
    $r.Dispose()
    return [Convert]::ToBase64String($b)
}

function Write-NoBom([string]$Path, [string]$Text) {
    [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function Lock-ToMe([string]$Path) {
    # Equivalent of chmod 600/700: only the signed-in person. Best effort.
    try { & icacls.exe $Path /inheritance:r /grant:r ($env:USERNAME + ":(F)") 2>&1 | Out-Null } catch { }
}

function Do-Init {
    # .NET, not Test-Path/Get-Content: a provider or ACL quirk must throw here, never fall through
    # to a rewrite that replaces the secrets OmniRoute's database was encrypted with.
    if ([System.IO.File]::Exists($EnvFile)) {
        $existing = [System.IO.File]::ReadAllText($EnvFile)
        # A JWT_SECRET line with a value. (Element by element: in PowerShell a comma binds tighter than +,
        # so `"K=" + $v, "next"` builds an array and once wrote every value on a line of its own.)
        $jwt = $existing -split "`n" | Where-Object { $_.StartsWith("JWT_SECRET=", [System.StringComparison]::Ordinal) -and $_.Length -gt 11 }
        if ($jwt) {
            Write-Output "omniroute: $EnvFile exists"
            return
        }
        # Never replace a .env we did not understand: its keys may be what the database is encrypted with.
        Write-Error ("omniroute: $EnvFile exists without a JWT_SECRET line (" + $existing.Length + " chars); move it aside to start over")
        exit 1
    }
    if ($DryRun) {
        Write-Output "omniroute: dry run - would write $EnvFile and store OMNIROUTE_ADMIN_PASSWORD in Credential Manager"
        return
    }
    if (-not (Test-Path $HomeDir)) { New-Item -ItemType Directory -Path $HomeDir | Out-Null }
    Lock-ToMe $HomeDir
    $admin = Get-KunSecret "OMNIROUTE_ADMIN_PASSWORD"
    if ([string]::IsNullOrEmpty($admin)) {
        $admin = (New-B64 30) -replace "[/+=]", ""
        $admin = $admin.Substring(0, [Math]::Min(24, $admin.Length))
        Set-KunSecret "OMNIROUTE_ADMIN_PASSWORD" $admin
    }
    $lines = @(
        "# Written by kun .claude/scripts/harvest/omniroute.ps1 - OmniRoute's own secrets, this computer only.",
        ("JWT_SECRET=" + (New-B64 48)),
        ("API_KEY_SECRET=" + (New-Hex 32)),
        ("STORAGE_ENCRYPTION_KEY=" + (New-Hex 32)),
        "STORAGE_ENCRYPTION_KEY_VERSION=v1",
        ("INITIAL_PASSWORD=" + $admin),
        "REQUIRE_API_KEY=true",
        "OMNIROUTE_SERVER_HOST=127.0.0.1",
        "APP_BIND_HOST=127.0.0.1",
        ("PORT=" + $Port)
    )
    Write-NoBom $EnvFile (($lines -join "`n") + "`n")
    Lock-ToMe $EnvFile
    Write-Output "omniroute: wrote $EnvFile (admin password in Credential Manager $KunService/OMNIROUTE_ADMIN_PASSWORD)"
}

function Get-Status {
    if ((Find-Bin) -eq $null) { return "missing" }
    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/api/health")
    $req.Timeout = 3000
    $req.Proxy = $null
    $code = 0
    try {
        $resp = $req.GetResponse()
        $code = [int]$resp.StatusCode
        $resp.Close()
    } catch [System.Net.WebException] {
        if ($_.Exception.Response -ne $null) { $code = [int]$_.Exception.Response.StatusCode }
    } catch { }
    if ($code -eq 200 -or $code -eq 401 -or $code -eq 403) { return "ok" }
    return "down"
}

function Do-Install {
    Do-Init
    $bin = Find-Bin
    if ($bin -eq $null) {
        [Console]::Error.WriteLine("omniroute: not installed - npm install -g omniroute")
        $script:Rc = 2
        return
    }
    $run = @(
        "# Written by kun omniroute.ps1 install - the Scheduled Task runs this.",
        ("Set-Location -LiteralPath '" + $HomeDir + "'"),
        ("& '" + $bin + "' serve --no-open --no-tray --port " + $Port + " *>> '" + $LogFile + "'"),
        "exit `$LASTEXITCODE"
    )
    if ($DryRun) {
        Write-Output "omniroute: dry run - would write $RunFile and register the task '$TaskName' (at logon, no admin)"
        Write-Output ("  action: powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File " + $RunFile)
        return
    }
    Write-NoBom $RunFile (($run -join "`r`n") + "`r`n")
    $user = $env:USERDOMAIN + "\" + $env:USERNAME
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $RunFile + '"') -WorkingDirectory $HomeDir
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
    Start-ScheduledTask -TaskName $TaskName
    for ($i = 0; $i -lt 60; $i++) {
        if ((Get-Status) -eq "ok") {
            Write-Output "omniroute: up on 127.0.0.1:$Port"
            return
        }
        Start-Sleep -Seconds 1
    }
    [Console]::Error.WriteLine("omniroute: started but not answering yet - see $LogFile")
    $script:Rc = 1
}

function Do-Uninstall {
    $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($t -eq $null) { Write-Output "omniroute: no task to remove"; return }
    if ($DryRun) { Write-Output "omniroute: dry run - would stop and remove the task '$TaskName'"; return }
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    # The task's child process (the gateway) is not always taken down with it.
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*omniroute*serve*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Write-Output "omniroute: task removed"
}

switch ($Verb) {
    "init" { Do-Init }
    "install" { Do-Install }
    "uninstall" { Do-Uninstall }
    "status" {
        $s = Get-Status
        Write-Output $s
        if ($s -eq "ok") { $script:Rc = 0 } elseif ($s -eq "down") { $script:Rc = 1 } else { $script:Rc = 2 }
    }
    "key" {
        $k = Get-KunSecret "OMNIROUTE_API_KEY"
        if ([string]::IsNullOrEmpty($k)) {
            [Console]::Error.WriteLine("omniroute: no API key yet - Machine > Providers, or: node omni.mjs mint-key")
            $script:Rc = 1
        } else { Write-Output $k }
    }
    "admin" {
        $k = Get-KunSecret "OMNIROUTE_ADMIN_PASSWORD"
        if ([string]::IsNullOrEmpty($k)) { $script:Rc = 1 } else { Write-Output $k }
    }
    default {
        Get-Content $PSCommandPath -TotalCount 12 | ForEach-Object { $_ -replace "^# ?", "" }
        $script:Rc = 64
    }
}
exit $script:Rc
