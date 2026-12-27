function Remove-BenshiTestStage {
    param([Parameter(Mandatory)][string]$Path)
    $cache=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\.cache'))
    $full=[IO.Path]::GetFullPath($Path)
    if((Split-Path -Parent $full) -ne $cache -or
       (Split-Path -Leaf $full) -cnotmatch '^(Fresh install |Store-|Installer-)[a-f0-9]{8}$' -or
       (Resolve-Path -LiteralPath $Path).Path -ne $full){throw 'Unexpected test stage'}
    $dir=Get-Item -LiteralPath $full -Force
    while($dir){
        if($dir.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected stage'}
        $dir=$dir.Parent
    }
    if(Get-ChildItem -LiteralPath $full -Recurse -Force | Where-Object {
        $_.Attributes -band [IO.FileAttributes]::ReparsePoint
    } | Select-Object -First 1){throw 'Unexpected stage link'}
    Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction Stop
}

function Remove-BenshiPreviousPayload {
    param([string]$OldHash,[string]$NewZip)
    $out=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\out'))
    Assert-BenshiOutput
    if((Get-Item -Force -LiteralPath $NewZip).LinkType){throw 'Linked payload'}
    if(!$OldHash -or $OldHash -notmatch '^[0-9a-f]{64}$'){return}
    if((Get-Item -LiteralPath $out -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected output'}
    if((Split-Path -Parent $NewZip) -ne $out -or
       (Get-FileHash -LiteralPath $NewZip).Hash -ne (Get-Content -LiteralPath "$out\payload.sha256" -Raw).Trim()){throw 'New payload verification failed'}
    $old=@(Get-ChildItem -LiteralPath $out -File -Filter 'runtime-*.zip' | Where-Object {
        $_.FullName -ne $NewZip -and $_.Name -cmatch '^runtime-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.zip$' -and
        !($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -and (Get-FileHash -LiteralPath $_.FullName).Hash -eq $OldHash
    })
    if($old.Count -eq 1){Remove-Item -LiteralPath $old[0].FullName -ErrorAction Stop}
}
function Assert-BenshiOutput {
    $base=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    $ancestor=Get-Item -LiteralPath $base -Force
    while($ancestor){
        if($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Redirected project'}
        $ancestor=$ancestor.Parent
    }
    foreach($relative in '.cache','out','out\app','out\BenshiSetup.exe','out\Checks.exe','out\Benshi.msix','out\payload.sha256'){
        $item=Get-Item -LiteralPath "$base\$relative" -Force -ErrorAction SilentlyContinue
        if($item -and ($item.LinkType -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint))){throw 'Redirected build path'}
    }
    if(!(Test-Path -LiteralPath "$base\.cache")){New-Item -ItemType Directory -Path "$base\.cache" -ErrorAction Stop | Out-Null}
}

function New-BenshiStage {
    param([ValidateSet('Store','Installer')][string]$Kind)
    Assert-BenshiOutput
    $path=Join-Path $PSScriptRoot "..\.cache\$Kind-$([guid]::NewGuid().ToString('N').Substring(0,8))"
    (New-Item -ItemType Directory -Path $path -ErrorAction Stop).FullName
}

function Install-BenshiBuild {
    param([string]$Stage)
    Assert-BenshiOutput
    $out=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\out'))
    $promoted=@()
    try {
        foreach($name in 'BenshiSetup.exe','payload.sha256'){
            $src=Join-Path $Stage $name
            $target=Join-Path $out $name
            if(Test-Path -LiteralPath $target){
                [IO.File]::Replace($src,$target,"$src.old")
            }else{
                [IO.File]::Move($src,$target)
            }
            $promoted+=$name
        }
    }catch{
        foreach($name in $promoted){
            $src=Join-Path $Stage $name
            $target=Join-Path $out $name
            if(Test-Path -LiteralPath "$src.old"){
                [IO.File]::Replace("$src.old",$target,$src)
            }else{
                [IO.File]::Move($target,$src)
            }
        }
        throw
    }
}
