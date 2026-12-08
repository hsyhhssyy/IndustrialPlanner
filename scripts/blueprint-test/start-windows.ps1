[CmdletBinding(DefaultParameterSetName = "Simulation")]
param(
    [Parameter(Mandatory, ParameterSetName = "Simulation")]
    [ValidateRange(130, 2147483647)]
    [int] $SimulationMinutes,

    [Parameter(Mandatory, ParameterSetName = "Wall")]
    [ValidateScript({ $_ -gt 0 -and ![double]::IsInfinity($_) })]
    [double] $WallMinutes,

    [Parameter(Mandatory, ParameterSetName = "File")]
    [ValidateNotNullOrEmpty()]
    [string] $TestFile,

    [Parameter(ParameterSetName = "File")]
    [ValidateRange(1, 2147483647)]
    [int] $TestLine,

    [Parameter(ParameterSetName = "Simulation")]
    [Parameter(ParameterSetName = "Wall")]
    [ValidateSet("bio-wuling-1.7-ultimate-multi-base", "wuling-1.7-ultimate-multi-base", "bio-wuling-rebuilding-depot-soak")]
    [string] $Case = "bio-wuling-1.7-ultimate-multi-base"
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "../..")).Path
$node = (Get-Command node.exe -CommandType Application).Source
if (!(Test-Path -LiteralPath (Join-Path $root "node_modules/vitest/vitest.mjs"))) {
    throw "Vitest is missing. Run npm ci in $root first."
}

switch ($PSCmdlet.ParameterSetName) {
    "File" {
        $testPath = if ([IO.Path]::IsPathRooted($TestFile)) { $TestFile } else { Join-Path $root $TestFile }
        $testPath = (Resolve-Path -LiteralPath $testPath).ProviderPath
        if (!(Test-Path -LiteralPath $testPath -PathType Leaf)) { throw "Select a blueprint test file." }
        $selectionArgs = '--file "' + $testPath + '"'
        if ($PSBoundParameters.ContainsKey("TestLine")) { $selectionArgs += " --line $TestLine" }
    }
    "Simulation" { $selectionArgs = "--case $Case --simulation-minutes $SimulationMinutes" }
    "Wall" {
        $minutes = $WallMinutes.ToString([Globalization.CultureInfo]::InvariantCulture)
        $selectionArgs = "--case $Case --wall-minutes $minutes"
    }
}

$mutex = [Threading.Mutex]::new($false, "Global\IndustrialPlanner-BlueprintSoak-Start")
if (!$mutex.WaitOne(0)) {
    $mutex.Dispose()
    throw "A blueprint soak launch is already in progress."
}
try {
    $scheduler = New-Object -ComObject Schedule.Service
    $scheduler.Connect()
    $activeTask = $scheduler.GetFolder("\").GetTasks(1) | Where-Object {
        $_.Name -like "IndustrialPlanner-BlueprintSoak-*" -and $_.State -in 2, 4
    }
    $activeTest = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
        $_.CommandLine -match 'blueprint-test[/\\]run\.mjs|vitest[/\\]|vitest\.mjs|run-normal-tests\.mjs|vite\.js"? build|npm-cli\.js"? (test|run test|run build)'
    }
    if ($activeTask -or $activeTest) {
        throw "A Vitest test, build or blueprint soak is already active on this machine."
    }

    $runId = (Get-Date -Format "yyyyMMdd-HHmmss") + "-" + [guid]::NewGuid().ToString("N").Substring(0, 8)
    $taskName = "IndustrialPlanner-BlueprintSoak-$runId"
    $runPath = ".temp/blueprint-soak/runs/$runId"
    $action = New-ScheduledTaskAction -Execute $node -WorkingDirectory $root -Argument (
        "scripts/blueprint-test/run.mjs $selectionArgs --run-directory $runPath"
    )
    $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType S4U
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 4 -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings | Out-Null
    try {
        Start-ScheduledTask -TaskName $taskName
    } catch {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
        throw
    }

    [pscustomobject]@{
        TaskName = $taskName
        RunDirectory = Join-Path $root $runPath
    }
} finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
