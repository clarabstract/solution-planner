# Prints every requirement statement in this solution, without its test cases.
#
# Usage: powershell -ExecutionPolicy Bypass -File scripts\list-requirement-statements.ps1 [-Yaml] [-Component <key>]
#
# Runs on Windows and needs nothing installed. It looks in spec/requirements
# under the folder above this script, and reads each .feature file only from
# its Feature line to the first keyword after it, so cases can't reach the
# output. Drafts (.draft.feature, solution-spec.draft.yaml) aren't approved
# yet and are skipped. In a git folder, uncommitted changes in the files it
# reads may not be approved either: it prints the plan as last committed, and
# says so on stderr.
# Problems are reported by key, never by quoting the
# file.
#
# -Yaml prints YAML keyed by group, then name, with each statement as a
#   folded string, instead of one `group.name: statement` line each.
# -Component <key> prints only the requirements that component lists in
#   spec/solution-spec.yaml, such as -Component billing-service.

$ErrorActionPreference = 'Stop'

# Read by hand, not by a param block, which drops what it doesn't know and
# would answer another question than the one asked.
$Yaml = $false
$Component = ''
for ($i = 0; $i -lt $args.Count; $i++) {
    if ($args[$i] -eq '-Yaml') {
        $Yaml = $true
    } elseif ($args[$i] -eq '-Component') {
        $i++
        if ($i -ge $args.Count -or -not $args[$i]) {
            [Console]::Error.WriteLine('-Component needs a component key')
            exit 2
        }
        $Component = [string] $args[$i]
    } else {
        [Console]::Error.WriteLine('Usage: powershell -ExecutionPolicy Bypass -File scripts\list-requirement-statements.ps1 [-Yaml] [-Component <key>]')
        exit 2
    }
}

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {
    # Some hosts have no console to set this on, and the default still works.
}

# A statement's lines as one. A word hyphenated at the end of a line is joined
# to its other half, except before "and", "or" and the like ("short- and long").
function Join-Lines($Lines) {
    $text = ($Lines -join "`n") -creplace '(?<=[^\s-]-)\n(?=[A-Za-z0-9])(?!(?:and|or|to|nor)(?![A-Za-z0-9-]))', ''
    return ($text -replace '\s+', ' ').Trim()
}

function Read-Statement([string] $Path) {
    $keyword = '^(Background|Example|Examples|Rule|Scenario|Scenario Outline|Scenario Template|Scenarios):|^[@#]'
    $step = '^(Given|When|Then|And|But)[ \t]|^\*[ \t]'

    $reader = Open-File $Path
    try {
        $feature = $false
        $lines = New-Object System.Collections.Generic.List[string]
        while ($null -ne ($raw = $reader.ReadLine())) {
            $line = $raw.Trim()
            if (-not $feature) {
                if ($line -cmatch '^Feature:') { $feature = $true }
                continue
            }
            if ($line -cmatch $keyword) {
                return Join-Lines $lines
            }
            # A step before any keyword could be a misplaced case.
            if ($line -cmatch $step) { return '' }
            $lines.Add($line)
        }
        # With no keyword there's no telling where the statement ends.
        return ''
    } finally {
        $reader.Dispose()
    }
}

function Get-Indent([string] $Line) {
    return $Line.Length - $Line.TrimStart(' ').Length
}

# The lines of a YAML file, without a byte order mark or carriage returns.
function Read-Lines([string] $Path) {
    $reader = Open-File $Path
    try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() }
    $text = $text.TrimStart([char]0xFEFF) -replace "`r", ''
    if ($text.EndsWith("`n")) { $text = $text.Substring(0, $text.Length - 1) }
    return ,($text -split "`n")
}

# The top-level `solution:` value of the approved spec, or ''.
function Get-SolutionName([string] $Path) {
    if (-not (Test-File $Path)) { return '' }
    foreach ($line in (Read-Lines $Path)) {
        if ($line -cmatch '^solution:[ \t]*(.*)$') {
            return ($Matches[1] -replace '[ \t]+#.*$', '').Trim().Trim('"', "'")
        }
    }
    return ''
}

