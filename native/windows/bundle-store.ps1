$ErrorActionPreference = 'Stop'

$storeDirectory = Join-Path $PSScriptRoot 'dist/store'
$packages = @(Get-ChildItem -LiteralPath $storeDirectory -Filter '*.appx' -File)
if ($packages.Count -ne 1) { throw 'Expected exactly one Store application package.' }
$package = $packages[0]
$expected = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'store-identity.json') -Raw | ConvertFrom-Json
$inputArchive = [IO.Compression.ZipFile]::OpenRead($package.FullName)
try {
    $reader = [IO.StreamReader]::new($inputArchive.GetEntry('AppxManifest.xml').Open())
    try { [xml]$inputManifest = $reader.ReadToEnd() }
    finally { $reader.Dispose() }
} finally {
    $inputArchive.Dispose()
}
$packageVersion = $inputManifest.Package.Identity.Version
if ($inputManifest.Package.Identity.Name -cne $expected.identityName -or
    $inputManifest.Package.Identity.Publisher -cne $expected.publisher -or
    $inputManifest.Package.Identity.ProcessorArchitecture -cne 'x64') {
    throw 'The application package does not match the HR TCW Store identity and architecture.'
}

$sdkBin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
$makeAppx = Get-ChildItem -LiteralPath $sdkBin -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'x64/MakeAppx.exe' } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (!$makeAppx) { throw 'The Windows SDK MakeAppx.exe tool is required.' }

$bundlePath = Join-Path $storeDirectory "HR-TCW-$packageVersion-x64.appxbundle"
$staging = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
try {
    Copy-Item -LiteralPath $package.FullName -Destination $staging.FullName
    & $makeAppx bundle /o /bv $packageVersion /d $staging.FullName /p $bundlePath
    if ($LASTEXITCODE -ne 0) { throw "MakeAppx bundle failed with exit code $LASTEXITCODE." }
} finally {
    Remove-Item -LiteralPath $staging.FullName -Recurse -Force
}

$archive = [IO.Compression.ZipFile]::OpenRead($bundlePath)
try {
    $manifestEntry = $archive.GetEntry('AppxMetadata/AppxBundleManifest.xml')
    if (!$manifestEntry) { throw 'Bundle manifest missing.' }
    $reader = [IO.StreamReader]::new($manifestEntry.Open())
    try { [xml]$manifest = $reader.ReadToEnd() }
    finally { $reader.Dispose() }
    $bundleIdentity = $manifest.Bundle.Identity
    $entries = @($manifest.Bundle.Packages.Package)
    if ($bundleIdentity.Name -cne $expected.identityName -or
        $bundleIdentity.Publisher -cne $expected.publisher -or
        [version]$bundleIdentity.Version -ne [version]$packageVersion -or
        $entries.Count -ne 1 -or
        $entries[0].Architecture -cne 'x64' -or
        [version]$entries[0].Version -ne [version]$packageVersion) {
        throw 'Bundle manifest does not match the verified application package.'
    }
    $member = $archive.GetEntry($entries[0].FileName)
    if (!$member) { throw 'Application package missing inside the bundle.' }
    $stream = $member.Open()
    try { $embeddedHash = (Get-FileHash -InputStream $stream).Hash }
    finally { $stream.Dispose() }
    if ($embeddedHash -ne (Get-FileHash -LiteralPath $package.FullName).Hash) {
        throw 'The package in the bundle differs from the verified application package.'
    }
} finally {
    $archive.Dispose()
}
Write-Host "Verified bundle: $bundlePath"
