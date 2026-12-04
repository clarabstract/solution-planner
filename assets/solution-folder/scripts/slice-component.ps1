# Writes one component's slice of this solution into the component's package.
#
# Usage: powershell -ExecutionPolicy Bypass -File scripts\slice-component.ps1 <component key> <package folder>
#
# Runs on Windows and needs nothing installed. The slice goes in
# <package folder>\spec\plan\<solution>\, replacing any slice already there:
#
#   spec\solution-spec.yaml  this solution's spec, cut down to the component's
#                            entry and its connections, keeping the problem,
#                            budget, stakes, constraints and no-gos
#   spec\requirements.yaml   the statements of the component's requirements,
#                            from list-requirement-statements.ps1 -Yaml
#   spec\model-providers\    any model provider specs, copied
#   README.md                what the slice is
#
# It then points the solution's line in <package folder>\spec-locations.yaml
# at the slice, adding the file or the line if needed. Only approved files are
# read, never drafts, and no test case is read or written.
#
# The cut reads the spec by indentation, so components and connections must
# be written in block style, as the planner writes them.

param(
    [Parameter(Position = 0)] [string] $Component = '',
    [Parameter(Position = 1)] [string] $Package = ''
)

$ErrorActionPreference = 'Stop'

function Fail([string] $Message, [int] $Code = 1) {
    [Console]::Error.WriteLine($Message)
    exit $Code
}

if (-not $Component -or -not $Package) {
    Fail 'Usage: powershell -ExecutionPolicy Bypass -File scripts\slice-component.ps1 <component key> <package folder>' 2
}

$kebab = '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'
if ($Component -cnotmatch $kebab) {
    Fail 'The component key must be kebab-case, such as billing-service' 2
}
if (-not (Test-Path -LiteralPath $Package -PathType Container)) {
    Fail "No package folder at $Package"
}

$utf8 = New-Object System.Text.UTF8Encoding($false)
$scripts = $PSScriptRoot
$solutionDir = [System.IO.Path]::GetFullPath((Split-Path -Parent $scripts))
$packageDir = [System.IO.Path]::GetFullPath((Resolve-Path -LiteralPath $Package).ProviderPath)
$spec = Join-Path (Join-Path $solutionDir 'spec') 'solution-spec.yaml'

$sep = [System.IO.Path]::DirectorySeparatorChar
if (($packageDir.TrimEnd($sep) + $sep).StartsWith($solutionDir.TrimEnd($sep) + $sep, [StringComparison]::OrdinalIgnoreCase)) {
    Fail "The package folder is inside the solution folder; a slice goes in the component's own package"
}
if (-not (Test-Path -LiteralPath $spec -PathType Leaf)) {
    Fail "No solution spec at $spec"
}

function Get-Indent([string] $Line) {
    return $Line.Length - $Line.TrimStart(' ').Length
}

# A scalar written plainly or quoted, without a trailing comment.
function Get-Plain([string] $Value) {
    return ($Value -replace '[ \t]+#.*$', '').Trim().Trim('"', "'")
}

# The lines of a text file, without a byte order mark or carriage returns.
function Read-Lines([string] $Path) {
    $text = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    $text = $text.TrimStart([char]0xFEFF) -replace "`r", ''
    if ($text.EndsWith("`n")) { $text = $text.Substring(0, $text.Length - 1) }
    if ($text -eq '') { return ,@() }
    return ,($text -split "`n")
}

$lines = Read-Lines $spec

$name = ''
foreach ($line in $lines) {
    if ($line -cmatch '^solution:(.*)$') { $name = Get-Plain $Matches[1]; break }
}
if ($name -cnotmatch $kebab) {
    Fail 'spec/solution-spec.yaml needs a kebab-case solution: field'
}

# The cut. Each line belongs to a top-level section and, inside components
# and connections, to an entry. Blank lines and comments no deeper than an
# entry belong to whatever follows them. Kept: every section but those two,
# the component's entry, and each connection from or to it.
$owned = New-Object string[] $lines.Count
$pending = New-Object System.Collections.Generic.List[int]
$keep = @{}
$seen = @{}
$section = ''
$owner = ''
$sliced = $false
$entryIndent = -1
$found = $false
for ($i = 0; $i -lt $lines.Count; $i++) {
    $line = $lines[$i]
    $at = "spec/solution-spec.yaml line $($i + 1)"
    $indent = Get-Indent $line
    $blank = $line -match '^[ \t]*$'
    $comment = $line -match '^[ \t]*#'
    if ($blank -or ($comment -and ($section -eq '' -or
            ($sliced -and ($entryIndent -lt 0 -or $indent -le $entryIndent)) -or
            (-not $sliced -and $indent -eq 0)))) {
        $pending.Add($i)
        continue
    }
    if (-not $comment) {
        if ($indent -eq 0) {
            if ($line -notmatch '^[^ #][^:]*:([ \t]|$)') { Fail "${at}: expected a top-level key" }
            $section = ($line -split ':', 2)[0]
            $sliced = ($section -ceq 'components' -or $section -ceq 'connections')
            $entryIndent = -1
            if ($sliced -and (Get-Plain ($line -split ':', 2)[1]) -ne '') {
                Fail "${at}: $section must be written in block style"
            }
            $owner = "${section}:"
        } elseif ($sliced) {
            if ($entryIndent -lt 0) { $entryIndent = $indent }
            if ($indent -lt $entryIndent) { Fail "${at}: indented less than the entries before it" }
            if ($indent -eq $entryIndent) {
                if ($line -match '^ *- ') { Fail "${at}: $section must be a mapping of named entries" }
                $entry = Get-Plain ($line.Trim() -split ':', 2)[0]
                $owner = "${section}:$entry"
                if ($seen.ContainsKey($owner)) { Fail "${at}: duplicate $section entry $entry" }
                $seen[$owner] = $true
                if ($section -ceq 'components' -and $entry -ceq $Component) { $found = $true }
            } elseif ($section -ceq 'connections' -and $line -cmatch '^ *(from|to):(.*)$') {
                if ((Get-Plain $Matches[2]) -ceq "components.$Component") { $keep[$owner] = $true }
            }
        }
    }
    foreach ($p in $pending) { $owned[$p] = $owner }
    $pending.Clear()
    $owned[$i] = $owner
}
if (-not $found) { Fail "No component $Component in spec/solution-spec.yaml" }

