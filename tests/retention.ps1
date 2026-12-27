$ErrorActionPreference='Stop'
$base=Join-Path ([IO.Path]::GetTempPath()) ("benshi-rotation-"+[guid]::NewGuid().ToString('N'))
$null=New-Item -Path $base -ItemType Directory
try {
    $null=New-Item -Path "$base\packaging","$base\out" -ItemType Directory
    Copy-Item -LiteralPath "$PSScriptRoot\..\packaging\retention.ps1" -Destination "$base\packaging"
    . "$base\packaging\retention.ps1"
    function Assert-Refused([scriptblock]$Action) {
        try {& $Action} catch {return}
        throw 'Expected a refusal'
    }
    $stage=New-BenshiStage Store
    Set-Content -LiteralPath "$stage\example" -Value 'stage'
    Assert-Refused {Remove-BenshiTestStage "$base\.cache"}
    $link=New-Item -ItemType Junction -Path "$stage\linked" -Target "$base\out"
    try { Assert-Refused {Remove-BenshiTestStage $stage} }
    finally {
        if((Get-Item -LiteralPath $link.FullName).LinkType -eq 'Junction'){
            [IO.Directory]::Delete($link.FullName,$false)
        }
    }
    Remove-BenshiTestStage $stage
    if(Test-Path -LiteralPath $stage){throw 'Test stage retained'}
    $first="$base\out\runtime-$([guid]::NewGuid()).zip"
    $second="$base\out\runtime-$([guid]::NewGuid()).zip"
    $current="$base\out\runtime-$([guid]::NewGuid()).zip"
    Set-Content -LiteralPath $first -Value 'old'
    Set-Content -LiteralPath $second -Value 'old'
    Set-Content -LiteralPath $current -Value 'new'
    $digest=(Get-FileHash -LiteralPath $first).Hash
    Set-Content -LiteralPath "$base\out\payload.sha256" -Value $digest
    Assert-Refused {Remove-BenshiPreviousPayload $digest $current}
    Set-Content -LiteralPath "$base\out\payload.sha256" -Value (Get-FileHash -LiteralPath $current).Hash
    Remove-BenshiPreviousPayload $digest $current
    if(!(Test-Path $first) -or !(Test-Path $second)){throw 'Ambiguous previous payload removed'}
    Set-Content -LiteralPath $second -Value 'unrelated'
    Remove-BenshiPreviousPayload $digest $current
    if((Test-Path $first) -or !(Test-Path $second) -or !(Test-Path $current)){throw 'Incorrect payload rotation'}
    $stage=New-BenshiStage Installer
    Set-Content -LiteralPath "$base\out\BenshiSetup.exe" -Value 'old'
    Set-Content -LiteralPath "$stage\BenshiSetup.exe" -Value 'new'
    Assert-Refused {Install-BenshiBuild $stage}
    if((Get-Content -LiteralPath "$base\out\BenshiSetup.exe") -ne 'old'){throw 'Failed promotion lost the old installer'}
    'Retention checks passed'
} finally {
    if((Resolve-Path -LiteralPath $base).Path -ne $base -or
       (Split-Path $base -Leaf) -notmatch '^benshi-rotation-[0-9a-f]{32}$' -or
       (Get-Item -LiteralPath $base).LinkType -or
       (Get-ChildItem -LiteralPath $base -Force -Recurse | Where-Object LinkType)){
        throw 'Refusing unexpected test path'
    }
    Remove-Item -LiteralPath $base -Recurse -Force
}
