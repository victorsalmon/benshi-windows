$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot/.."
. ./packaging/retention.ps1
Assert-BenshiOutput
$base=(Get-Location).Path
if(!(Test-Path 'out/app')){& ./packaging/runtime.ps1}
$csc="$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$out="$base\out\app"
& $csc /nologo /target:winexe /optimize+ /platform:x64 /reference:System.Net.Http.dll /resource:src\models.txt,weights /out:out\app\Benshi.exe (Get-ChildItem src/*.cs).FullName
if($LASTEXITCODE){throw 'App compilation failed'}
Get-ChildItem src -Filter '*.mjs'|Where-Object Name -notlike '*.test.mjs'|Copy-Item -Destination $out
Copy-Item src/patterns.json,src/second-ear.py,src/separate.py,LICENSE,NOTICE,MODEL-LICENSES.md,README.md,PRIVACY.md $out
& $csc /nologo /target:exe /platform:x64 /reference:System.Net.Http.dll,System.IO.Compression.dll,System.IO.Compression.FileSystem.dll /resource:src\models.txt,weights /main:Checks /out:out\Checks.exe tests\Checks.cs src\ModelStore.cs packaging\Setup.cs
if($LASTEXITCODE){throw 'Test compilation failed'}
& out\Checks.exe
if($LASTEXITCODE){throw 'Model checks failed'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$oldHash=if(Test-Path -LiteralPath out/payload.sha256){(Get-Content out/payload.sha256 -Raw).Trim()}
$zip="$base\out\runtime-$([guid]::NewGuid()).zip"
[IO.Compression.ZipFile]::CreateFromDirectory($out,$zip,[IO.Compression.CompressionLevel]::Fastest,$false)
$stage=New-BenshiStage Installer
(Get-FileHash -LiteralPath $zip).Hash | Set-Content -LiteralPath "$stage/payload.sha256" -Encoding ascii
& $csc /nologo /platform:x64 /target:winexe /optimize+ /reference:System.IO.Compression.dll,System.IO.Compression.FileSystem.dll "/resource:$zip,payload" "/resource:$stage\payload.sha256,digest" "/out:$stage\BenshiSetup.exe" packaging\Setup.cs
if($LASTEXITCODE){throw 'Installer compilation failed'}
& ./tests/clean.ps1 -Installer "$stage\BenshiSetup.exe"
Install-BenshiBuild -Stage $stage
Remove-BenshiTestStage -Path $stage

Remove-BenshiPreviousPayload -OldHash $oldHash -NewZip $zip
