# Builds the signed Android sideload APK with Gradle (the Kotlin widgets and nudges need it).
# -TestOnly runs the JVM and TypeScript checks plus the web bundle, then stops.
# Screenshot blocking is a person's choice in Settings > Privacy and notifications, not a build option.
param([switch] $TestOnly)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
[xml] $manifest = Get-Content -Raw -LiteralPath 'AndroidManifest.xml'
$version = $manifest.DocumentElement.GetAttribute('versionName','http://schemas.android.com/apk/res/android')
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'AndroidManifest.xml must declare a numeric version name.' }
function Invoke-EhTool([string] $program, [string[]] $arguments) {
    # Gradle and javac report progress on stderr; only the exit code decides failure. Without this,
    # Windows PowerShell 5.1 turns redirected stderr lines into terminating errors.
    $ErrorActionPreference = 'Continue'
    & $program @arguments 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) {throw "$program failed (exit $LASTEXITCODE)"}
}
if (!$env:ANDROID_HOME -or !$env:JAVA_HOME) {
    throw 'Set ANDROID_HOME and JAVA_HOME first. JAVA_HOME must be JDK 17 or newer, for example Android Studio''s jbr folder.'
}
$tools = Join-Path $env:ANDROID_HOME 'build-tools\36.0.0'
$java = Join-Path $env:JAVA_HOME 'bin\java.exe'
$javac = Join-Path $env:JAVA_HOME 'bin\javac.exe'
Invoke-EhTool $javac @('-encoding','UTF-8','-d','build/tests','java/DatabaseFiles.java','tests/DatabaseFilesTest.java')
Invoke-EhTool $java @('-ea','-cp','build/tests','org.examinedhuman.app.DatabaseFilesTest')
Invoke-EhTool 'node' @('../node_modules/typescript/bin/tsc','-p','.')
Invoke-EhTool 'node' @('--test','model.test.mjs','web/calendar-window.test.mjs','web/practice.test.mjs','web/coach-art.test.mjs')
if ($TestOnly) { Invoke-EhTool 'node' @('web-build.mjs'); return }

# Stable, per-developer sideload identity. Never put secrets in source or command arguments.
$keys = Join-Path $env:LOCALAPPDATA 'ExaminedHuman\signing'
$key = Join-Path $keys 'preview.p12'
$secret = Join-Path $keys 'password.dpapi'
New-Item -ItemType Directory -Path $keys -Force | Out-Null
if ((Test-Path $key) -ne (Test-Path $secret)) { throw 'Restore the original signing key and password before building updates.' }
try {
    if (!(Test-Path $key)) {
        $random = [byte[]]::new(32)
        # Create().GetBytes works in both Windows PowerShell 5.1 and PowerShell 7.
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($random) } finally { $rng.Dispose() }
        $env:EH_KEY_PASS = [Convert]::ToBase64String($random)
        ConvertTo-SecureString $env:EH_KEY_PASS -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $secret
        Invoke-EhTool "$env:JAVA_HOME\bin\keytool.exe" @('-genkeypair','-storetype','PKCS12','-keystore',$key,'-alias','preview','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=Examined Human Preview','-storepass:env','EH_KEY_PASS')
    } else {
        $protected = Get-Content -LiteralPath $secret | ConvertTo-SecureString
        $env:EH_KEY_PASS = [Net.NetworkCredential]::new('',$protected).Password
    }
    # build.gradle.kts reads the key from the environment. --no-daemon keeps the password out of a
    # long-lived Gradle process; web-build.mjs runs first and starts from empty asset folders.
    $env:EH_KEYSTORE = $key
    Invoke-EhTool (Join-Path $PSScriptRoot 'gradlew.bat') @('assembleRelease','--no-daemon','--console=plain')
    $built = Join-Path $PSScriptRoot 'build\outputs\apk\release\examined-human-android-release.apk'
    if (!(Test-Path $built)) { throw 'Gradle did not produce a signed release APK.' }
    $output = Join-Path $PSScriptRoot "build\Examined-Human-$version.apk"
    Copy-Item -LiteralPath $built -Destination $output -Force
    Invoke-EhTool $java @('-jar',"$tools\lib\apksigner.jar",'verify','--verbose','--print-certs',$output)
    Invoke-EhTool "$tools\aapt2.exe" @('dump','permissions',$output)
    Get-FileHash -LiteralPath $output -Algorithm SHA256 | Format-List
} finally {
    Remove-Item Env:EH_KEY_PASS, Env:EH_KEYSTORE -ErrorAction SilentlyContinue
}
} finally { Pop-Location }
