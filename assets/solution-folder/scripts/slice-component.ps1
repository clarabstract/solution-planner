# Writes one component's slice of this solution into the component's package.
#
# Usage: powershell -ExecutionPolicy Bypass -File scripts\slice-component.ps1 <component key> <package folder>
#
# Runs on Windows and needs nothing installed. The slice goes in
# <package folder>\spec\plan\<solution>\, replacing any slice already there:
#
#   spec\solution-spec.yaml  this solution's spec, cut down to the component's
#                            entry and its connections
#   spec\requirements.yaml   the statements of the component's requirements,
#                            from list-requirement-statements.ps1 -Yaml
#   spec\model-providers\    for a service, any model provider specs, copied
#   README.md                what the slice is
#   plan-context.yaml        the rest of the spec: the problem, budget, stakes,
#                            constraints and no-gos of the whole solution
#   .gitignore               keeps plan-context.yaml out of the package's
#                            repository, which may be public
#
# It then points the solution's line in <package folder>\spec-locations.yaml
# at the slice, adding the file or the line if needed. Only approved files are
# read, never drafts, and no test case is read or written.
#
# In a git folder, uncommitted changes in those files may not be approved yet.
# The slice then holds the plan as last committed, and stderr says so.
#
# The cut reads the spec by indentation, so components and connections must
# be written in block style, as the planner writes them.

param(
    [Parameter(Position = 0)] [string] $Component = '',
    [Parameter(Position = 1)] [string] $Package = ''
)

$ErrorActionPreference = 'Stop'

