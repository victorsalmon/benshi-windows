$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot/.."
$base=(Get-Location).Path
$cache="$base/.cache"
$out="$base/out/app"
if(Test-Path $out){throw 'Use a fresh staging directory for the runtime.'}
New-Item -ItemType Directory -Force $cache,$out,"$out/python","$out/whisper","$out/media","$out/node" | Out-Null
function Get-Archive($name,$url,$hash){
    $file="$cache/$name.zip"
    if(!(Test-Path -LiteralPath $file)){
        curl.exe -q -fLsS --proto '=https' --retry 3 $url -o "$file.part"
        if($LASTEXITCODE){throw "Download failed for $name"}
        Move-Item -LiteralPath "$file.part" -Destination $file
    }
    if((Get-FileHash $file).Hash -ne $hash){throw "Hash mismatch for $name"}
}
Get-Archive node https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f
Get-Archive python https://api.nuget.org/v3-flatcontainer/python/3.12.10/python.3.12.10.nupkg 0eb85c2dfccccf1b17352de4c397f69194035b7d37149eacc16f1147d93de3b8
Get-Archive whisper https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.3/whisper-bin-x64.zip d824b1e37599f882b396e73f1ee0bfd5d0529f700314c48311dcbd00b803321d
Get-Archive ffmpeg https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-18-12-47/ffmpeg-n8.1.4-43-gfc652537fd-win64-lgpl-8.1.zip fa36f40b5a98ebe2ad825949600eede70ea70045f95dc0f5c389171b14400030
tar.exe -xf "$cache/node.zip" -C "$out/node" --strip-components 1 node-v24.22.3-win-x64/node.exe node-v24.22.3-win-x64/LICENSE
if($LASTEXITCODE){throw 'Node extraction failed'}
tar.exe -xf "$cache/python.zip" -C "$out/python" --strip-components 1 tools
if($LASTEXITCODE){throw 'Python extraction failed'}
tar.exe -xf "$cache/whisper.zip" -C "$out/whisper" 'Release/*.dll' Release/whisper-cli.exe
if($LASTEXITCODE){throw 'Whisper extraction failed'}
tar.exe -xf "$cache/ffmpeg.zip" -C "$out/media" --strip-components 1 '*/bin/ffmpeg.exe' '*/bin/ffprobe.exe' '*/LICENSE.txt'
if($LASTEXITCODE){throw 'FFmpeg extraction failed'}
Copy-Item "$out/python/vcruntime*.dll" "$out/whisper/Release/"
Copy-Item package.json,package-lock.json $out
npm.cmd ci --prefix $out --ignore-scripts --omit=optional --no-audit --no-fund
if($LASTEXITCODE){throw 'Node packages failed'}
& "$out/python/python.exe" -I -m pip install --require-hashes --only-binary=:all: --no-compile --no-cache-dir --disable-pip-version-check -r packaging/requirements.txt
if($LASTEXITCODE){throw 'Python wheels failed'}
