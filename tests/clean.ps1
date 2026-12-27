param([string]$Installer='out\BenshiSetup.exe')
$ErrorActionPreference='Stop'
Set-Location "$PSScriptRoot/.."
. ./packaging/retention.ps1
Assert-BenshiOutput
$dest=Join-Path (Get-Location) ('.cache\Fresh install '+[guid]::NewGuid().ToString('N').Substring(0,8))
if(Test-Path -LiteralPath $dest){throw 'Test stage exists'}
& .\out\Checks.exe $Installer $dest
if($LASTEXITCODE){throw 'Installer extraction test failed'}
$old=$env:Path
Push-Location $dest
try{
    $env:Path="$env:windir\System32;$env:windir"
    & .\node\node.exe --input-type=module -e "import {dictionary} from './context.mjs';import {getLlama} from 'node-llama-cpp';if(!(await dictionary()).tokens('日本').length)throw Error();await(await getLlama({gpu:false,build:'never'})).dispose()"
    if($LASTEXITCODE){throw 'Bundled CPU engine or Japanese dictionary failed'}
    & .\python\python.exe -I -B -c "import numpy,sherpa_onnx;assert numpy.__version__=='2.5.5'"
    if($LASTEXITCODE){throw 'Bundled speech runtime failed'}
    & .\python\python.exe -I -B "$PSScriptRoot\second_ear_test.py"
    if($LASTEXITCODE){throw 'Qwen retry tests failed'}
    & .\python\python.exe -I -B "$PSScriptRoot\separate_test.py"
    if($LASTEXITCODE){throw 'Voice separation tests failed'}
    & .\whisper\Release\whisper-cli.exe -h *> ../whisper-help.log
    if($LASTEXITCODE){throw 'Whisper failed'}
    & .\media\bin\ffmpeg.exe -nostdin -v error -f lavfi -i 'anullsrc=r=16000:cl=mono' -t 1 sample.wav
    if($LASTEXITCODE){throw 'FFmpeg failed'}
    & .\node\node.exe --input-type=module -e "import {duration} from './storage.mjs'; if(duration('sample.wav')!==1)throw Error()"
    if($LASTEXITCODE){throw 'FFprobe failed'}
    Write-Output 'Clean folder smoke checks passed with system-only PATH'
}finally{$env:Path=$old;Pop-Location}


Remove-BenshiTestStage -Path $dest
