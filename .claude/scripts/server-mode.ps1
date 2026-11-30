# server-mode.ps1: server mode for a Windows laptop: the screen goes dark after a chosen number of
# idle minutes on mains power, the machine never sleeps or hibernates on mains, and a shut lid on
# mains does nothing. Battery behaviour is left exactly as it is. The Windows twin of
# keepawake-admin.sh (macOS); the Kun app reads the same JSON from both.
#
#   powershell -File server-mode.ps1 apply [--minutes N] [--message] [--dry-run]
#   powershell -File server-mode.ps1 rollback [--dry-run]
#   powershell -File server-mode.ps1 status [--json]
#   --dry-run prints what would change and asks for nothing.
#   --message is accepted and ignored: a lock-screen line is not supported on Windows here.
#
# Written for Windows PowerShell 5.1 (the one every Windows ships): no ??, ?., && or ternary.
#
# Commands and the settings they touch were read from Microsoft Learn on 2026-11-30:
#   powercfg options (/query, /change, /setacvalueindex, /setactive, /getactivescheme):
#     https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
#     The page says admin rights are needed only for the reports (/energy, /systempowerreport...); it
#     names no such need for these options, so apply and rollback first run as the person and
#     ask for elevation only if powercfg refuses.
#   Lid close action  LIDACTION  5ca83367-6e45-459f-a27b-476b1d01c936  0 = Do Nothing
#     https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/power-button-and-lid-settings-lid-switch-close-action
#   Turn off display after  VIDEOIDLE  3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e  (seconds, 0 = never)
#     https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/display-settings-display-idle-timeout
#   Sleep after  STANDBYIDLE  29f6c1db-86da-48c5-9fdb-f2b67b1f44da  (seconds, 0 = never)
#     https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/sleep-settings-sleep-idle-timeout
#   Hibernate after  HIBERNATEIDLE  9d7815a6-7ee4-497e-8888-515a05f02364  (seconds, 0 = never)
#     https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/sleep-settings-hibernate-idle-timeout
#   The subgroups are named by their powercfg aliases SUB_VIDEO, SUB_SLEEP and SUB_BUTTONS.
#
# Elevation: if powercfg refuses as the person, that one step is re-run through Windows' own UAC
# prompt (Start-Process -Verb RunAs). No password is asked for, passed or stored here.
#
# Before-state: $env:ProgramData\Kun\server-before.json, written once by the first apply, before
# anything is changed: the active scheme and the mains values of the three timeouts and the lid
# action. Rollback restores exactly those (each value checked against what the setting accepts)
# and removes the file. Nothing else is ever written.
#
# Keyboard backlight is the maker's own setting on these laptops and is not touched here.

$ErrorActionPreference = 'Stop'

$Mode = 'status'
if ($args.Count -gt 0) { $Mode = [string]$args[0] }
$Rest = @()
if ($args.Count -gt 1) { $Rest = @($args[1..($args.Count - 1)]) }

$IsWin = ([System.Environment]::OSVersion.Platform -eq 'Win32NT')
$Usage = 'usage: server-mode.ps1 apply [--minutes N] [--message] [--dry-run] | rollback [--dry-run] | status [--json]'

# The wrong OS answers plainly and exits 0.
if (-not $IsWin) {
    $osName = 'unknown'
    try { $osName = ([string](& uname -s)).Trim().ToLower() } catch { $osName = 'unknown' }
    if (($Mode -eq 'status') -and ($Rest -contains '--json')) {
        Write-Output ('{"os":"' + $osName + '","supported":false}')
    } else {
        Write-Output ('server-mode.ps1: for Windows only (this is ' + $osName + '). Nothing was changed.')
    }
    exit 0
}

$BeforeDir = Join-Path $env:ProgramData 'Kun'
$BeforeFile = Join-Path $BeforeDir 'server-before.json'
$MachineSettings = Join-Path $env:USERPROFILE '.kun\machine\settings.json'

$OptMinutes = ''
$OptDry = $false
$OptJson = $false
$Exit = 0