# The plan's committed files, when they are what the slice is made of, and the
# slice while it is written.
$committed = ''
$work = ''
function Remove-Leftovers {
    foreach ($folder in @($committed, $work)) {
        # what was reading it may take a moment to stop
        for ($try = 0; $folder -and $try -lt 10 -and (Test-Path -LiteralPath $folder); $try++) {
            if ($try) { Start-Sleep -Milliseconds 200 }
            Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

# Whether the script got to an end of its own.
$ended = $false
function Fail([string] $Message, [int] $Code = 1) {
    $script:ended = $true
    [Console]::Error.WriteLine($Message)
    exit $Code
}

# finally, because nothing else runs on Ctrl+C.
try {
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

    $sep = [System.IO.Path]::DirectorySeparatorChar
    if (($packageDir.TrimEnd($sep) + $sep).StartsWith($solutionDir.TrimEnd($sep) + $sep, [StringComparison]::OrdinalIgnoreCase)) {
        Fail "The package folder is inside the solution folder; a slice goes in the component's own package"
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

    # What git says of the approved files under spec/, in a word. In git, the
    # planner changes those files before anyone has approved the change.
    #   outside      not in a git folder, or one with no commit yet
    #   untracked    this folder's spec isn't in the last commit
    #   clean, changed
    #   unreadable   git isn't there, or can't read its own repository
    function Get-PlanState {
        $ErrorActionPreference = 'Continue'
        $readable = $false
        if (Get-Command git -CommandType Application -ErrorAction SilentlyContinue) {
            [void] (& git -C $solutionDir rev-parse --git-dir 2>$null)
            $readable = $LASTEXITCODE -eq 0
        }
        if (-not $readable) {
            $at = [System.IO.Path]::GetFullPath($solutionDir)
            while ($at -and -not (Test-Path -LiteralPath ([System.IO.Path]::Combine($at, '.git')))) {
                $at = [System.IO.Path]::GetDirectoryName($at)
            }
            if ($at) { return 'unreadable' }
            return 'outside'
        }
        [void] (& git -C $solutionDir rev-parse -q --verify HEAD 2>$null)
        if ($LASTEXITCODE -ne 0) {
            $any = & git -C $solutionDir rev-list -n 1 --all 2>$null
            if ($LASTEXITCODE -eq 0 -and -not $any) { return 'outside' }
            return 'unreadable'
        }
        $committed = & git -C $solutionDir ls-tree --name-only HEAD spec/solution-spec.yaml 2>$null
        if ($LASTEXITCODE -ne 0) { return 'unreadable' }
        if (-not $committed) { return 'untracked' }
        $status = @(& git --no-optional-locks -C $solutionDir status --porcelain --no-renames --untracked-files=all -- spec 2>$null)
        if ($LASTEXITCODE -ne 0) { return 'unreadable' }
        $changed = @($status | Where-Object { $_ -cmatch 'spec/(solution-spec\.yaml|model-providers/[^/]+\.yaml|requirements/[^/]+/[^/]+\.feature)"?$' -and $_ -cnotmatch '\.draft\.(yaml|feature)"?$' })
        if ($changed.Count -gt 0) { return 'changed' }
        return 'clean'
    }

    # Writes the committed files to $committed: here and not in the system's
    # temporary folder, because they hold test cases, and ignored before the first
    # one is in. Through an index of their own, because git archive leaves out what
    # .gitattributes says to. Says whether it could.
    function Write-Committed {
        $ErrorActionPreference = 'Continue'
        if (Test-Path -LiteralPath $committed) { Remove-Item -LiteralPath $committed -Recurse -Force }
        $files = Join-Path $committed 'spec'
        foreach ($folder in @($files, (Join-Path $committed 'scripts'))) { [void] [System.IO.Directory]::CreateDirectory($folder) }
        [System.IO.File]::WriteAllText((Join-Path $committed '.gitignore'), "*`n", $utf8)
        Copy-Item -LiteralPath (Join-Path $scripts 'list-requirement-statements.ps1') -Destination (Join-Path $committed 'scripts')
        $was = $env:GIT_INDEX_FILE
        $env:GIT_INDEX_FILE = Join-Path $committed 'index'
        try {
            [void] (& git -C $solutionDir read-tree HEAD:./spec 2>$null)
            if ($LASTEXITCODE -ne 0) { return $false }
            # As committed: the .gitattributes above spec/ isn't in this index, so
            # git would go by this computer's own setting for line ends.
            [void] (& git -c core.autocrlf=false -C $solutionDir "--work-tree=$files" checkout-index -a 2>$null)
            return $LASTEXITCODE -eq 0
        } finally {
            $env:GIT_INDEX_FILE = $was
        }
    }

    # A run that was killed leaves its folder of committed files. One that old
    # isn't in use: a slice takes seconds.
    Get-ChildItem -LiteralPath $solutionDir -Directory -Force -Filter '.committed.*' |
        Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-10) } |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }

    $source = $solutionDir
    switch (Get-PlanState) {
        'unreadable' { Fail "Git can't read the repository the plan is in, so there's no telling what is approved. Run git status in the plan's folder to see why. No slice was written" }
        'untracked' { [Console]::Error.WriteLine("Note: the plan isn't in its git repository's last commit, so the slice holds what's on disk, approved or not") }
        'changed' {
            [Console]::Error.WriteLine("Note: the plan's files have uncommitted changes, which may not be approved; the slice holds the plan as last committed")
            $committed = Join-Path $solutionDir ".committed.$PID"
            $source = $committed
            if (-not (Write-Committed)) { Fail "The plan's committed files can't be read; no slice was written" }
        }
    }
    $spec = Join-Path (Join-Path $source 'spec') 'solution-spec.yaml'
    if (-not (Test-Path -LiteralPath $spec -PathType Leaf)) {
        Fail "No solution spec at $spec"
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
    # entry belong to whatever follows them. The slice keeps the format and the
    # solution's name, the component's entry, and each connection from or to it.
    # Every other section goes to the context, so one this script doesn't know
    # is never published. So does a comment that may be about the whole plan: one
    # at the top level, or one above the first entry of components or
    # connections. The schema comment goes: neither file is a whole spec.
    $owned = New-Object string[] $lines.Count
    $pending = New-Object System.Collections.Generic.List[int]
    $keep = @{}
    $seen = @{}
    $section = ''
    $owner = ''
    $sliced = $false
    $entryIndent = -1
    $found = $false
    # Gives the blank lines and comments waiting to what follows them, or to the
    # context when they may be about the whole plan.
    function Set-Pending([string] $Owner, [bool] $First) {
        foreach ($p in $pending) {
            $whole = $lines[$p] -match '^[ \t]*#' -and ($First -or $lines[$p] -match '^#')
            $owned[$p] = $(if ($whole) { 'context:' } else { $Owner })
        }
        $pending.Clear()
    }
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
        $first = $false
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
                if ($entryIndent -lt 0) { $entryIndent = $indent; $first = $true }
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
        Set-Pending $owner $first
        $owned[$i] = $owner
    }
    Set-Pending 'context:' $true
    if (-not $found) { Fail "No component $Component in spec/solution-spec.yaml" }

    $keep['components:'] = $true
    $keep["components:$Component"] = $true
    foreach ($key in @($keep.Keys)) {
        if ($key -cmatch '^connections:.') { $keep['connections:'] = $true }
    }
    $cut = New-Object System.Text.StringBuilder
    $context = New-Object System.Text.StringBuilder
    [void] $context.Append("# The parts of the $name plan that aren't about $Component alone.`n")
    [void] $context.Append("# For speccing and review on this machine; git ignores this file.`n")
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $o = $owned[$i]
        if (-not $o) { continue }
        $s = ($o -split ':', 2)[0]
        if ($lines[$i] -cmatch '^# yaml-language-server:') { continue }
        if ($s -ceq 'format' -or $s -ceq 'solution') {
            [void] $cut.Append(($lines[$i] -replace '[ \t]+#.*$', '')).Append("`n")
        } elseif ($keep.ContainsKey($o)) {
            [void] $cut.Append($lines[$i]).Append("`n")
        } elseif ($s -cne 'components' -and $s -cne 'connections') {
            [void] $context.Append($lines[$i]).Append("`n")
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
        [System.IO.File]::WriteAllText((Join-Path $work 'plan-context.yaml'), $context.ToString(), $utf8)
        [System.IO.File]::WriteAllText((Join-Path $work '.gitignore'), "plan-context.yaml`n", $utf8)

        # The statement script writes to the console, so run it as its own
        # process and keep its output as UTF-8.
        $host_ = (Get-Process -Id $PID).Path
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.FileName = $host_
        $statements = Join-Path (Join-Path $source 'scripts') 'list-requirement-statements.ps1'
        $info.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$statements`" -Yaml -Component $Component"
        $info.UseShellExecute = $false
        $info.EnvironmentVariables['SLICE_CHECKED_GIT'] = '1'
        $info.RedirectStandardOutput = $true
        $info.StandardOutputEncoding = $utf8
        $process = [System.Diagnostics.Process]::Start($info)
        $output = $process.StandardOutput.ReadToEnd()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw 'The statement script found problems, listed above' }
        [System.IO.File]::WriteAllText((Join-Path $workSpec 'requirements.yaml'), ($output -replace "`r", ''), $utf8)

        $providers = Join-Path (Join-Path $source 'spec') 'model-providers'
        $isService = $cut.ToString() -cmatch '(?m)^ +kind:[ \t]*["'']?service["'']?[ \t]*(#.*)?$'
        if ($isService -and (Test-Path -LiteralPath $providers -PathType Container)) {
            $files = @(Get-ChildItem -LiteralPath $providers -Filter '*.yaml' -File |
                Where-Object { $_.Name -notlike '*.draft.yaml' })
            if ($files.Count -gt 0) {
                $copies = Join-Path $workSpec 'model-providers'
                [void] (New-Item -ItemType Directory -Force -Path $copies)
                foreach ($file in $files) { Copy-Item -LiteralPath $file.FullName -Destination $copies }
            }
        }

        $readme = "A slice of the $name solution: this component's entry, its`n" +
            "connections, and the statements of the requirements on this component.`n" +
            "Copied, not edited. A problem with it goes in the package's findings/.`n" +
            "`n" +
            "The solution's problem, budget, stakes, constraints and no-gos are in`n" +
            "plan-context.yaml, which git ignores, so a fresh clone lacks it.`n" +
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
    $ended = $true
} catch {
    Fail $_.Exception.Message
} finally {
    Remove-Leftovers
    # PowerShell would exit 0 after Ctrl+C, as if there were a slice.
    if (-not $ended) { [Environment]::Exit(1) }
}
