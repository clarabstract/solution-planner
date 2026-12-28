# Runs a PowerShell script in a console of its own and presses Ctrl+C there
# once a file appears. For slice-component.test.mjs, which starts it with a
# hidden window of its own, so the key reaches nothing else.
param([string] $Shell, [string] $Script, [string] $Arguments, [string] $Folder, [string] $Once)
$k = Add-Type -PassThru -Name Console -Namespace Win32 -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint e, uint group);
'@
$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = $Shell
$info.Arguments = "-NoProfile -ExecutionPolicy Bypass -File $Script $Arguments"
$info.WorkingDirectory = $Folder
$info.UseShellExecute = $false
[void] $k::SetConsoleCtrlHandler([IntPtr]::Zero, $false)
$run = [System.Diagnostics.Process]::Start($info)
[void] $k::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
$end = (Get-Date).AddSeconds(60)
while (-not (Test-Path -LiteralPath $Once) -and (Get-Date) -lt $end) { Start-Sleep -Milliseconds 100 }
[void] $k::GenerateConsoleCtrlEvent(0, 0)
if (-not $run.WaitForExit(30000)) { $run.Kill(); exit 9 }
exit $run.ExitCode
