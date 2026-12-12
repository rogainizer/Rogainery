[CmdletBinding(SupportsShouldProcess = $true)]
param()

$ErrorActionPreference = 'Stop'
$ruleName = 'Rogainery-Multiplayer-8787-LAN'
$administrator = [System.Security.Principal.WindowsPrincipal]::new(
    [System.Security.Principal.WindowsIdentity]::GetCurrent()
)

$existingRule = @(Get-NetFirewallRule -PolicyStore PersistentStore |
    Where-Object { $_.Name -eq $ruleName })
if ($existingRule.Count -gt 0) {
    throw "Firewall rule '$ruleName' already exists. Inspect it before making changes."
}

if (-not $PSCmdlet.ShouldProcess('TCP port 8787 from 192.168.86.0/24 on private networks', 'Create inbound firewall rule')) {
    return
}

if (-not $administrator.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $executable = if ($PSVersionTable.PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' }
    $powerShell = Join-Path $PSHOME $executable
    try {
        $process = Start-Process -FilePath $powerShell -ArgumentList @('-NoProfile', '-File', "`"$PSCommandPath`"") `
            -Verb RunAs -Wait -PassThru -ErrorAction Stop
    } catch [System.ComponentModel.Win32Exception] {
        if ($_.Exception.NativeErrorCode -eq 1223) {
            throw 'Administrator approval was cancelled. No firewall rule was added.'
        }
        throw
    }
    if ($process.ExitCode -ne 0) {
        throw "Elevated firewall setup failed with exit code $($process.ExitCode). Run the script from an Administrator PowerShell for details."
    }
    Write-Output 'Firewall rule created for TCP port 8787 from 192.168.86.0/24 on private networks.'
    return
}

New-NetFirewallRule `
    -Name $ruleName `
    -DisplayName 'Rogainery multiplayer (TCP 8787, 192.168.86.0/24)' `
    -Description 'Allow Rogainery multiplayer connections from the 192.168.86.0/24 local network.' `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort 8787 `
    -RemoteAddress '192.168.86.0/24' `
    -Profile Private `
    -Enabled True `
    -Confirm:$false | Out-Null

Write-Output 'Firewall rule created for TCP port 8787 from 192.168.86.0/24 on private networks.'
