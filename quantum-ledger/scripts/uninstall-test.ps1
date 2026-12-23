# Checks what the Windows installer in release/ does with the user's data: it stays after an
# update, a reinstall, a silent uninstall and an uninstall where nothing is ticked, and it only
# goes when "Delete all my data" is ticked in the uninstaller's window.
#
# Usage: powershell -File scripts/uninstall-test.ps1   (on Windows, after building)
# It deletes the app's real data, so outside CI it only runs where there is none.
param([string]$Screenshots)
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Win {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr window);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  public struct Rect { public int Left, Top, Right, Bottom; }
  public class Item { public IntPtr Handle; public string Text; public int Id; public bool Enabled; }
  static Item Describe(IntPtr h) {
    var text = new StringBuilder(1024);
    GetWindowText(h, text, text.Capacity);
    return new Item { Handle = h, Text = text.ToString(), Id = GetDlgCtrlID(h), Enabled = IsWindowEnabled(h) };
  }
  public static List<Item> Windows() {
    var found = new List<Item>();
    EnumWindows((h, _) => { if (IsWindowVisible(h)) found.Add(Describe(h)); return true; }, IntPtr.Zero);
    return found;
  }
  public static List<Item> Children(IntPtr parent) {
    var found = new List<Item>();
    EnumChildWindows(parent, (h, _) => { if (IsWindowVisible(h)) found.Add(Describe(h)); return true; }, IntPtr.Zero);
    return found;
  }
}
'@
[void][Win]::SetProcessDPIAware()

$setup = (Get-Item "$PSScriptRoot/../release/*-Setup-x64.exe").FullName
$data = "$env:APPDATA\Quantum Ledger"
$perUser = "$env:LOCALAPPDATA\Programs\Quantum Ledger"
$forEveryone = "$env:ProgramFiles\Quantum Ledger"
$tickText = '&Delete all my data*'

function Fail($what) {
  Write-Host "Windows that are open:"
  [Win]::Windows() | Where-Object Text | ForEach-Object { Write-Host "  $($_.Text)"; [Win]::Children($_.Handle) | Where-Object { $_.Text -and $_.Text.Length -lt 300 } | ForEach-Object { Write-Host "    [$($_.Id)] $($_.Text)" } }
  throw "FAILED: $what"
}
function WaitFor($what, $seconds, [scriptblock]$check) {
  $end = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $end) {
    $result = & $check
    if ($result) { return $result }
    Start-Sleep -Milliseconds 300
  }
  Fail $what
}

function Install([string[]]$options) {
  Start-Process $setup -ArgumentList (@('/S') + $options) -Wait
}
function AddData {
  New-Item -ItemType Directory -Force "$data\data", "$data\updates", "$data\Local Storage\leveldb" | Out-Null
  foreach ($file in 'data\game-ledger.db', 'data\backup-before-update-4.db', 'updates\setup.exe', 'Local Storage\leveldb\000003.log', 'Preferences') {
    Set-Content "$data\$file" "kept: $file"
  }
}
function CheckKept($after) {
  foreach ($file in 'data\game-ledger.db', 'data\backup-before-update-4.db', 'updates\setup.exe', 'Local Storage\leveldb\000003.log', 'Preferences') {
    if (-not (Test-Path "$data\$file") -or (Get-Content "$data\$file") -ne "kept: $file") { Fail "$file is gone after $after" }
  }
  Write-Host "OK: the data is still there after $after"
}
function CheckInstalled($folder) { if (-not (Test-Path "$folder\Quantum Ledger.exe")) { Fail "the app isn't in $folder" } }
function WaitUntilRemoved($folder) {
  WaitFor "the uninstaller did not remove $folder" 90 { -not (Test-Path "$folder\Quantum Ledger.exe") } | Out-Null
  # It runs from a copy in the temporary folder.
  WaitFor 'the uninstaller did not close' 60 { -not (Get-Process | Where-Object { $_.Path -like '*\~nsu*' }) } | Out-Null
}