# The requirement keys (group.name) a component lists, or $null when there's
# no such component. Reads the spec by indentation, so it needs block style
# down to the component.
function Get-ComponentKeys([string] $Path, [string] $Target) {
    $keys = New-Object System.Collections.Generic.List[string]
    $section = ''
    $entryIndent = -1
    $fieldIndent = -1
    $inside = $false
    $inRequirements = $false
    $found = $false
    foreach ($line in (Read-Lines $Path)) {
        if ($line -match '^[ \t]*$' -or $line -match '^[ \t]*#') { continue }
        $indent = Get-Indent $line
        if ($indent -eq 0) {
            $section = ($line -split ':', 2)[0]
            $entryIndent = -1
            $inside = $false
            continue
        }
        if ($section -cne 'components') { continue }
        if ($entryIndent -lt 0) { $entryIndent = $indent }
        if ($indent -eq $entryIndent) {
            $key = ($line.Trim() -split ':', 2)[0].Trim('"', "'")
            $inside = ($key -ceq $Target)
            if ($inside) { $found = $true }
            $fieldIndent = -1
            $inRequirements = $false
            continue
        }
        if (-not $inside) { continue }
        if ($fieldIndent -lt 0) { $fieldIndent = $indent }
        # A block list may sit at the same indent as its field.
        if ($indent -eq $fieldIndent -and $line -notmatch '^ *- ') {
            $inRequirements = ($line -cmatch '^ *requirements:')
        }
        if ($inRequirements) {
            foreach ($match in [regex]::Matches($line, 'requirements\.([a-z0-9-]+\.[a-z0-9-]+)')) {
                $keys.Add($match.Groups[1].Value)
            }
        }
    }
    if (-not $found) { return $null }
    return ,$keys
}

# A statement as a folded YAML string under its name, in lines of up to 68.
function Write-Folded([string] $Name, [string] $Statement) {
    [Console]::Out.Write("  ${Name}: >`n")
    $line = '   '
    foreach ($word in ($Statement -split ' ')) {
        if ($line.Length -gt 3 -and $line.Length + 1 + $word.Length -gt 68) {
            [Console]::Out.Write("$line`n")
            $line = '   '
        }
        $line = "$line $word"
    }
    [Console]::Out.Write("$line`n")
}

$solution = Split-Path -Parent $PSScriptRoot
$requirements = Join-Path (Join-Path $solution 'spec') 'requirements'
$spec = 'spec/solution-spec.yaml'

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
        [void] (& git -C $solution rev-parse --git-dir 2>$null)
        $readable = $LASTEXITCODE -eq 0
    }
    if (-not $readable) {
        $at = [System.IO.Path]::GetFullPath($solution)
        while ($at -and -not (Test-Path -LiteralPath ([System.IO.Path]::Combine($at, '.git')))) {
            $at = [System.IO.Path]::GetDirectoryName($at)
        }
        if ($at) { return 'unreadable' }
        return 'outside'
    }
    [void] (& git -C $solution rev-parse -q --verify HEAD 2>$null)
    if ($LASTEXITCODE -ne 0) {
        $any = & git -C $solution rev-list -n 1 --all 2>$null
        if ($LASTEXITCODE -eq 0 -and -not $any) { return 'outside' }
        return 'unreadable'
    }
    $committed = & git -C $solution ls-tree --name-only HEAD spec/solution-spec.yaml 2>$null
    if ($LASTEXITCODE -ne 0) { return 'unreadable' }
    if (-not $committed) { return 'untracked' }
    $status = @(& git --no-optional-locks -C $solution status --porcelain --no-renames --untracked-files=all -- spec 2>$null)
    if ($LASTEXITCODE -ne 0) { return 'unreadable' }
    $changed = @($status | Where-Object { $_ -cmatch 'spec/(solution-spec\.yaml|model-providers/[^/]+\.yaml|requirements/[^/]+/[^/]+\.feature)"?$' -and $_ -cnotmatch '\.draft\.(yaml|feature)"?$' })
    if ($changed.Count -gt 0) { return 'changed' }
    return 'clean'
}

