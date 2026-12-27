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
    function New-TestCandidate($Kind,$Version) {
        $stage=New-BenshiStage $Kind
        if($Kind -eq 'Store'){
            Set-Content -LiteralPath "$stage\Benshi.msix" -Value $Version
        }else{
            Set-Content -LiteralPath "$stage\BenshiSetup.exe" -Value $Version
            Set-Content -LiteralPath "$stage\runtime-current.zip" -Value "runtime-$Version"
            Set-Content -LiteralPath "$stage\payload.sha256" -Value (Get-FileHash "$stage\runtime-current.zip").Hash
        }
        return $stage
    }
    function Promote-Test($Kind,$Version) {
        $candidate=New-TestCandidate $Kind $Version
        Install-BenshiBuild $candidate $Kind
        Remove-BenshiTestStage $candidate
    }
    function Assert-Value($File,$Expected) {
        if((Get-Content -LiteralPath "$base\out\$File" -Raw).Trim() -cne $Expected){
            throw "Unexpected content in $File"
        }
    }

    $lease=Enter-BenshiBuild
    try { Assert-Refused {Enter-BenshiBuild} } finally {$lease.Dispose()}
    $first="$base\out\runtime-$([guid]::NewGuid()).zip"
    $second="$base\out\runtime-$([guid]::NewGuid()).zip"
    Set-Content -LiteralPath $first -Value 'old'
    Set-Content -LiteralPath $second -Value 'old'
    Set-Content -LiteralPath "$base\out\payload.sha256" -Value (Get-FileHash $first).Hash
    Set-Content -LiteralPath "$base\out\BenshiSetup.exe" -Value 'initial'
    Assert-Refused {Promote-Test Installer 'one'}
    Assert-Value 'BenshiSetup.exe' 'initial'
    Set-Content -LiteralPath $second -Value 'unrelated'
    Promote-Test Installer 'one'
    Promote-Test Installer 'two'
    Promote-Test Installer 'two'
    Assert-Value '.previous-Installer\BenshiSetup.exe' 'one'
    Promote-Test Installer 'three'
    Assert-Value '.legacy-Installer\BenshiSetup.exe' 'initial'
    Assert-Value ".legacy-Installer\$(Split-Path -Leaf $first)" 'old'
    Assert-Value (Split-Path -Leaf $first) 'old'
    Assert-Value (Split-Path -Leaf $second) 'unrelated'
    Assert-Value '.previous-Installer\BenshiSetup.exe' 'two'
    Assert-Value '.previous-Installer\runtime-current.zip' 'runtime-two'
    Assert-Value '.previous-Installer\payload.sha256' (Get-FileHash "$base\out\.previous-Installer\runtime-current.zip").Hash
    Assert-Value 'runtime-current.zip' 'runtime-three'
    $bad=New-TestCandidate Installer 'four'
    Set-Content -LiteralPath "$bad\payload.sha256" -Value 'bad'
    Assert-Refused {Install-BenshiBuild $bad Installer}
    Assert-Value 'BenshiSetup.exe' 'three'
    $busy=[IO.File]::Open("$base\out\payload.sha256",'Open','Read','Read')
    try {Assert-Refused {Promote-Test Installer 'four'}} finally {$busy.Dispose()}
    Assert-Value 'BenshiSetup.exe' 'three'
    Assert-Value '.previous-Installer\BenshiSetup.exe' 'two'

    Set-Content -LiteralPath "$base\out\Benshi.msix" -Value 'original'
    Promote-Test Store 'a'
    Promote-Test Store 'b'
    Promote-Test Store 'c'
    Assert-Value '.legacy-Store\Benshi.msix' 'original'
    Assert-Value '.previous-Store\Benshi.msix' 'b'
    Assert-Value 'Benshi.msix' 'c'
    foreach($pin in '.pin','Benshi.msix.keep','.previous-Store\.pin','.previous-Store\other'){
        Set-Content -LiteralPath "$base\out\$pin" -Value 'hold'
        Assert-Refused {Promote-Test Store 'd'}
        Assert-Value '.previous-Store\Benshi.msix' 'b'
        Assert-Value 'Benshi.msix' 'c'
        Remove-Item -LiteralPath "$base\out\$pin"
    }
    Set-Content -LiteralPath "$base\out\.previous-Store\Benshi.msix" -Value 'edited'
    Assert-Refused {Promote-Test Store 'd'}
    Assert-Value '.previous-Store\Benshi.msix' 'edited'
    Set-Content -LiteralPath "$base\out\BenshiSetup.exe" -Value 'edited'
    Assert-Refused {Promote-Test Installer 'four'}
    Assert-Value 'BenshiSetup.exe' 'edited'
    Assert-Value '.previous-Installer\BenshiSetup.exe' 'two'

    $empty="$base\first"
    $null=New-Item -Path "$empty\packaging","$empty\out" -ItemType Directory
    Copy-Item -LiteralPath "$base\packaging\retention.ps1" -Destination "$empty\packaging"
    . "$empty\packaging\retention.ps1"
    Promote-Test Installer 'new'
    Promote-Test Store 'new'
    if(!(Test-Path "$empty\out\BenshiSetup.exe") -or !(Test-Path "$empty\out\Benshi.msix") -or
       (Get-ChildItem -LiteralPath "$empty\out" -Force -Directory)){throw 'Incorrect first installation'}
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