$keep['components:'] = $true
$keep["components:$Component"] = $true
foreach ($key in @($keep.Keys)) {
    if ($key -cmatch '^connections:.') { $keep['connections:'] = $true }
}
$cut = New-Object System.Text.StringBuilder
for ($i = 0; $i -lt $lines.Count; $i++) {
    $o = $owned[$i]
    if (-not $o) { continue }
    $s = ($o -split ':', 2)[0]
    if (($s -cne 'components' -and $s -cne 'connections') -or $keep.ContainsKey($o)) {
        [void] $cut.Append($lines[$i]).Append("`n")
    }
}

$plan = Join-Path (Join-Path $packageDir 'spec') 'plan'
$slice = Join-Path $plan $name
$work = Join-Path $plan ".$name.writing"
[void] (New-Item -ItemType Directory -Force -Path $plan)
if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
$workSpec = Join-Path $work 'spec'
[void] (New-Item -ItemType Directory -Force -Path $workSpec)

try {
    [System.IO.File]::WriteAllText((Join-Path $workSpec 'solution-spec.yaml'), $cut.ToString(), $utf8)

    # The statement script writes to the console, so run it as its own
    # process and keep its output as UTF-8.
    $host_ = (Get-Process -Id $PID).Path
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $host_
    $statements = Join-Path $scripts 'list-requirement-statements.ps1'
    $info.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$statements`" -Yaml -Component $Component"
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.StandardOutputEncoding = $utf8
    $process = [System.Diagnostics.Process]::Start($info)
    $output = $process.StandardOutput.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw 'The statement script found problems, listed above' }
    [System.IO.File]::WriteAllText((Join-Path $workSpec 'requirements.yaml'), ($output -replace "`r", ''), $utf8)

    $providers = Join-Path (Join-Path $solutionDir 'spec') 'model-providers'
    if (Test-Path -LiteralPath $providers -PathType Container) {
        $files = @(Get-ChildItem -LiteralPath $providers -Filter '*.yaml' -File |
            Where-Object { $_.Name -notlike '*.draft.yaml' })
        if ($files.Count -gt 0) {
            $copies = Join-Path $workSpec 'model-providers'
            [void] (New-Item -ItemType Directory -Force -Path $copies)
            foreach ($file in $files) { Copy-Item -LiteralPath $file.FullName -Destination $copies }
        }
    }

    $readme = "A slice of the $name solution: this component's entry, its`n" +
        "connections, the solution's stakes, budget, constraints and no-gos,`n" +
        "and the statements of the requirements on this component. Copied, not`n" +
        "edited. A problem with it goes in the package's findings/.`n" +
        "`n" +
        "The solution's scripts/slice-component script wrote it for`n" +
        "$Component, and writes it again when the plan changes.`n"
    [System.IO.File]::WriteAllText((Join-Path $work 'README.md'), $readme, $utf8)

    if (Test-Path -LiteralPath $slice) { Remove-Item -LiteralPath $slice -Recurse -Force }
    Move-Item -LiteralPath $work -Destination $slice
} catch {
    if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
    Fail $_.Exception.Message
}

# Points the solution's line in spec-locations.yaml at the slice.
$locations = Join-Path $packageDir 'spec-locations.yaml'
$entry = "${name}: spec/plan/$name"
$out = New-Object System.Text.StringBuilder
$done = $false
if (Test-Path -LiteralPath $locations -PathType Leaf) {
    foreach ($line in (Read-Lines $locations)) {
        if (-not $done -and $line.StartsWith("${name}:", [StringComparison]::Ordinal)) {
            [void] $out.Append($entry).Append("`n")
            $done = $true
        } else {
            [void] $out.Append($line).Append("`n")
        }
    }
}
if (-not $done) { [void] $out.Append($entry).Append("`n") }
[System.IO.File]::WriteAllText($locations, $out.ToString(), $utf8)

$specDir = Join-Path $solutionDir 'spec'
$drafts = @(Get-ChildItem -LiteralPath $specDir -Recurse -File -Filter '*.draft.*' -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq 'solution-spec.draft.yaml' -or $_.Name -like '*.draft.feature' })
if ($drafts.Count -gt 0) {
    [Console]::Error.WriteLine("Note: the solution has drafts awaiting approval; the slice holds only what's approved")
}

[Console]::Out.WriteLine("Wrote $slice")