# Whether to read the plan as last committed. The slice script has looked already.
$committed = $false
if (-not $env:SLICE_CHECKED_GIT) {
    switch (Get-PlanState) {
        'changed' {
            [Console]::Error.WriteLine("Note: the plan's files have uncommitted changes, which may not be approved; these are the statements as last committed")
            $committed = $true
        }
        'untracked' { [Console]::Error.WriteLine("Note: the plan isn't in its git repository's last commit, so what this prints may not be approved yet") }
        'unreadable' {
            [Console]::Error.WriteLine("Git can't read the repository the plan is in, so there's no telling what is approved. Run git status in the plan's folder to see why. Nothing was printed")
            exit 1
        }
    }
}

# What git prints, as UTF-8 whatever this console is set to, or $null when it
# fails. It runs in the folder, which any path is safe as.
function Read-Git([string] $Arguments) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = (Get-Command git -CommandType Application | Select-Object -First 1).Source
    $info.Arguments = $Arguments
    $info.WorkingDirectory = $solution
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $process = [System.Diagnostics.Process]::Start($info)
    $text = $process.StandardOutput.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { return $null }
    return $text
}

$committedFiles = @()
if ($committed) { $committedFiles = @((Read-Git 'ls-tree -r --name-only HEAD spec') -split "`n") }

# A file of the plan, by its path from the solution folder: whether it's
# there, and a reader over its text.
function Test-File([string] $Path) {
    if ($committed) { return $committedFiles -ccontains $Path }
    return Test-Path -LiteralPath (Join-Path $solution $Path) -PathType Leaf
}
function Open-File([string] $Path) {
    if ($committed) { return New-Object System.IO.StringReader ([string] (Read-Git "show `"HEAD:./$Path`"")) }
    return New-Object System.IO.StreamReader((Join-Path $solution $Path), [System.Text.Encoding]::UTF8)
}

if (-not $committed -and -not (Test-Path -LiteralPath $requirements -PathType Container)) {
    [Console]::Error.WriteLine("No requirements folder at $requirements")
    exit 1
}

if ($Component) {
    if (-not (Test-File $spec)) {
        [Console]::Error.WriteLine("No solution spec at $(Join-Path $solution $spec)")
        exit 1
    }
    $listed = Get-ComponentKeys $spec $Component
    if ($null -eq $listed) {
        [Console]::Error.WriteLine("No component $Component in spec/solution-spec.yaml")
        exit 1
    }
    $keys = @($listed | Sort-Object -Unique -CaseSensitive)
} elseif ($committed) {
    $keys = @($committedFiles | Where-Object { $_ -cmatch '^spec/requirements/([^/]+)/([^/]+)\.feature$' -and $Matches[2] -cnotlike '*.draft' } | ForEach-Object { ($_ -creplace '^spec/requirements/([^/]+)/(.+)\.feature$', '$1.$2') })
} else {
    $keys = @(
        foreach ($group in Get-ChildItem -LiteralPath $requirements -Directory) {
            foreach ($file in Get-ChildItem -LiteralPath $group.FullName -Filter '*.feature' -File |
                    Where-Object { $_.Name -notlike '*.draft.feature' }) {
                "$($group.Name).$($file.BaseName)"
            }
        }
    )
}
# Ordinal, so both scripts list in the same order.
$sorted = [string[]] $keys
[Array]::Sort($sorted, [StringComparer]::Ordinal)

if ($Yaml) {
    $name = Get-SolutionName $spec
    if (-not $name) { $name = 'this' }
    [Console]::Out.Write("# Requirement statements of the $name solution, as its`n")
    [Console]::Out.Write("# statement script prints them. Statements only, never cases.`n")
    if ($sorted.Count -eq 0) { [Console]::Out.Write("{}`n") }
}

$status = 0
$lastGroup = ''
foreach ($key in $sorted) {
    $group, $base = $key -split '\.', 2
    $file = "spec/requirements/$group/$base.feature"
    if (-not (Test-File $file)) {
        [Console]::Error.WriteLine("${key}: listed on $Component but has no approved requirement file")
        $status = 1
        continue
    }

    $statement = Read-Statement $file
    if (-not $statement) {
        [Console]::Error.WriteLine("${key}: needs a Feature line, a statement, then a case")
        $status = 1
        continue
    }

    if (-not $Yaml) {
        [Console]::Out.Write("${key}: $statement`n")
        continue
    }

    if ($group -cne $lastGroup) {
        [Console]::Out.Write("${group}:`n")
        $lastGroup = $group
    }
    Write-Folded $base $statement
}

exit $status
