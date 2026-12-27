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
        ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $_.Name -match '\.(pin|keep)$'
    } | Select-Object -First 1){throw 'Unexpected stage link or pin'}
    Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction Stop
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

function Assert-BenshiDirectory([string]$Path) {
    $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if(!$item.PSIsContainer -or $item.LinkType -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){
        throw 'Unexpected retention directory'
    }
    foreach($pin in '.pin','.keep'){
        if([IO.Path]::Exists("$Path\$pin") -or [IO.Path]::Exists("$Path$pin")){throw 'Pinned output'}
    }
}

function Enter-BenshiBuild {
    Assert-BenshiOutput
    $root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    if(Test-Path -LiteralPath "$root\out"){Assert-BenshiDirectory "$root\out"}
    [IO.FileStream]::new("$root\.cache\package.lock",[IO.FileMode]::CreateNew,
        [IO.FileAccess]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::DeleteOnClose)
}

function Get-BenshiDigest([string]$Path) {
    $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if($item.PSIsContainer -or !$item.Length -or $item.LinkType -or
        ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        [IO.Path]::Exists("$Path.pin") -or [IO.Path]::Exists("$Path.keep")){
        throw "Pinned, linked or invalid package file: $Path"
    }
    if(Get-Item -LiteralPath $Path -Stream * -Force -ErrorAction Stop | Where-Object Stream -ne ':$DATA'){
        throw 'Unrecognized package stream'
    }
    (Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash
}

function Get-BenshiReceipt([string]$Dir,[string[]]$Files) {
    Assert-BenshiDirectory $Dir
    $hashes=foreach($name in $Files){Get-BenshiDigest "$Dir\$name"}
    if('payload.sha256' -in $Files -and
       (Get-Content -Raw -LiteralPath "$Dir\payload.sha256").Trim() -ne $hashes[-1]){
        throw 'Incorrect payload checksum'
    }
    "benshi-v1|$($Files -join '|')|$($hashes -join '|')"
}

function Assert-BenshiReceipt([string]$Dir,[string[]]$Files,[string]$Marker,[switch]$Exclusive) {
    $null=Get-BenshiDigest "$Dir\$Marker"
    if((Get-Content -LiteralPath "$Dir\$Marker" -Raw) -cne (Get-BenshiReceipt $Dir $Files)){
        throw 'Unrecognized or modified retained package'
    }
    if($Exclusive -and @(Get-ChildItem -LiteralPath $Dir -Force).Count -ne ($Files.Count+1)){
        throw 'Unexpected retained files'
    }
}

function Install-BenshiBuild {
    param([Parameter(Mandatory)][string]$Stage,
          [Parameter(Mandatory)][ValidateSet('Installer','Store')][string]$Kind)
    Assert-BenshiOutput
    $root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
    $out="$root\out"
    if((Split-Path -Parent $Stage) -ne "$root\.cache" -or
       (Split-Path -Leaf $Stage) -cnotmatch "^$Kind-[0-9a-f]{8}$" -or
       (Resolve-Path -LiteralPath $Stage).Path -ne $Stage){throw 'Unexpected build stage'}
    Assert-BenshiDirectory $out
    $files=@('Benshi.msix')
    if($Kind -eq 'Installer'){$files=@('BenshiSetup.exe','payload.sha256','runtime-current.zip')}
    $marker=".benshi-$Kind.sha256"
    $previous="$out\.previous-$Kind"
    $legacy="$out\.legacy-$Kind"
    foreach($file in ($files+@($marker,".previous-$Kind"))){
        if([IO.Path]::Exists("$out\$file.pin") -or [IO.Path]::Exists("$out\$file.keep")){
            throw 'Pinned destination'
        }
    }
    $next=Get-BenshiReceipt $Stage $files
    if([IO.Path]::Exists("$Stage\$marker")){throw 'Unexpected candidate marker'}
    [IO.File]::WriteAllText("$Stage\$marker",$next)

    $oldFiles=@()
    $owned=[IO.Path]::Exists("$out\$marker")
    if([IO.Path]::Exists($previous)){
        if(!$owned){throw 'Missing current package receipt'}
        Assert-BenshiReceipt $previous $files $marker -Exclusive
    }
    if($owned){
        Assert-BenshiReceipt $out $files $marker
        if((Get-Content -LiteralPath "$out\$marker" -Raw) -ceq $next){return}
        $oldFiles=$files+@($marker)
    }elseif(@($files|Where-Object {[IO.Path]::Exists("$out\$_")}).Count){
        # Legacy packages have no receipt. Preserve a verified copy outside rotation.
        if([IO.Path]::Exists($legacy)){throw 'Legacy backup already exists'}
        $oldFiles=$files
        $backup=$files
        if($Kind -eq 'Installer'){
            if([IO.Path]::Exists("$out\runtime-current.zip")){throw 'Unowned payload'}
            $oldFiles=@('BenshiSetup.exe','payload.sha256')
            $null=Get-BenshiDigest "$out\payload.sha256"
            $digest=(Get-Content -Raw -LiteralPath "$out\payload.sha256").Trim()
            $matchesZip=@(Get-ChildItem -LiteralPath $out -File -Filter 'runtime-*.zip' | Where-Object {
                $_.Name -cmatch '^runtime-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.zip$' -and
                (Get-BenshiDigest $_.FullName) -eq $digest
            })
            if($matchesZip.Count -ne 1){throw 'Missing or ambiguous legacy payload'}
            $backup=$oldFiles+@($matchesZip[0].Name)
        }
        $before=Get-BenshiReceipt $out $backup
        $null=New-Item -ItemType Directory -Path $legacy -ErrorAction Stop
        foreach($name in $backup){[IO.File]::Copy("$out\$name","$legacy\$name")}
        if($before -cne (Get-BenshiReceipt $legacy $backup)){throw 'Legacy backup mismatch'}
    }

    $saved="$Stage\saved"
    $retired="$Stage\retired"
    $null=New-Item -ItemType Directory -Path $saved -ErrorAction Stop
    $moved=@()
    $installed=@()
    $oldSlot=$false
    $newSlot=$false
    try {
        foreach($name in $oldFiles){
            [IO.File]::Move("$out\$name","$saved\$name")
            $moved+=$name
        }
        foreach($name in ($files+@($marker))){
            [IO.File]::Move("$Stage\$name","$out\$name")
            $installed+=$name
        }
        Assert-BenshiReceipt $out $files $marker
        if($owned){
            Assert-BenshiReceipt $saved $files $marker -Exclusive
            if([IO.Path]::Exists($previous)){
                [IO.Directory]::Move($previous,$retired)
                $oldSlot=$true
                Assert-BenshiReceipt $retired $files $marker -Exclusive
            }
            [IO.Directory]::Move($saved,$previous)
            $newSlot=$true
            Assert-BenshiReceipt $previous $files $marker -Exclusive
        }elseif($oldFiles.Count){
            foreach($name in $oldFiles){
                if((Get-BenshiDigest "$saved\$name") -ne (Get-BenshiDigest "$legacy\$name")){
                    throw 'Legacy package changed during promotion'
                }
            }
        }
    }catch{
        if($newSlot){[IO.Directory]::Move($previous,$saved)}
        if($oldSlot){[IO.Directory]::Move($retired,$previous)}
        foreach($name in $installed){[IO.File]::Move("$out\$name","$Stage\$name")}
        foreach($name in $moved){[IO.File]::Move("$saved\$name","$out\$name")}
        throw
    }
}