function Test-WholeMinutes([string]$s) {  # 1..180, digits only; anything else is no answer
    if ($s -notmatch '^[0-9]{1,3}$') { return $false }
    $n = [int]$s
    return (($n -ge 1) -and ($n -le 180))
}

function Test-Digits([string]$s, [int64]$max) {  # a whole number 0..$max, digits only
    if ($s -notmatch '^[0-9]{1,10}$') { return $false }
    return ([int64]$s -le $max)
}

function Get-WantedMinutes {  # --minutes, then server.minutes in this machine's settings, then 10
    if (Test-WholeMinutes $OptMinutes) { return [int]$OptMinutes }
    try {
        if (Test-Path -LiteralPath $MachineSettings) {
            $cfg = Get-Content -Raw -LiteralPath $MachineSettings | ConvertFrom-Json
            $v = [string]$cfg.server.minutes
            if (Test-WholeMinutes $v) { return [int]$v }
        }
    } catch { }
    return 10
}

function Test-IsAdmin {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# The one place powercfg is started. Output is language-dependent, so callers read only exit codes
# and the 0x... numbers of /query, never words.
# https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
function Invoke-Powercfg([string[]]$PcArgs) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'   # 5.1 turns native stderr into a terminating error under 'Stop'
    try {
        $text = (& powercfg.exe $PcArgs 2>&1 | Out-String)
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $old }
    return New-Object PSObject -Property @{ Code = $code; Text = $text }
}

function Get-ActiveScheme {
    # https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
    $r = Invoke-Powercfg @('/getactivescheme')
    if ($r.Code -ne 0) { return $null }
    $m = [regex]::Match($r.Text, '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}')
    if ($m.Success) { return $m.Value.ToLower() }
    return $null
}

# Reads one setting of a scheme; /query prints "Current AC Power Setting Index: 0x..." then the DC
# line, so the last two 0x numbers are mains then battery whatever the language.
function Read-Setting([string]$Scheme, [string]$Sub, [string]$Setting) {
    # https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
    $r = Invoke-Powercfg @('/query', $Scheme, $Sub, $Setting)
    if ($r.Code -ne 0) { return $null }
    $hits = [regex]::Matches($r.Text, '0x[0-9a-fA-F]{1,8}')
    if ($hits.Count -lt 2) { return $null }
    $ac = [Convert]::ToInt64($hits[$hits.Count - 2].Value.Substring(2), 16)
    $dc = [Convert]::ToInt64($hits[$hits.Count - 1].Value.Substring(2), 16)
    return New-Object PSObject -Property @{ Ac = $ac; Dc = $dc }
}

function Get-Now {  # everything status and the before-state need, in one object
    $scheme = Get-ActiveScheme
    $now = New-Object PSObject -Property @{ Scheme = $scheme; Video = $null; Sleep = $null; Hibernate = $null; Lid = $null }
    if ($scheme) {
        $now.Video = Read-Setting $scheme 'SUB_VIDEO' 'VIDEOIDLE'
        $now.Sleep = Read-Setting $scheme 'SUB_SLEEP' 'STANDBYIDLE'
        $now.Hibernate = Read-Setting $scheme 'SUB_SLEEP' 'HIBERNATEIDLE'
        $now.Lid = Read-Setting $scheme 'SUB_BUTTONS' 'LIDACTION'
    }
    return $now
}

function Get-PowerSource {  # "AC Power" / "Battery Power" and a percent, from Win32_Battery (no battery = mains)
    $src = 'AC Power'
    $pct = $null
    try {
        $b = Get-CimInstance -ClassName Win32_Battery -ErrorAction Stop | Select-Object -First 1
        if ($b) {
            # 1 discharging, 4 low, 5 critical, 10 undefined: on the battery. 2, 3, 6-9, 11: on mains.
            if (@(1, 4, 5, 10) -contains [int]$b.BatteryStatus) { $src = 'Battery Power' }
            if ($b.EstimatedChargeRemaining -ne $null) { $pct = [int]$b.EstimatedChargeRemaining }
        }
    } catch { }
    return New-Object PSObject -Property @{ Source = $src; Percent = $pct }
}