# Finds a control in the uninstaller's windows, by its number or text.
function Find($id, $text) {
  foreach ($window in [Win]::Windows() | Where-Object Text -like 'Quantum Ledger Uninstall*') {
    foreach ($item in [Win]::Children($window.Handle)) {
      if (($id -and $item.Id -eq $id -and $item.Enabled) -or ($text -and $item.Text -like $text)) { return $item }
    }
  }
}
function Press($item) { [void][Win]::PostMessage($item.Handle, 0xF5, 0, 0) } # BM_CLICK
function IsTicked($item) { [Win]::SendMessage($item.Handle, 0xF0, 0, 0) -eq 1 } # BM_GETCHECK
function Screenshot($name) {
  if (-not $Screenshots) { return }
  New-Item -ItemType Directory -Force $Screenshots | Out-Null
  $window = @([Win]::Windows() | Where-Object Text -like 'Quantum Ledger Uninstall*')[0]
  [void][Win]::SetForegroundWindow($window.Handle)
  Start-Sleep -Milliseconds 700
  $r = New-Object Win+Rect
  [void][Win]::GetWindowRect($window.Handle, [ref]$r)
  $image = New-Object System.Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
  [System.Drawing.Graphics]::FromImage($image).CopyFromScreen($r.Left, $r.Top, 0, 0, $image.Size)
  $image.Save("$Screenshots\$name.png")
}

# Opens the uninstaller and goes on until it asks about the data, or is done.
function StartUninstall($folder) {
  Start-Process "$folder\Uninstall Quantum Ledger.exe"
  $next = WaitFor 'the uninstaller did not open' 60 { Find 1 }
  Press $next
  WaitFor 'the uninstaller did not finish' 120 { (Find 0 $tickText) -or (Find 0 '*has been uninstalled*') } | Out-Null
}
function Finish($folder) {
  WaitFor 'the last page did not open' 60 { Find 0 '*has been uninstalled*' } | Out-Null
  Press (Find 1)
  WaitUntilRemoved $folder
}

if (-not $env:CI -and (Test-Path $data)) { throw "$data holds real data" }
Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue

AddData
Install
CheckInstalled $perUser
CheckKept 'installing'
# How the app updates itself. This runs the uninstaller of the installed version.
Install '--updated'
CheckInstalled $perUser
CheckKept 'an update'
Install
CheckInstalled $perUser
CheckKept 'installing again'
Start-Process "$perUser\Uninstall Quantum Ledger.exe" -ArgumentList '/S' -Wait
WaitUntilRemoved $perUser
CheckKept 'a silent uninstall'

Install
StartUninstall $perUser
$tick = Find 0 $tickText
if (-not $tick) { Fail 'the uninstaller did not ask about the data' }
if (IsTicked $tick) { Fail 'deleting the data is on by default' }
Screenshot 'uninstaller'
Press (Find 1)
Finish $perUser
CheckKept 'an uninstall without the tick'

# With a file in use, as when the portable version is open.
Install
$inUse = [IO.File]::Open("$data\data\game-ledger.db", 'Open', 'Read', 'None')
StartUninstall $perUser
$tick = Find 0 $tickText
Press $tick
WaitFor 'the box did not get ticked' 10 { IsTicked $tick } | Out-Null
Screenshot 'uninstaller-ticked'
Press (Find 1)
WaitFor 'the uninstaller did not say that a file is in use' 30 { Find 0 'Some files are in use*' } | Out-Null
$inUse.Close()
Press (Find 4) # Retry
Finish $perUser
if (Test-Path $data) { Fail 'the data is still there after an uninstall with the tick' }
if (Test-Path "$env:LOCALAPPDATA\quantum-ledger-updater") { Fail 'the copy of the installer is still there' }
Write-Host 'OK: the data is gone after an uninstall with the tick'

Install
StartUninstall $perUser
if (Find 0 $tickText) { Fail 'the uninstaller asked about data that is not there' }
Finish $perUser
Write-Host 'OK: without data, the uninstaller does not ask'

AddData
Install '/allusers'
CheckInstalled $forEveryone
StartUninstall $forEveryone
$tick = Find 0 $tickText
if (-not $tick) { Fail 'the uninstaller did not ask about the data' }
Press $tick
WaitFor 'the box did not get ticked' 10 { IsTicked $tick } | Out-Null
Press (Find 1)
Finish $forEveryone
if (Test-Path $data) { Fail 'the data is still there after an uninstall for everyone with the tick' }
Write-Host 'OK: the data is gone after an uninstall for everyone with the tick'
