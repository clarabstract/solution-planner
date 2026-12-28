#!/bin/sh
# Writes one component's slice of this solution into the component's package.
#
# Usage: sh scripts/slice-component.sh <component key> <package folder>
#
# Runs on macOS or Linux and needs nothing installed. The slice goes in
# <package folder>/spec/plan/<solution>/, replacing any slice already there:
#
#   spec/solution-spec.yaml  this solution's spec, cut down to the component's
#                            entry and its connections
#   spec/requirements.yaml   the statements of the component's requirements,
#                            from list-requirement-statements.sh --yaml
#   spec/model-providers/    for a service, any model provider specs, copied
#   README.md                what the slice is
#   plan-context.yaml        the rest of the spec: the problem, budget, stakes,
#                            constraints and no-gos of the whole solution
#   .gitignore               keeps plan-context.yaml out of the package's
#                            repository, which may be public
#
# It then points the solution's line in <package folder>/spec-locations.yaml
# at the slice, adding the file or the line if needed. Only approved files are
# read, never drafts, and no test case is read or written.
#
# In a git folder, uncommitted changes in those files may not be approved yet.
# The slice then holds the plan as last committed, and stderr says so.
#
# The cut reads the spec by indentation, so components and connections must
# be written in block style, as the planner writes them.

usage() {
  echo "Usage: sh scripts/slice-component.sh <component key> <package folder>" >&2
  exit 2
}