function Read-Before {  # the saved before-state, every value checked; $null when there is none or it is not usable
    if (-not (Test-Path -LiteralPath $BeforeFile)) { return $null }
    try {
        $j = Get-Content -Raw -LiteralPath $BeforeFile | ConvertFrom-Json
        $scheme = [string]$j.scheme
        if ($scheme -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') { return $null }
        foreach ($k in @('video_ac', 'standby_ac', 'hibernate_ac')) {
            if (-not (Test-Digits ([string]$j.$k) 864000)) { return $null }   # seconds, up to ten days
        }
        # 0 nothing, 1 sleep, 2 hibernate, 3 shut down; null = the machine has no lid (a desktop), so there is nothing to restore
        $lid = $null
        if ($j.lid_ac -ne $null) {
            if (-not (Test-Digits ([string]$j.lid_ac) 3)) { return $null }
            $lid = [int64]$j.lid_ac
        }
        return New-Object PSObject -Property @{
            Scheme = $scheme.ToLower(); Video = [int64]$j.video_ac; Sleep = [int64]$j.standby_ac
            Hibernate = [int64]$j.hibernate_ac; Lid = $lid
        }
    } catch { return $null }
}

function Minutes-Of($setting, [string]$side) {  # whole minutes, or $null when it could not be read
    if ($setting -eq $null) { return $null }
    if ($side -eq 'ac') { return [int][math]::Round($setting.Ac / 60) }
    return [int][math]::Round($setting.Dc / 60)
}

function Show([object]$v) { if ($v -eq $null) { return 'unknown' } else { return [string]$v } }
function Json-Num([object]$v) { if ($v -eq $null) { return 'null' } else { return ([string][int64]$v) } }
function Json-Bool([bool]$b) { if ($b) { return 'true' } else { return 'false' } }

function Get-Applied($now) {  # mains: never sleeps, never hibernates, and a lid (when the machine has one) does nothing
    if (($now.Sleep -eq $null) -or ($now.Hibernate -eq $null)) { return $false }
    if (($now.Lid -ne $null) -and ($now.Lid.Ac -ne 0)) { return $false }
    return (($now.Sleep.Ac -eq 0) -and ($now.Hibernate.Ac -eq 0))
}

function Show-Status {
    $now = Get-Now
    $p = Get-PowerSource
    $saved = Test-Path -LiteralPath $BeforeFile
    $presence = (($now.Sleep -ne $null) -and ($now.Sleep.Ac -eq 0))
    $sleepWord = (Show (Minutes-Of $now.Sleep 'ac')) + ' min'
    if ($presence) { $sleepWord = 'never' }
    $hibWord = (Show (Minutes-Of $now.Hibernate 'ac')) + ' min'
    if (($now.Hibernate -ne $null) -and ($now.Hibernate.Ac -eq 0)) { $hibWord = 'never' }
    $lidWord = 'no lid setting on this machine'
    if (($now.Lid -ne $null) -and ($now.Lid.Ac -ge 0) -and ($now.Lid.Ac -le 3)) { $lidWord = @('does nothing', 'sleeps', 'hibernates', 'shuts down')[[int]$now.Lid.Ac] }
    $presWord = 'not armed: the machine can still sleep on mains'
    if ($presence) { $presWord = 'armed (the mains sleep timeout is 0)' }
    $savedWord = 'no: rollback has nothing to put back'
    if ($saved) { $savedWord = 'yes: rollback restores this machine''s own values' }
    $pctWord = ''
    if ($p.Percent -ne $null) { $pctWord = ' | ' + $p.Percent + '%' }
    Write-Output ('display sleep     mains ' + (Show (Minutes-Of $now.Video 'ac')) + ' min | battery ' + (Show (Minutes-Of $now.Video 'dc')) + ' min')
    Write-Output ('sleep on mains    ' + $sleepWord + ' | hibernate ' + $hibWord)
    Write-Output ('lid shut (mains)  ' + $lidWord)
    Write-Output 'lock message      not supported on Windows (--message is ignored)'
    Write-Output 'keyboard light    the maker''s own setting: the keyboard''s backlight key, or the maker''s own app'
    Write-Output ('presence          ' + $presWord)
    Write-Output ('saved before      ' + $savedWord)
    Write-Output ('power now         ' + $p.Source + $pctWord)
}

function Show-StatusJson {  # one line, the contract; the Kun app's Settings reads it
    $now = Get-Now
    $p = Get-PowerSource
    $saved = Test-Path -LiteralPath $BeforeFile
    $presence = (($now.Sleep -ne $null) -and ($now.Sleep.Ac -eq 0))
    $lid = 'null'
    if ($now.Lid -ne $null) { $lid = [string]$now.Lid.Ac }
    $line = '{"os":"windows","supported":true' +
        ',"applied":' + (Json-Bool (Get-Applied $now)) +
        ',"display_minutes":{"mains":' + (Json-Num (Minutes-Of $now.Video 'ac')) + ',"battery":' + (Json-Num (Minutes-Of $now.Video 'dc')) + '}' +
        ',"sleep_minutes":{"mains":' + (Json-Num (Minutes-Of $now.Sleep 'ac')) + '}' +
        ',"lid_mains":' + $lid +
        ',"lock_message":false' +
        ',"presence":' + (Json-Bool $presence) +
        ',"saved_before":' + (Json-Bool $saved) +
        ',"power":"' + $p.Source + '"' +
        ',"percent":' + (Json-Num $p.Percent) +
        ',"wants":{"minutes":' + (Get-WantedMinutes) + ',"message":false}}'
    Write-Output $line
}

function Show-DryApply {
    $now = Get-Now
    $m = Get-WantedMinutes
    $lidLine = '  lid shut (mains)  skipped: this machine has no lid setting'
    if ($now.Lid -ne $null) { $lidLine = '  lid shut (mains)  powercfg /setacvalueindex <scheme> SUB_BUTTONS LIDACTION 0   (now: ' + [string]$now.Lid.Ac + ')' }
    $beforeWord = 'saved to ' + $BeforeFile
    if (Test-Path -LiteralPath $BeforeFile) { $beforeWord = 'already saved' }
    Write-Output 'apply (dry run: nothing is changed and no password is asked)'
    Write-Output ('  display           powercfg /change monitor-timeout-ac ' + $m + '   (now: ' + (Show (Minutes-Of $now.Video 'ac')) + ' min)')
    Write-Output ('  sleep on mains    powercfg /change standby-timeout-ac 0   (now: ' + (Show (Minutes-Of $now.Sleep 'ac')) + ' min)')
    Write-Output ('  hibernate         powercfg /change hibernate-timeout-ac 0   (now: ' + (Show (Minutes-Of $now.Hibernate 'ac')) + ' min)')
    Write-Output $lidLine
    Write-Output '  then              powercfg /setactive <scheme>'
    Write-Output '  battery           left as it is'
    Write-Output '  lock-screen line  not supported on Windows'
    Write-Output '  keyboard light    left alone: the maker''s own setting'
    Write-Output ('  before-state      ' + $beforeWord)
    Write-Output '  elevation         asked through the Windows prompt only if powercfg refuses as you'
}

function Show-DryRollback {
    Write-Output 'rollback (dry run: nothing is changed and no password is asked)'
    $b = Read-Before
    if ($b -eq $null) {
        Write-Output '  nothing to put back: no usable saved before-state on this machine'
        return
    }
    Write-Output ('  display           mains ' + ($b.Video / 60) + ' min   (powercfg /setacvalueindex ... SUB_VIDEO VIDEOIDLE ' + $b.Video + ')')
    Write-Output ('  sleep on mains    ' + ($b.Sleep / 60) + ' min   (STANDBYIDLE ' + $b.Sleep + ')')
    Write-Output ('  hibernate         ' + ($b.Hibernate / 60) + ' min   (HIBERNATEIDLE ' + $b.Hibernate + ')')
    if ($b.Lid -ne $null) { Write-Output ('  lid shut (mains)  action ' + $b.Lid + '   (LIDACTION)') } else { Write-Output '  lid shut (mains)  nothing to put back: this machine has no lid setting' }
    Write-Output ('  then              powercfg /setactive ' + $b.Scheme + ' and remove ' + $BeforeFile)
}

function Save-Before($now) {  # first apply only, before anything changes
    if (Test-Path -LiteralPath $BeforeFile) { return $true }
    foreach ($s in @($now.Video, $now.Sleep, $now.Hibernate)) { if ($s -eq $null) { return $false } }
    $lidJson = 'null'   # a desktop has no lid setting
    if ($now.Lid -ne $null) { $lidJson = [string]$now.Lid.Ac }
    if (-not $now.Scheme) { return $false }
    if (-not (Test-Path -LiteralPath $BeforeDir)) { New-Item -ItemType Directory -Path $BeforeDir -Force | Out-Null }
    $json = '{"version":1,"scheme":"' + $now.Scheme + '","video_ac":' + $now.Video.Ac + ',"standby_ac":' + $now.Sleep.Ac + ',"hibernate_ac":' + $now.Hibernate.Ac + ',"lid_ac":' + $lidJson + '}'
    [System.IO.File]::WriteAllText($BeforeFile, $json, (New-Object System.Text.UTF8Encoding($false)))
    return $true
}

# Runs one powercfg step and fails with the step's own name.
function Step([string]$Name, [string[]]$PcArgs) {
    $r = Invoke-Powercfg $PcArgs
    if ($r.Code -ne 0) { throw ('powercfg refused: ' + $Name) }
}

function Do-Apply([int]$Minutes) {  # runs as the person first, then (only if refused) as the elevated step
    $now = Get-Now
    if (-not (Save-Before $now)) { throw 'could not read the current power settings, so nothing was changed' }
    $scheme = $now.Scheme
    # https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
    Step 'display timeout' @('/change', 'monitor-timeout-ac', [string]$Minutes)
    # https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
    Step 'sleep timeout' @('/change', 'standby-timeout-ac', '0')
    # https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
    Step 'hibernate timeout' @('/change', 'hibernate-timeout-ac', '0')
    # https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/power-button-and-lid-settings-lid-switch-close-action
    if ($now.Lid -ne $null) { Step 'lid action' @('/setacvalueindex', $scheme, 'SUB_BUTTONS', 'LIDACTION', '0') }
    # https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
    Step 'activate scheme' @('/setactive', $scheme)
}

function Do-Rollback {
    $b = Read-Before
    if ($b -eq $null) { throw 'there is no usable saved before-state on this machine' }
    $s = $b.Scheme
    # https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/display-settings-display-idle-timeout
    Step 'display timeout' @('/setacvalueindex', $s, 'SUB_VIDEO', 'VIDEOIDLE', [string]$b.Video)
    # https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/sleep-settings-sleep-idle-timeout
    Step 'sleep timeout' @('/setacvalueindex', $s, 'SUB_SLEEP', 'STANDBYIDLE', [string]$b.Sleep)
    # https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/sleep-settings-hibernate-idle-timeout
    Step 'hibernate timeout' @('/setacvalueindex', $s, 'SUB_SLEEP', 'HIBERNATEIDLE', [string]$b.Hibernate)
    # https://learn.microsoft.com/en-us/windows-hardware/customize/power-settings/power-button-and-lid-settings-lid-switch-close-action
    if ($b.Lid -ne $null) { Step 'lid action' @('/setacvalueindex', $s, 'SUB_BUTTONS', 'LIDACTION', [string]$b.Lid) }
    # https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/powercfg-command-line-options
    Step 'activate scheme' @('/setactive', $s)
    Remove-Item -LiteralPath $BeforeFile -Force
}

# Re-runs this one step through the system's own UAC prompt. Returns 0 on success, 1 on a refusal
# or a failure, 2 when the person cancelled the prompt.
function Invoke-Elevated([string]$Verb, [string[]]$Extra) {
    $self = $PSCommandPath
    # the path is pasted into an argument list for an elevated process: plain path characters only
    if ((-not $self) -or ($self -match '[^A-Za-z0-9_ .:\\/()-]')) { Write-Host 'server-mode: refused: the script''s path holds a character other than letters, digits and _ . : \ / ( ) -'; return 1 }
    $list = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $self + '"'), $Verb) + $Extra
    try {
        $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $list -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    } catch {
        return 2   # the prompt was cancelled, or Windows refused to raise it
    }
    if ($p.ExitCode -eq 0) { return 0 }
    return 1
}

