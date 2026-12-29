#!/bin/sh
# Prints every requirement statement in this solution, without its test cases.
#
# Usage: sh scripts/list-requirement-statements.sh [--yaml] [--component <key>]
#
# Runs on macOS or Linux and needs nothing installed. It looks in
# spec/requirements under the folder above this script, and reads each
# .feature file only from its Feature line to the first keyword after it, so
# cases can't reach the output. Problems are reported by key, never by quoting
# the file. Drafts (.draft.feature, solution-spec.draft.yaml) aren't approved
# yet and are skipped. In a git folder, uncommitted changes in the files it
# reads may not be approved either: it prints the plan as last committed, and
# says so on stderr.
#
# --yaml prints YAML keyed by group, then name, with each statement as a
#   folded string, instead of one `group.name: statement` line each.
# --component <key> prints only the requirements that component lists in
#   spec/solution-spec.yaml, such as --component billing-service.

solution=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd) || exit 1
requirements="$solution/spec/requirements"
spec=spec/solution-spec.yaml

yaml=
component=
while [ $# -gt 0 ]; do
  case $1 in
    --yaml) yaml=1 ;;
    --component)
      [ -n "${2-}" ] || { echo "--component needs a component key" >&2; exit 2; }
      component=$2
      shift
      ;;
    *)
      echo "Usage: sh scripts/list-requirement-statements.sh [--yaml] [--component <key>]" >&2
      exit 2
      ;;
  esac
  shift
done

# What git says of the approved files under spec/, in a word. In git, the
# planner changes those files before anyone has approved the change.
#   outside      not in a git folder, or one with no commit yet
#   untracked    this folder's spec isn't in the last commit
#   clean, changed
#   unreadable   git isn't there, or can't read its own repository
plan_state() (
  cd "$solution" || { echo unreadable; exit; }
  # Run from the folder, not with -C: Git Bash doesn't convert a path with
  # a bracket or a quote in it.
  if ! git rev-parse --git-dir >/dev/null 2>&1; then
    at=$PWD
    until [ -e "$at/.git" ]; do
      [ -n "$at" ] || { echo outside; exit; }
      at=${at%/*}
    done
    echo unreadable
    exit
  fi
  if ! git rev-parse -q --verify HEAD >/dev/null 2>&1; then
    if any=$(git rev-list -n 1 --all 2>/dev/null) && [ -z "$any" ]; then echo outside; else echo unreadable; fi
    exit
  fi
  committed=$(git ls-tree --name-only HEAD spec/solution-spec.yaml 2>/dev/null) || { echo unreadable; exit; }
  [ -n "$committed" ] || { echo untracked; exit; }
  status=$(git --no-optional-locks status --porcelain --no-renames --untracked-files=all -- spec 2>/dev/null) || { echo unreadable; exit; }
  if printf '%s\n' "$status" |
    grep -E 'spec/(solution-spec\.yaml|model-providers/[^/]+\.yaml|requirements/[^/]+/[^/]+\.feature)"?$' |
    grep -Eqv '\.draft\.(yaml|feature)"?$'; then echo changed; else echo clean; fi
)

# Whether to read the plan as last committed. The slice script has looked already.
committed=
if [ -z "${SLICE_CHECKED_GIT-}" ]; then
  case $(plan_state) in
    changed)
      echo "Note: the plan's files have uncommitted changes, which may not be approved; these are the statements as last committed" >&2
      committed=1
      cd "$solution" || exit 1
      ;;
    untracked) echo "Note: the plan isn't in its git repository's last commit, so what this prints may not be approved yet" >&2 ;;
    unreadable)
      echo "Git can't read the repository the plan is in, so there's no telling what is approved. Run git status in the plan's folder to see why. Nothing was printed" >&2
      exit 1
      ;;
  esac
fi

# A file of the plan, by its path from the solution folder: whether it's
# there, and its text.
has_file() {
  if [ -n "$committed" ]; then git cat-file -e "HEAD:./$1" 2>/dev/null; else [ -f "$solution/$1" ]; fi
}
text_of() {
  if [ -n "$committed" ]; then git show "HEAD:./$1"; else cat "$solution/$1"; fi
}

if [ -z "$committed" ] && [ ! -d "$requirements" ]; then
  echo "No requirements folder at $requirements" >&2
  exit 1
fi

# The top-level `solution:` value of the approved spec, or nothing.
solution_name() {
  has_file "$spec" || return 0
  text_of "$spec" | awk '
    NR == 1 { sub(/^\357\273\277/, "") }
    { sub(/\r$/, "") }
    /^solution:/ {
      value = $0
      sub(/^solution:[ \t]*/, "", value)
      sub(/[ \t]+#.*$/, "", value)
      gsub(/^["\047]|["\047]$/, "", value)
      print value
      exit
    }
  '
}

