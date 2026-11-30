# credstore.ps1 - Windows Credential Manager, the same store Machine's Rust `keyring` crate writes.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File credstore.ps1 get <account>     value on stdout, exit 1 if none
#   ... credstore.ps1 set <account>                                                     value read from stdin
#   ... credstore.ps1 has <account>                                                     exit 0 / 1, prints nothing
#   . .\credstore.ps1                                                                   (dot-sourced) defines Get-KunSecret / Set-KunSecret
#
# Item layout (keyring 4.x Windows store, see machine/src/components/profile/rust.rs: service
# org.databayt.kun.machine, account = the key's name): generic credential, target name
# "<account>.<service>", user name = account, password blob = UTF-16LE. Reads accept UTF-8 too.
# Windows PowerShell 5.1 compatible: no &&, no ternary, no ?. operators. Never prints a value except `get`.
param([string]$CredVerb = "", [string]$CredAccount = "")

$KunService = "org.databayt.kun.machine"

if (-not ([System.Management.Automation.PSTypeName]'KunCred').Type) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class KunCred {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct CREDENTIAL {
        public UInt32 Flags;
        public UInt32 Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public UInt32 CredentialBlobSize;
        public IntPtr CredentialBlob;
        public UInt32 Persist;
        public UInt32 AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr cred);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CredWrite(ref CREDENTIAL cred, UInt32 flags);
    [DllImport("advapi32.dll")]
    static extern void CredFree(IntPtr cred);

    public static byte[] Read(string target) {
        IntPtr p;
        if (!CredRead(target, 1, 0, out p)) { return null; }
        try {
            CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
            byte[] blob = new byte[c.CredentialBlobSize];
            if (c.CredentialBlobSize > 0) { Marshal.Copy(c.CredentialBlob, blob, 0, (int)c.CredentialBlobSize); }
            return blob;
        } finally { CredFree(p); }
    }

    public static bool Write(string target, string user, byte[] blob) {
        CREDENTIAL c = new CREDENTIAL();
        c.Type = 1;
        c.TargetName = target;
        c.UserName = user;
        c.Persist = 2;
        c.CredentialBlobSize = (UInt32)blob.Length;
        c.CredentialBlob = Marshal.AllocHGlobal(blob.Length);
        try {
            Marshal.Copy(blob, 0, c.CredentialBlob, blob.Length);
            return CredWrite(ref c, 0);
        } finally { Marshal.FreeHGlobal(c.CredentialBlob); }
    }
}
"@
}

function Get-KunSecret([string]$Name) {
    $blob = [KunCred]::Read($Name + "." + $KunService)
    if ($blob -eq $null -or $blob.Length -eq 0) { return $null }
    $utf16 = (($blob.Length % 2) -eq 0)
    if ($utf16) {
        for ($i = 1; $i -lt $blob.Length; $i += 2) { if ($blob[$i] -ne 0) { $utf16 = $false; break } }
    }
    if ($utf16) { return [System.Text.Encoding]::Unicode.GetString($blob) }
    return [System.Text.Encoding]::UTF8.GetString($blob)
}

function Set-KunSecret([string]$Name, [string]$Value) {
    $blob = [System.Text.Encoding]::Unicode.GetBytes($Value)
    if (-not [KunCred]::Write($Name + "." + $KunService, $Name, $blob)) {
        throw "Credential Manager refused the write for $Name"
    }
}

if ($CredVerb -ne "") {
    if ($CredAccount -eq "") { Write-Error "credstore: no account"; exit 64 }
    switch ($CredVerb) {
        "get" {
            $v = Get-KunSecret $CredAccount
            if ([string]::IsNullOrEmpty($v)) { exit 1 }
            [Console]::Out.Write($v)
            exit 0
        }
        "has" {
            $v = Get-KunSecret $CredAccount
            if ([string]::IsNullOrEmpty($v)) { exit 1 }
            exit 0
        }
        "set" {
            $v = [Console]::In.ReadToEnd().TrimEnd("`r", "`n")
            if ($v -eq "") { Write-Error "credstore: empty value"; exit 65 }
            Set-KunSecret $CredAccount $v
            exit 0
        }
        default { Write-Error "credstore: unknown verb $CredVerb"; exit 64 }
    }
}