[ $# -eq 2 ] || usage
component=$1
package=$2

scripts=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
solution_dir=$(CDPATH= cd -- "$scripts/.." && pwd) || exit 1
source=$solution_dir

kebab='^[a-z][a-z0-9]*(-[a-z0-9]+)*$'
if ! printf '%s\n' "$component" | grep -Eq "$kebab"; then
  echo "The component key must be kebab-case, such as billing-service" >&2
  exit 2
fi
if [ ! -d "$package" ]; then
  echo "No package folder at $package" >&2
  exit 1
fi
package=$(CDPATH= cd -- "$package" && pwd) || exit 1
case $package/ in
  "$solution_dir"/*)
    echo "The package folder is inside the solution folder; a slice goes in the component's own package" >&2
    exit 1
    ;;
esac
# Whether git shows uncommitted changes in the approved files under spec/. In
# git, the planner changes those files before anyone has approved the change.
# A plan that was never committed has nothing to compare with.
has_uncommitted() {
  command -v git >/dev/null 2>&1 || return 1
  [ -n "$(git -C "$solution_dir" ls-tree --name-only HEAD spec/solution-spec.yaml 2>/dev/null)" ] || return 1
  git --no-optional-locks -C "$solution_dir" status --porcelain --no-renames --untracked-files=all -- spec 2>/dev/null |
    grep -E 'spec/(solution-spec\.yaml|model-providers/[^/]+\.yaml|requirements/[^/]+/[^/]+\.feature)"?$' |
    grep -qv '\.draft\.'
}

# The committed files go in a folder here, not in the system's temporary one,
# because they hold test cases.
if has_uncommitted; then
  echo "Note: the plan's files have uncommitted changes, which may not be approved; the slice holds the plan as last committed" >&2
  source="$solution_dir/.committed.$$"
  trap 'rm -rf "$source"' EXIT
  trap 'exit 1' HUP INT TERM
  mkdir -p "$source/scripts" &&
    cp "$scripts/list-requirement-statements.sh" "$source/scripts/" &&
    git -C "$solution_dir" archive --format=tar -o "$source/spec.tar" HEAD spec &&
    (cd "$source" && tar -xf spec.tar) || {
      echo "The plan's committed files can't be read; no slice was written" >&2
      exit 1
    }
fi
spec="$source/spec/solution-spec.yaml"
if [ ! -f "$spec" ]; then
  echo "No solution spec at $spec" >&2
  exit 1
fi

name=$(awk '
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
' "$spec")
if ! printf '%s\n' "$name" | grep -Eq "$kebab"; then
  echo "spec/solution-spec.yaml needs a kebab-case solution: field" >&2
  exit 1
fi

plan="$package/spec/plan"
slice="$plan/$name"
work="$plan/.$name.writing"

mkdir -p "$plan" || exit 1
rm -rf "$work"
mkdir -p "$work/spec" || exit 1
fail() {
  rm -rf "$work"
  exit 1
}

# The cut. Each line belongs to a top-level section and, inside components
# and connections, to an entry. Blank lines and comments no deeper than an
# entry belong to whatever follows them. The slice keeps the format and the
# solution's name, the component's entry, and each connection from or to it.
# Every other section goes to the context, so one this script doesn't know
# is never published. So does a comment that may be about the whole plan: one
# at the top level, or one above the first entry of components or
# connections. The schema comment goes: neither file is a whole spec.
cut_spec() {
awk -v target="$component" -v part="$1" '
  function indent(s) { match(s, /^ */); return RLENGTH }
  # Gives the blank lines and comments waiting to what follows them, or to
  # the context when they may be about the whole plan.
  function settle(first,   i, l) {
    for (i = 1; i <= npending; i++) {
      l = line[pending[i]]
      owned[pending[i]] = (l ~ /^[ \t]*#/ && (first || l ~ /^#/)) ? "context:" : owner
    }
    npending = 0
  }
  function bad(message) {
    print "spec/solution-spec.yaml line " NR ": " message >"/dev/stderr"
    failed = 1
    exit 1
  }
  function strip(value) {
    sub(/^[ \t]+/, "", value)
    sub(/[ \t]+#.*$/, "", value)
    sub(/[ \t]+$/, "", value)
    gsub(/^["\047]|["\047]$/, "", value)
    return value
  }
  NR == 1 { sub(/^\357\273\277/, "") }
  {
    sub(/\r$/, "")
    line[NR] = $0
    blank = ($0 ~ /^[ \t]*$/)
    comment = ($0 ~ /^[ \t]*#/)
  }
  blank || (comment && (section == "" || indent($0) <= (sliced ? entry_indent : 0) || (sliced && entry_indent < 0))) {
    pending[++npending] = NR
    next
  }
  comment {
    settle(0)
    owned[NR] = owner
    next
  }
  { first = 0 }
  indent($0) == 0 {
    if ($0 !~ /^[^ #][^:]*:([ \t]|$)/) bad("expected a top-level key")
    section = $0
    sub(/:.*/, "", section)
    entry = ""
    entry_indent = -1
    sliced = (section == "components" || section == "connections")
    if (sliced) {
      value = $0
      sub(/^[^:]*:/, "", value)
      if (strip(value) != "") bad(section " must be written in block style")
    }
    owner = section ":"
  }
  indent($0) > 0 && sliced {
    if (entry_indent < 0) { entry_indent = indent($0); first = 1 }
    if (indent($0) < entry_indent) bad("indented less than the entries before it")
    if (indent($0) == entry_indent) {
      if ($0 ~ /^ *- /) bad(section " must be a mapping of named entries")
      entry = $0
      sub(/^ */, "", entry)
      sub(/:.*/, "", entry)
      entry = strip(entry)
      owner = section ":" entry
      if (seen[owner]++) bad("duplicate " section " entry " entry)
      if (section == "components" && entry == target) found = 1
    } else if (section == "connections" && $0 ~ /^ *(from|to):/) {
      value = $0
      sub(/^ *(from|to):/, "", value)
      if (strip(value) == "components." target) keep[owner] = 1
    }
  }
  {
    settle(first)
    owned[NR] = owner
  }
  END {
    if (failed) exit 1
    owner = "context:"
    settle(1)
    if (!found) {
      print "No component " target " in spec/solution-spec.yaml" >"/dev/stderr"
      exit 3
    }
    keep["components:"] = 1
    keep["components:" target] = 1
    for (o in keep) if (o ~ /^connections:./) connected = 1
    if (connected) keep["connections:"] = 1
    for (i = 1; i <= NR; i++) {
      o = owned[i]
      if (o == "") continue
      s = o
      sub(/:.*/, "", s)
      if (line[i] ~ /^# yaml-language-server:/) continue
      if (s == "format" || s == "solution") sub(/[ \t]+#.*$/, "", line[i])
      inslice = (s == "format" || s == "solution" || s == "components" || s == "connections")
      if (part == "context" ? !inslice : (s == "format" || s == "solution" || (o in keep))) print line[i]
    }
  }
' "$spec"
}
cut_spec slice >"$work/spec/solution-spec.yaml" || fail
{
  echo "# The parts of the $name plan that aren't about $component alone."
  echo "# For speccing and review on this machine; git ignores this file."
  cut_spec context
} >"$work/plan-context.yaml" || fail
echo plan-context.yaml >"$work/.gitignore" || fail

sh "$source/scripts/list-requirement-statements.sh" --yaml --component "$component" \
  >"$work/spec/requirements.yaml" || fail

providers="$source/spec/model-providers"
if [ -d "$providers" ] && grep -Eq '^ +kind:[[:space:]]*["'\'']?service["'\'']?[[:space:]]*(#.*)?$' "$work/spec/solution-spec.yaml"; then
  for file in "$providers"/*.yaml; do
    [ -f "$file" ] || continue
    case ${file##*/} in *.draft.yaml) continue ;; esac
    mkdir -p "$work/spec/model-providers" || fail
    cp "$file" "$work/spec/model-providers/" || fail
  done
fi

cat >"$work/README.md" <<EOF || fail
A slice of the $name solution: this component's entry, its
connections, and the statements of the requirements on this component.
Copied, not edited. A problem with it goes in the package's findings/.

The solution's problem, budget, stakes, constraints and no-gos are in
plan-context.yaml, which git ignores, so a fresh clone lacks it.

The solution's scripts/slice-component script wrote it for
$component, and writes it again when the plan changes.
EOF

rm -rf "$slice" || fail
mv "$work" "$slice" || fail

# Points the solution's line in spec-locations.yaml at the slice.
locations="$package/spec-locations.yaml"
entry="$name: spec/plan/$name"
if [ -f "$locations" ]; then
  awk -v name="$name" -v entry="$entry" '
    { sub(/\r$/, "") }
    index($0, name ":") == 1 && !done { print entry; done = 1; next }
    { print }
    END { if (!done) print entry }
  ' "$locations" >"$locations.writing" && mv "$locations.writing" "$locations" || exit 1
else
  printf '%s\n' "$entry" >"$locations" || exit 1
fi

for draft in "$solution_dir"/spec/solution-spec.draft.yaml "$solution_dir"/spec/requirements/*/*.draft.feature; do
  if [ -f "$draft" ]; then
    echo "Note: the solution has drafts awaiting approval; the slice holds only what's approved" >&2
    break
  fi
done

echo "Wrote $slice"
