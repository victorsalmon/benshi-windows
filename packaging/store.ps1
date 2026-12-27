param(
 [string]$Identity='VictorSalmon.BenshiPreview',
 [string]$Publisher='CN=Victor Salmon',
 [string]$DisplayName='Victor Salmon',
 [string]$Version='0.2.0.0'
)
$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot/.."
. ./packaging/retention.ps1
$lease=Enter-BenshiBuild
try {
$base=(Get-Location).Path
$tool=Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" |Sort-Object FullName|Select-Object -Last 1
if(!$tool){throw 'Install the Windows SDK with MakeAppx'}
$candidate=New-BenshiStage Store
$stage=(New-Item -ItemType Directory -Path "$candidate\package").FullName
New-Item -ItemType Directory "$stage\Assets"|Out-Null
Copy-Item -LiteralPath "$base\out\app" -Destination "$stage\Benshi" -Recurse
Add-Type -AssemblyName System.Drawing
foreach($size in 44,50,150){
    $bmp=[Drawing.Bitmap]::new($size,$size)
    $g=[Drawing.Graphics]::FromImage($bmp)
    $g.Clear([Drawing.Color]::FromArgb(22,19,14))
    $gold=[Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(231,184,87))
    $font=[Drawing.Font]::new('Georgia',[single]($size*0.63),[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
    $fmt=[Drawing.StringFormat]::new()
    $fmt.Alignment=$fmt.LineAlignment=[Drawing.StringAlignment]::Center
    $g.DrawString('B',$font,$gold,[Drawing.RectangleF]::new(0,0,$size,$size),$fmt)
    $bmp.Save("$stage\Assets\Logo$size.png",[Drawing.Imaging.ImageFormat]::Png)
    $font.Dispose();$gold.Dispose();$fmt.Dispose();$g.Dispose();$bmp.Dispose()
}
$Identity=[Security.SecurityElement]::Escape($Identity)
$Publisher=[Security.SecurityElement]::Escape($Publisher)
$DisplayName=[Security.SecurityElement]::Escape($DisplayName)
$Version=[version]$Version
@"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
 xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
 xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
 IgnorableNamespaces="uap rescap">
 <Identity Name="$Identity" Publisher="$Publisher" Version="$Version" ProcessorArchitecture="x64"/>
 <Properties><DisplayName>Benshi</DisplayName><PublisherDisplayName>$DisplayName</PublisherDisplayName><Logo>Assets\Logo50.png</Logo></Properties>
 <Dependencies><TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19045.0" MaxVersionTested="10.0.26100.0"/></Dependencies>
 <Resources><Resource Language="en-US"/></Resources>
 <Applications><Application Id="Benshi" Executable="Benshi\Benshi.exe" EntryPoint="Windows.FullTrustApplication">
  <uap:VisualElements DisplayName="Benshi" Description="Local Japanese cinema subtitle drafts" BackgroundColor="#16130e" Square150x150Logo="Assets\Logo150.png" Square44x44Logo="Assets\Logo44.png"/>
 </Application></Applications>
 <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>
"@|Set-Content "$stage\AppxManifest.xml" -Encoding utf8
& $tool.FullName pack /d $stage /p "$candidate\Benshi.msix" /l *> "$base\.cache\makeappx.log"
if($LASTEXITCODE){Get-Content .cache/makeappx.log -Tail 8;throw 'MSIX validation failed'}
Install-BenshiBuild -Stage $candidate -Kind Store
Get-FileHash out/Benshi.msix

Remove-BenshiTestStage -Path $candidate
} finally { $lease.Dispose() }
