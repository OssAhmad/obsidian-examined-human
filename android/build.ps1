param([switch] $TestOnly)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
[xml] $manifest = Get-Content -Raw -LiteralPath 'AndroidManifest.xml'
$version = $manifest.DocumentElement.GetAttribute('versionName','http://schemas.android.com/apk/res/android')
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'AndroidManifest.xml must declare a numeric version name.' }
function Invoke-EhTool([string] $program, [string[]] $arguments) {
    & $program @arguments
    if ($LASTEXITCODE -ne 0) {throw "$program failed (exit $LASTEXITCODE)"}
}
if (!$env:ANDROID_HOME -or !$env:JAVA_HOME) { throw 'Set ANDROID_HOME and JAVA_HOME first.' }
$tools = Join-Path $env:ANDROID_HOME 'build-tools\36.0.0'
$platform = Join-Path $env:ANDROID_HOME 'platforms\android-36\android.jar'
$java = Join-Path $env:JAVA_HOME 'bin\java.exe'
$javac = Join-Path $env:JAVA_HOME 'bin\javac.exe'
Invoke-EhTool $javac @('-encoding','UTF-8','-d','build/tests','java/DatabaseFiles.java','tests/DatabaseFilesTest.java')
Invoke-EhTool $java @('-ea','-cp','build/tests','org.examinedhuman.app.DatabaseFilesTest')
Invoke-EhTool 'node' @('../node_modules/typescript/bin/tsc','-p','.')
Invoke-EhTool 'node' @('web-build.mjs')
if ($TestOnly) { return }

# A fresh directory prevents stale .class files and assets from entering a release.
$work = Join-Path $PSScriptRoot ('build\apk-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path "$work\classes" -Force | Out-Null
$assets = Join-Path $work 'assets'
New-Item -ItemType Directory -Path $assets | Out-Null
foreach ($file in @('app.js','worker.js','index.html','app.css','notices.txt')) {
    Copy-Item -LiteralPath "build/assets/$file" -Destination $assets
}
$source = @(Get-ChildItem -LiteralPath 'java' -File -Filter '*.java' | ForEach-Object FullName)
Invoke-EhTool $javac (@('-encoding','UTF-8','-source','8','-target','8','-bootclasspath',"$platform;$tools\core-lambda-stubs.jar",'-d',"$work\classes") + $source)
$classes = @(Get-ChildItem -LiteralPath "$work\classes" -Recurse -Filter '*.class' | ForEach-Object FullName)
Invoke-EhTool $java (@('-cp',"$tools\lib\d8.jar",'com.android.tools.r8.D8','--release','--min-api','26','--lib',$platform,'--output',$work) + $classes)
Invoke-EhTool "$tools\aapt2.exe" @('compile','--dir','res','-o',"$work\res.zip")
Invoke-EhTool "$tools\aapt2.exe" @('link','-o',"$work\base.apk",'-I',$platform,'--manifest','AndroidManifest.xml','-A',$assets,"$work\res.zip")
Push-Location $work
try {
    Invoke-EhTool "$tools\aapt.exe" @('add','base.apk','classes.dex')
    Invoke-EhTool "$tools\zipalign.exe" @('-f','4','base.apk','aligned.apk')
} finally { Pop-Location }

# Stable, per-developer sideload identity. Never put secrets in source or command arguments.
$keys = Join-Path $env:LOCALAPPDATA 'ExaminedHuman\signing'
$key = Join-Path $keys 'preview.p12'
$secret = Join-Path $keys 'password.dpapi'
New-Item -ItemType Directory -Path $keys -Force | Out-Null
if ((Test-Path $key) -ne (Test-Path $secret)) { throw 'Restore the original signing key and password before building updates.' }
try {
    if (!(Test-Path $key)) {
        $random = [byte[]]::new(32)
        [Security.Cryptography.RandomNumberGenerator]::Fill($random)
        $env:EH_KEY_PASS = [Convert]::ToBase64String($random)
        ConvertTo-SecureString $env:EH_KEY_PASS -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $secret
        Invoke-EhTool "$env:JAVA_HOME\bin\keytool.exe" @('-genkeypair','-storetype','PKCS12','-keystore',$key,'-alias','preview','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=Examined Human Preview','-storepass:env','EH_KEY_PASS')
    } else {
        $protected = Get-Content -LiteralPath $secret | ConvertTo-SecureString
        $env:EH_KEY_PASS = [Net.NetworkCredential]::new('',$protected).Password
    }
    $output = Join-Path $PSScriptRoot "build\Examined-Human-$version.apk"
    Invoke-EhTool $java @('-jar',"$tools\lib\apksigner.jar",'sign','--ks',$key,'--ks-key-alias','preview','--ks-pass','env:EH_KEY_PASS','--v4-signing-enabled','false','--out',$output,"$work\aligned.apk")
    Invoke-EhTool $java @('-jar',"$tools\lib\apksigner.jar",'verify','--verbose','--print-certs',$output)
    Invoke-EhTool "$tools\aapt2.exe" @('dump','permissions',$output)
    Get-FileHash -LiteralPath $output -Algorithm SHA256 | Format-List
} finally {
    Remove-Item Env:EH_KEY_PASS -ErrorAction SilentlyContinue
}
} finally { Pop-Location }