function Main {
    if (@('apply', 'rollback', 'status', 'apply-root', 'rollback-root') -notcontains $Mode) { Write-Output $Usage; $script:Exit = 1; return }
    for ($i = 0; $i -lt $Rest.Count; $i++) {
        $a = [string]$Rest[$i]
        if (($Mode -eq 'apply') -and ($a -eq '--minutes')) {
            $v = ''
            if (($i + 1) -lt $Rest.Count) { $v = [string]$Rest[$i + 1] }
            if (-not (Test-WholeMinutes $v)) { Write-Output 'server-mode: --minutes takes a whole number from 1 to 180'; $script:Exit = 1; return }
            $script:OptMinutes = $v
            $i++
        }
        elseif (($Mode -eq 'apply') -and ($a -eq '--message')) { }
        elseif ((@('apply', 'rollback') -contains $Mode) -and ($a -eq '--dry-run')) { $script:OptDry = $true }
        elseif (($Mode -eq 'status') -and ($a -eq '--json')) { $script:OptJson = $true }
        elseif ($Mode -eq 'apply-root') {
            if (-not (Test-WholeMinutes $a)) { Write-Output 'server-mode: apply-root takes minutes 1..180'; $script:Exit = 1; return }
            $script:OptMinutes = $a
        }
        else { Write-Output $Usage; $script:Exit = 1; return }
    }

    if ($Mode -eq 'status') { if ($OptJson) { Show-StatusJson } else { Show-Status }; return }
    if ($Mode -eq 'apply-root') { Do-Apply (Get-WantedMinutes); return }
    if ($Mode -eq 'rollback-root') { Do-Rollback; return }

    if ($Mode -eq 'apply') {
        if ($OptDry) { Show-DryApply; return }
        $m = Get-WantedMinutes
        try { Do-Apply $m }
        catch {
            if (Test-IsAdmin) { Write-Output ('server-mode: not applied: ' + $_.Exception.Message); $script:Exit = 1; return }
            $rc = Invoke-Elevated 'apply-root' @([string]$m)
            if ($rc -eq 2) { Write-Output 'server-mode: not applied: the Windows permission prompt was cancelled.'; $script:Exit = 1; return }
            if ($rc -ne 0) { Write-Output 'server-mode: not applied: the elevated step failed.'; $script:Exit = 1; return }
        }
        Write-Output ('server mode applied (display dark after ' + $m + ' min on mains, no sleep or hibernate on mains, lid shut does nothing)')
        Show-Status
        return
    }

    # rollback
    if ($OptDry) { Show-DryRollback; return }
    if ((Read-Before) -eq $null) { Write-Output 'nothing to roll back: there is no usable saved before-state on this machine'; return }
    try { Do-Rollback }
    catch {
        if (Test-IsAdmin) { Write-Output ('server-mode: not rolled back: ' + $_.Exception.Message); $script:Exit = 1; return }
        $rc = Invoke-Elevated 'rollback-root' @()
        if ($rc -eq 2) { Write-Output 'server-mode: not rolled back: the Windows permission prompt was cancelled.'; $script:Exit = 1; return }
        if ($rc -ne 0) { Write-Output 'server-mode: not rolled back: the elevated step failed.'; $script:Exit = 1; return }
    }
    Write-Output 'server mode rolled back to what this machine had before'
    Show-Status
}

try { Main }
catch { Write-Output ('server-mode: ' + $_.Exception.Message); $Exit = 1 }
exit $Exit