# The requirement keys (group.name) a component lists, one per line. Reads
# the spec by indentation, so it needs block style down to the component.
component_keys() {
  text_of "$spec" | awk -v target="$1" '
    function indent(s) { match(s, /^ */); return RLENGTH }
    NR == 1 { sub(/^\357\273\277/, "") }
    {
      sub(/\r$/, "")
      line = $0
    }
    line ~ /^[ \t]*$/ || line ~ /^[ \t]*#/ { next }
    indent(line) == 0 {
      section = line
      sub(/:.*/, "", section)
      entry_indent = -1
      inside = 0
      next
    }
    section != "components" { next }
    entry_indent < 0 { entry_indent = indent(line) }
    indent(line) == entry_indent {
      key = line
      sub(/^ */, "", key)
      sub(/:.*/, "", key)
      gsub(/^["\047]|["\047]$/, "", key)
      inside = (key == target)
      if (inside) found = 1
      field_indent = -1
      in_requirements = 0
      next
    }
    !inside { next }
    field_indent < 0 { field_indent = indent(line) }
    # A block list may sit at the same indent as its field.
    indent(line) == field_indent && line !~ /^ *- / {
      in_requirements = (line ~ /^ *requirements:/)
    }
    in_requirements {
      rest = line
      while (match(rest, /requirements\.[a-z0-9-]+\.[a-z0-9-]+/)) {
        print substr(rest, RSTART + 13, RLENGTH - 13)
        rest = substr(rest, RSTART + RLENGTH)
      }
    }
    END { if (!found) exit 3 }
  '
}

if [ -n "$component" ]; then
  if ! has_file "$spec"; then
    echo "No solution spec at $solution/$spec" >&2
    exit 1
  fi
  keys=$(component_keys "$component")
  case $? in
    0) ;;
    3) echo "No component $component in spec/solution-spec.yaml" >&2; exit 1 ;;
    *) exit 1 ;;
  esac
  keys=$(printf '%s\n' "$keys" | awk 'NF && !seen[$0]++' | LC_ALL=C sort)
else
  keys=$(
    if [ -n "$committed" ]; then
      git ls-tree -r --name-only HEAD spec/requirements |
        sed -n 's#^spec/requirements/\([^/]*\)/\([^/]*\)\.feature$#\1.\2#p' | grep -v '\.draft$'
    else for file in "$requirements"/*/*.feature; do
      [ -f "$file" ] || continue
      name=${file##*/}
      case $name in *.draft.feature) continue ;; esac
      group=${file%/*}
      printf '%s.%s\n' "${group##*/}" "${name%.feature}"
    done; fi | LC_ALL=C sort
  )
fi

# Prints a file's statement, or nothing if it isn't shaped as one: a step
# before any keyword could be a misplaced case, and with no keyword there's
# no telling where the statement ends.
statement_of() {
  text_of "$1" | awk '
    NR == 1 { sub(/^\357\273\277/, "") }
    {
      line = $0
      sub(/\r$/, "", line)
      sub(/^[ \t]+/, "", line)
      sub(/[ \t]+$/, "", line)
    }
    !feature {
      if (line ~ /^Feature:/) feature = 1
      next
    }
    line ~ /^(Background|Example|Examples|Rule|Scenario|Scenario Outline|Scenario Template|Scenarios):/ ||
    line ~ /^[@#]/ {
      ended = 1
      exit
    }
    line ~ /^(Given|When|Then|And|But)[ \t]/ || line ~ /^\*[ \t]/ {
      exit
    }
    {
      # A word hyphenated at the end of a line is joined to its other half,
      # except before "and", "or" and the like ("short- and long").
      halves = text ~ /[^ \t-]-$/ && line ~ /^[A-Za-z0-9]/ && line !~ /^(and|or|to|nor)([^A-Za-z0-9-]|$)/
      text = text (halves ? "" : " ") line
    }
    END {
      if (ended) {
        gsub(/[ \t]+/, " ", text)
        sub(/^ /, "", text)
        sub(/ $/, "", text)
        print text
      }
    }
  '
}

if [ -n "$yaml" ]; then
  name=$(solution_name)
  printf '# Requirement statements of the %s solution, as its\n' "${name:-this}"
  printf '# statement script prints them. Statements only, never cases.\n'
  [ -n "$keys" ] || echo '{}'
fi

status=0
last_group=
for key in $keys; do
  group=${key%%.*}
  name=${key#*.}
  file="spec/requirements/$group/$name.feature"
  if ! has_file "$file"; then
    echo "$key: listed on $component but has no approved requirement file" >&2
    status=1
    continue
  fi

  statement=$(statement_of "$file")
  if [ -z "$statement" ]; then
    echo "$key: needs a Feature line, a statement, then a case" >&2
    status=1
    continue
  fi

  if [ -z "$yaml" ]; then
    printf '%s: %s\n' "$key" "$statement"
    continue
  fi

  if [ "$group" != "$last_group" ]; then
    printf '%s:\n' "$group"
    last_group=$group
  fi
  printf '  %s: >\n' "$name"
  # Folded, so the statement reads as one paragraph, in lines of up to 68.
  printf '%s\n' "$statement" | awk '
    {
      line = "   "
      for (i = 1; i <= NF; i++) {
        if (length(line) > 3 && length(line) + 1 + length($i) > 68) {
          print line
          line = "   "
        }
        line = line " " $i
      }
      print line
    }
  '
done

exit "$status"
