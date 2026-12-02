#!/bin/bash
#
# Supply chain check for yarn.lock (yarn 1 format). Reads the file as text:
# no install, no network.
#
# Every entry must
#   - be resolved from the npm registry (registry.yarnpkg.com or
#     registry.npmjs.org, the same registry under two names), and
#   - carry an integrity hash (sha256, sha384 or sha512).
#
# A dependency fetched from a git repository, a tarball URL or another host
# fails the check, and so does an entry whose hash was removed. That is how
# a package can enter the build without ever being published to the registry.
#
# yarn 1 has no setting that refuses such a dependency. If a package we update
# to declares one, yarn writes it into yarn.lock like any other. And
# --ignore-scripts does not cover it: yarn builds a git dependency that has a
# `prepare` script with an install of its own, and that install runs the
# package's scripts in spite of the flag (tried with yarn 1.22.22). So this
# check runs first, before anything is installed.
#
# There are no exceptions. If a dependency from outside the registry is ever
# needed, change this script in the same merge request, so that the decision
# is reviewed with it.
#
# Usage: ci/check_lockfile.sh [path/to/yarn.lock]

set -euo pipefail

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
LOCKFILE="${1:-$SCRIPT_DIR/../yarn.lock}"

if [[ ! -f "$LOCKFILE" ]]; then
   echo "ERROR: lockfile not found: $LOCKFILE"
   exit 1
fi

awk '
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t\r]+$/, "", s); return s }
function unquote(s) { gsub(/"/, "", s); return s }

function fail(msg) { errors[++error_count] = msg }

# Checks the entry collected so far and resets the state for the next one.
function flush_entry(   key, i, ok) {
   if (name == "") return
   entry_count++
   key = name "@" version
   if (resolved == "") {
      fail(key ": no resolved URL")
   } else {
      ok = 0
      for (i = 1; i <= registry_count; i++) {
         if (index(resolved, registry[i]) == 1) ok = 1
      }
      if (!ok) fail(key ": resolved from " resolved)
   }
   if (integrity == "") {
      fail(key ": no integrity hash")
   } else if (integrity !~ /^sha(256|384|512)-/) {
      fail(key ": weak integrity hash (" integrity "): replace it with the sha512 value from `npm view " key " dist.integrity`")
   }
   name = ""; version = ""; resolved = ""; integrity = ""
}

BEGIN {
   registry[++registry_count] = "https://registry.yarnpkg.com/"
   registry[++registry_count] = "https://registry.npmjs.org/"
}

# Comments and blank lines.
/^#/ || /^[ \t\r]*$/ { next }

# Entry header, not indented, for example:
#   dompurify@^3.4.16:
#   "@types/react@*", "@types/react@^18":
/^[^ \t]/ {
   flush_entry()
   spec = $0
   sub(/:[ \t\r]*$/, "", spec)
   sub(/,.*/, "", spec)
   spec = unquote(trim(spec))
   # Drop the version range: everything from the last "@" on. A scoped name
   # (@scope/name) starts with "@", which is never the last one.
   at = 0
   for (i = length(spec); i > 1; i--) { if (substr(spec, i, 1) == "@") { at = i; break } }
   name = (at > 0) ? substr(spec, 1, at - 1) : spec
   next
}

/^  version / { version = unquote($2); next }
/^  resolved / { resolved = unquote($2); next }
/^  integrity / { integrity = $2; next }

END {
   flush_entry()

   if (entry_count == 0) fail("no entries found: is this a yarn 1 lockfile?")

   if (error_count > 0) {
      print "ERROR: yarn.lock check failed (" error_count " problem(s)):"
      for (i = 1; i <= error_count; i++) print "  - " errors[i]
      print ""
      print "Do not merge: find out how the entry got into yarn.lock. Why this"
      print "check exists is described at the top of ci/check_lockfile.sh."
      exit 1
   }

   print "yarn.lock check passed: " entry_count " entries"
}
' "$LOCKFILE"
