param([int]$WorkerId)
$ErrorActionPreference='Stop'
# The guard owns the only job handle. Closing it kills descendants even after the CLI exits.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AgyJob {
 [DllImport("kernel32.dll")] public static extern IntPtr CreateJobObject(IntPtr a,string n);
 [DllImport("kernel32.dll")] public static extern bool SetInformationJobObject(IntPtr h,int i,IntPtr p,int n);
 [DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr h,IntPtr p);
 [DllImport("kernel32.dll")] public static extern bool QueryInformationJobObject(IntPtr h,int i,IntPtr p,int n,IntPtr ret);
}
'@
if ([IntPtr]::Size -ne 8){exit 2}
$worker=Get-Process -Id $WorkerId
$me=Get-Process -Id $PID
# Pin the process handle before checking identity. A recycled PID is not a child lease.
$workerHandle=$worker.Handle
if (!$worker.Parent -or !$me.Parent -or $worker.Parent.Id -ne $me.Parent.Id -or
    $worker.StartTime -gt $me.StartTime -or $worker.HasExited) { exit 6 }
$h=[AgyJob]::CreateJobObject([IntPtr]::Zero,$null)
$ptr=[Runtime.InteropServices.Marshal]::AllocHGlobal(65536)
[Runtime.InteropServices.Marshal]::Copy([byte[]]::new(144),0,$ptr,144)
[Runtime.InteropServices.Marshal]::WriteInt32($ptr,16,8192)
if(![AgyJob]::SetInformationJobObject($h,9,$ptr,144) -or ![AgyJob]::AssignProcessToJobObject($h,$workerHandle)){exit 3}
[Console]::WriteLine('ready')
$reader=[System.IO.StreamReader]::new([Console]::OpenStandardInput())
$inputEnd=$reader.ReadLineAsync()
while(!$inputEnd.IsCompleted -and !$worker.HasExited){
 if(![AgyJob]::QueryInformationJobObject($h,3,$ptr,65536,[IntPtr]::Zero)){exit 4}
 $count=[Runtime.InteropServices.Marshal]::ReadInt32($ptr,4)
 for($i=0;$i -lt $count;$i++){
  $id=[Runtime.InteropServices.Marshal]::ReadInt64($ptr,8+8*$i)
  if($id -ne $WorkerId){
   $child=Get-Process -Id $id -ErrorAction SilentlyContinue
   if($child.ProcessName -match '^(agy|codex|codex-x86_64-pc-windows-msvc)$'){
    [Console]::WriteLine('recursion')
    exit 5
   }
  }
 }
 Start-Sleep -Milliseconds 120
}
