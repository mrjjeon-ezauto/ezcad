[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Windows.Forms,System.Drawing
$exe=(Get-ChildItem src-tauri/target/release/bundle/nsis/*-setup.exe)[0].FullName
$key='HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy'; $val='VerifiedAndReputablePolicyState'
function State($v){ New-Item $key -Force -EA SilentlyContinue | Out-Null; Set-ItemProperty $key $val $v -Type DWord; "state now $((Get-ItemProperty $key).$val)" }
function Shot($n){ $b=[Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0,0,0,0,$i.Size); $m=New-Object IO.MemoryStream; $i.Save($m,[Drawing.Imaging.ImageFormat]::Jpeg); "SHOT $n " + [Convert]::ToBase64String($m.ToArray()) }
Add-Type 'using System;using System.Runtime.InteropServices;public class W{[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);}'
$A=[Windows.Automation.AutomationElement]; $T=[Windows.Automation.TreeScope]
function Box($p,$sec=40){ for($i=0;$i -lt $sec*2;$i++){ Start-Sleep -m 500
  $c=New-Object Windows.Automation.PropertyCondition($A::ClassNameProperty,'#32770')
  foreach($w in $A::RootElement.FindAll($T::Descendants,$c)){ if($w.Current.ProcessId -ne $p.Id){continue}
    $b=$w.FindAll($T::Children,(New-Object Windows.Automation.PropertyCondition($A::AutomationIdProperty,'65535')))
    foreach($t in $b){ if($t.Current.Name -match '스마트'){ return $w } } }
  if($p.HasExited){ return $null } } }
function Text($w){ foreach($t in $w.FindAll($T::Children,[Windows.Automation.Condition]::TrueCondition)){ "  [$($t.Current.AutomationId)] $($t.Current.Name)" } }
function Press($w,$id){ $null=[W]::PostMessage([IntPtr]$w.Current.NativeWindowHandle,0x111,[IntPtr]$id,[IntPtr]0); "pressed $id"; Start-Sleep 2 }
$app="$env:LOCALAPPDATA\EZCAD\ezcad.exe"
function Done($p,$n){ $null=$p.WaitForExit(90000); "$n exited=$($p.HasExited) code=$($p.ExitCode) installed=$(Test-Path $app)" }
"== 1: on, user says no"; State 1
$p=Start-Process $exe '/P' -PassThru; $w=Box $p; if($w){Text $w; Shot one; Press $w 7}else{'NO BOX'}; Done $p one
"== 2: on, opens settings, still on (asked again), then off"; State 1
$p=Start-Process $exe '/P /UPDATE' -PassThru; $w=Box $p; if($w){Press $w 6}else{'NO BOX'}
$w=Box $p; Text $w; Shot two; Press $w 1
$w=Box $p; 'asked again:'; Text $w; Press $w 6; $w=Box $p; State 0; Press $w 1; Done $p two
foreach($v in 0,2){ "== 3: state $v, no box"; State $v; $p=Start-Process $exe '/P' -PassThru; $w=Box $p; if($w){'UNEXPECTED BOX'; Text $w; Press $w 7}; Done $p "state$v" }
"== 4: on, silent"; State 1; $p=Start-Process $exe '/S' -PassThru; Done $p silent
"== 5: app"
Get-Process ezcad -EA SilentlyContinue | Stop-Process -Force
foreach($v in 1,0){ State $v; Remove-Item -Recurse -Force "$env:LOCALAPPDATA\com.ezauto.ezcad" -EA SilentlyContinue; $a=Start-Process $app -PassThru; Start-Sleep 20; Shot "app$v"; Stop-Process $a -Force; Start-Sleep 3 }
