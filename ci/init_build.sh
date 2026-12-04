#!/bin/bash

set -e

# Resolve the project root. In CI it is provided via CI_PROJECT_DIR, otherwise
# default to the root folder of the project (the parent of this ci/ directory).
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
PROJECT_DIR="${CI_PROJECT_DIR:-$( cd "$SCRIPT_DIR/.." && pwd )}"

echo "CI_PROJECT_DIR: $CI_PROJECT_DIR"
echo "PROJECT_DIR: $PROJECT_DIR"

# Load shared helpers (start_section/end_section/...).
source "$SCRIPT_DIR/utils.sh"

# Every entry of pnpm-lock.yaml must be a plain registry entry with a sha512
# hash. Otherwise the build stops here, before anything is installed.
#
# A package can declare a dependency that is hosted in a git repository or at
# a tarball URL instead of the registry. Attacks in 2026 delivered their
# payload that way: such code has no publish record, so the waiting period for
# new versions does not apply to it and the registry cannot take it down.
# blockExoticSubdeps in pnpm-workspace.yaml refuses such a dependency, but
# only where the lockfile is written by a pnpm that knows the setting, and the
# pnpm of our Dependabot service is older than that. pnpm applies the setting
# to the entries of an existing lockfile only from 12.23.0. Once Kibana pins
# that version or a newer one, this check can go.
start_section lockfile_check "Checking pnpm-lock.yaml"
not_registry="$(grep -n 'resolution:' "$PROJECT_DIR/pnpm-lock.yaml" | grep -v -E 'resolution: \{integrity: sha512-[A-Za-z0-9+/=]+\}$' || true)"
if [[ -n "$not_registry" ]] || ! grep -q 'resolution:' "$PROJECT_DIR/pnpm-lock.yaml"; then
   echo "ERROR: pnpm-lock.yaml has no entries, or these are not plain npm registry entries with a sha512 hash:"
   echo "$not_registry"
   echo "Do not merge: find out how they got into the lockfile."
   exit 1
fi
end_section lockfile_check

# Use GNU sed. macOS ships BSD sed, which is incompatible with the in-place
# edits below, so prefer gsed (brew install gnu-sed) when it is available.
if command -v gsed >/dev/null 2>&1; then
   SED="gsed"
else
   SED="sed"
fi

SF_BRANCH_NAME="v$SF_VERSION"
#SF_RELEASE_PACKAGE_URL="https://artifacts.elastic.co/downloads/kibana/kibana-$SF_VERSION-linux-x86_64.tar.gz"

if [[ -f $SF_REPO_DIR/.cached_version ]]; then
   CACHED_VERSION=`cat $SF_REPO_DIR/.cached_version`

   if [ "$CACHED_VERSION" != "$SF_VERSION" ]; then
      echo "Cached version $CACHED_VERSION does not match requested version $SF_VERSION. Deleting cache."
      rm -rf $SF_REPO_DIR
   else
     echo "Cached version $CACHED_VERSION does match requested version $SF_VERSION. Use cache."
   fi
elif [[ -d $SF_REPO_DIR ]]; then
   echo "No cached_version file. Deleting cache."
   rm -rf $SF_REPO_DIR
fi

if [[ ! -d $SF_REPO_DIR ]]; then
      echo -e "\e[0Ksection_start:`date +%s`:sf_clone\r\e[0KCloning $SF_REPO_URL $SF_BRANCH_NAME"
      git clone --depth 1 --branch $SF_BRANCH_NAME --quiet --config advice.detachedHead=false $SF_REPO_URL
      echo >$SF_REPO_DIR/.cached_version $SF_VERSION
      echo -e "\e[0Ksection_end:`date +%s`:sf_clone\r\e[0K"
else
      echo "No git clone necessary. Wille use cache."
fi

cd $SF_REPO_DIR

# The Kibana clone is cached between runs (GitLab cache, local ./kibana) and
# this script patches tracked files in it (optimize.ts below; older script
# versions also edited package.json), and `kbn bootstrap` regenerates tracked
# files. Reset all tracked files to a pristine state so leftovers from a previous
# (possibly older) script version cannot leak into this run: e.g. a leftover
# `resolutions` entry in package.json makes the pnpm-based bootstrap fail with
# 'overrides[...] is both generated from resolutions and authored'.
# Untracked files (node_modules, .pnpm-store, .cached_version) are kept.
#
# Kibana's moon tasks run `git rev-parse --show-toplevel` in the clone. Mark the
# clone as a safe git directory so a cached clone that git considers to be of
# "dubious ownership" (cache restored as another user, su, bind mounts) does not
# fail the bootstrap with "fatal: detected dubious ownership in repository".
if ! git config --global --get-all safe.directory 2>/dev/null | grep -qxF "$PWD"; then
   git config --global --add safe.directory "$PWD"
fi
git checkout --quiet -- .

# Kibana 8.19.22+ ships @moonrepo/cli 2.4.6 (same as Kibana >= 9.5.3), and
# moon's workspace.yml has `vcs.defaultBranch: main`. Since the CI clones a
# single release branch with `--depth 1 --branch v$SF_VERSION`, the local repo
# has no `main` ref, and moon can fail with:
# "fatal: ambiguous argument 'main': unknown revision".
# Create a local `main` ref pointing at HEAD so moon can resolve it.
# We are only interested in our plugin build, so this should not affect us.
if ! git show-ref --verify --quiet refs/heads/main; then
   git update-ref refs/heads/main HEAD
fi

# Hide GitLab from moon (Kibana's build tool) for the rest of this script.
#
# Kibana 8.19.x up to 8.19.21 ships @moonrepo/cli 2.1.0; 8.19.22 (first
# pnpm-based 8.19 release) ships 2.4.6.
# `moon run` always queries the changed files, even without `--affected`. In
# CI it takes base/head from the
# ci_env crate, which detects GitLab solely via GITLAB_CI and then uses the MR
# variables CI_MERGE_REQUEST_TARGET_BRANCH_NAME (moon 2.1, Kibana 8.19/9.5.2:
# "ambiguous argument 'main-es8'") or CI_MERGE_REQUEST_DIFF_BASE_SHA (moon 2.4,
# Kibana >= 9.5.3: "fatal: bad object <sha>"). Those refer to *this plugin
# repo* and do not exist in the shallow Kibana clone. Commit and tag pipelines
# have no MR variables; moon then falls back to the default branch, sees the
# shallow clone and returns an empty file list, which is why they pass.
#
# moon is invoked from TWO places in this script, both must run without
# GITLAB_CI (782faf1e only covered the first one, so `yarn build` still failed
# in MR pipelines):
#   - `yarn|pnpm kbn bootstrap`       -> moon run :build-webpack
#   - `yarn build` -> plugin-helpers build -> `yarn kbn build-shared`
#                                     -> moon run :build-webpack
# The eui fix block below also runs `yarn remove`/`yarn add` in the Kibana root,
# which triggers Kibana's root lifecycle scripts, so keep this unset before the
# first yarn/kbn command in the Kibana tree.
#
# Do NOT work around this with MOON_BASE / MOON_HEAD (see feff8bc6): on moon
# 2.1 `--base` / `--head` require `--affected`, and Kibana calls plain
# `moon run :build-webpack`, failing with "the following required arguments
# were not provided: <--affected>". Re-check this when Kibana bumps moon.
#
# Scope: without GITLAB_CI the provider detection returns Unknown and none of
# the CI_MERGE_REQUEST_* values are read, so MR pipelines behave exactly like
# commit pipelines. CI=true stays set, so moon's is_ci(), jest --ci and yarn's
# CI mode are unchanged; CI_MERGE_REQUEST_* stay set for other consumers. This
# script is sourced as the last command inside `su -s /bin/bash kibana -c ...`
# in .gitlab-ci.yml, so the job's outer shell keeps GITLAB_CI. Locally
# (./build.sh) GITLAB_CI is never set and `unset` is a no-op.
unset GITLAB_CI

echo -e "\e[0Ksection_start:`date +%s`:patch_kbn_optimizer[collapsed=true]\r\e[0KPatch kbn optimizer"

$SED -i "/observeLines(proc.stderr\!).pipe(Rx.map((line) => ({ type: 'stderr', data: line }))),/s/^/\/\//" packages/kbn-plugin-helpers/src/tasks/optimize.ts

echo -e "\e[0Ksection_end:`date +%s`:patch_kbn_optimizer\r\e[0K"


echo -e "\e[0Ksection_start:`date +%s`:nvm_install[collapsed=true]\r\e[0KDoing nvm install"

# Ensure nvm is loaded, but only if it isn't already (e.g. when this script is
# run standalone locally). In CI nvm is sourced by install_dependencies.sh, and
# re-sourcing nvm.sh there breaks the subsequent `nvm install`.
if ! command -v nvm >/dev/null 2>&1; then
   [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
   echo "nvm loaded"
else
   echo "nvm already loaded"
fi

echo "nvm version $(nvm --version)"

nvm install

echo -e "\e[0Ksection_end:`date +%s`:nvm_install\r\e[0K"

# Kibana >= 8.19.22 / >= 9.5.x (pnpm-based) needs pnpm on the PATH for
# `kbn bootstrap` and for plugin-helpers (`pnpm kbn build-shared`). Kibana
# provisions pnpm through corepack (bundled with Node.js), pinned to the version
# in package.json "packageManager" (8.19.23+, e.g. "pnpm@12.4.2") or, for
# 8.19.22 which deliberately shipped without that field, "engines.pnpm"
# (e.g. "~11.21.0"). corepack's pnpm shim always uses the "packageManager"
# version when present, so prefer it over "engines.pnpm" to keep the activated
# version in sync. Older (yarn-based) Kibana trees have neither, so this block
# is skipped there.
start_collapsed_section pnpm_setup "Setting up pnpm via corepack"
PNPM_VERSION=$(jq -r '.packageManager // empty' package.json | $SED -nE 's/^pnpm@([^+]+).*/\1/p')
if [[ -z "$PNPM_VERSION" ]]; then
   PNPM_VERSION=$(jq -r '.engines.pnpm // empty' package.json | $SED -E 's/^[^0-9]*//')
fi
if [[ -n "$PNPM_VERSION" ]]; then
   export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
   corepack enable
   corepack prepare "pnpm@${PNPM_VERSION}" --activate
   echo "pnpm version $(pnpm --version) (packageManager: $(jq -r '.packageManager // "-"' package.json), engines.pnpm: $(jq -r '.engines.pnpm // "-"' package.json))"
else
   echo "No packageManager/engines.pnpm in package.json, Kibana tree is yarn-based, skipping pnpm setup"
fi
end_section pnpm_setup

if [[ -d plugins/search-guard ]]; then
  rm -rf plugins/search-guard
fi

# This should not be needed for >= 8.11.4
#if grep -q "$packages.atlassian.com/api/npm/npm-remote/react-remove-scroll/-/react-remove-scroll-2.5.6.tgz" "yarn.lock"; then
#    echo -e "\e[0Ksection_start:`date +%s`:patch_yarn_lock[collapsed=true]\r\e[0KPatching yarn.lock file"
#    echo "Patching react-remove-scroll-2.5.6 in yarn.lock file"
#
#    patch yarn.lock << 'EOF'
#--- yarn.lock
#+++ yarn.lock
#@@ -25275,9 +25275,9 @@
#     react-style-singleton "^2.2.1"
#     tslib "^2.0.0"
#
#-react-remove-scroll@^2.5.6:
#+react-remove-scroll@2.5.6:
#   version "2.5.6"
#-  resolved "https://packages.atlassian.com/api/npm/npm-remote/react-remove-scroll/-/react-remove-scroll-2.5.6.tgz#7510b8079e9c7eebe00e65a33daaa3aa29a10336"
#+  resolved "https://registry.yarnpkg.com/react-remove-scroll/-/react-remove-scroll-2.5.6.tgz#7510b8079e9c7eebe00e65a33daaa3aa29a10336"
#   integrity sha512-bO856ad1uDYLefgArk559IzUNeQ6SWH4QnrevIUjH+GczV56giDfl3h0Idptf2oIKxQmd1p9BN25jleKodTALg==
#   dependencies:
#     react-remove-scroll-bar "^2.3.4"
#EOF
#  echo -e "\e[0Ksection_end:`date +%s`:patch_yarn_lock\r\e[0K"
#fi


# Bootstrap with the package manager the Kibana tree expects: pnpm for
# pnpm-based trees (8.19.22+, Kibana's documented entrypoint is `pnpm kbn`),
# yarn for older trees. Running it via yarn would also work (it is only a
# script runner here), but would rely on the COREPACK_ENABLE_STRICT=0 fallback.
if [[ -n "$PNPM_VERSION" ]]; then
   KBN_PM=pnpm
else
   KBN_PM=yarn
fi

# Kibana lets the install scripts of chromedriver and cypress download their
# binaries during bootstrap. They are only needed for Elastic's own functional
# tests, not for building or unit-testing this plugin, so skip the downloads:
# fewer third-party binaries in the build and the CI cache, faster bootstrap.
# (geckodriver 6 has no skip switch; puppeteer is already skipped by Kibana's
# .npmrc; the Playwright browsers are fetched by an explicit `playwright
# install` in Kibana's bootstrap, which has no switch either.)
export CHROMEDRIVER_SKIP_DOWNLOAD=true
export CYPRESS_INSTALL_BINARY=0

echo -e "\e[0Ksection_start:`date +%s`:yarn_bootstrap[collapsed=true]\r\e[0KDoing $KBN_PM kbn bootstrap"
$KBN_PM kbn bootstrap

echo -e "\e[0Ksection_end:`date +%s`:yarn_bootstrap\r\e[0K"


mkdir -p plugins/search-guard
cp -a "../package.json" plugins/search-guard
cp -a "../$SF_JSON" plugins/search-guard
cp -a "../tsconfig.json" plugins/search-guard
cp -a "../public" plugins/search-guard
cp -a "../server" plugins/search-guard
cp -a "../common" plugins/search-guard
cp -a "../tests"  plugins/search-guard
cp -a "../__mocks__" plugins/search-guard
cp -a "../pnpm-lock.yaml" plugins/search-guard
cp -a "../.kibana-plugin-helpers.json" plugins/search-guard
# pnpm-workspace.yaml makes plugins/search-guard its own pnpm workspace root, so
# the pnpm commands below install the plugin's dependencies from the plugin's
# lockfile instead of acting on Kibana's workspace. It also carries the
# settings: no install scripts, no peer dependencies, a waiting period for new
# versions, a flat node_modules.
cp -a "../pnpm-workspace.yaml" plugins/search-guard


cd plugins/search-guard

echo -e "\e[0Ksection_start:`date +%s`:plugin_install[collapsed=true]\r\e[0KDoing pnpm install"

pnpm install --frozen-lockfile

echo -e "\e[0Ksection_end:`date +%s`:plugin_install\r\e[0K"

start_section tests "Unit Tests"

# Fill the SWC plugin cache from ONE process before jest starts its parallel
# workers. Without this the unit tests fail every now and then with
# "A jest worker process (pid=...) was terminated by another process:
# signal=SIGBUS".
#
# Since Kibana 9.5.6 and 8.19.24 the jest preset transforms every source file
# with SWC and the @swc/plugin-emotion WASM plugin (it was Babel before). SWC
# compiles that plugin once and caches the result in
# <cwd>/.swc/plugins/<os>_<arch>_<version>/<hash>.wasmer-v7, i.e. in
# plugins/search-guard/.swc, which does not exist yet at this point because the
# plugin dir is recreated on every run. That cache is not safe for several
# processes filling it at once: a worker memory-maps the file to load it, and a
# worker that finished compiling a moment later rewrites the same file in place
# (truncate + write). The truncation invalidates the mapping of the first worker
# and it dies with SIGBUS on its next transform. jest's retryTimes does not
# help, a killed worker is a failed suite and not a failed test.
#
# A single small test with --runInBand is transformed in the jest main process,
# so exactly one process compiles and writes the cache. All workers started
# afterwards find a complete file and only read it. The `jest --clearCache`
# calls below clear jest's own cache only and leave .swc alone.
# On a Kibana tree without the SWC transform this is just one extra test.
start_collapsed_section swc_plugin_cache "Warming up the SWC plugin cache"
../../node_modules/.bin/jest --clearCache
# The test path goes first: --reporters takes a list and would swallow it.
../../node_modules/.bin/jest "public/applications/searchguard/configuration-react/pages/CreateRole/utils/field_names_to_ui_field_names.test.js" \
   --config ./tests/jest.config.js --runInBand --reporters="default"
ls -l .swc/plugins/*/ 2>/dev/null || echo "No .swc plugin cache found (Kibana tree without the SWC jest transform?)"
end_section swc_plugin_cache

export JEST_JUNIT_OUTPUT_FILE=$PROJECT_DIR/junit-server.xml
../../node_modules/.bin/jest --clearCache && ../../node_modules/.bin/jest --testPathIgnorePatterns=server --config ./tests/jest.config.js --reporters="default"
export JEST_JUNIT_OUTPUT_FILE=$PROJECT_DIR/junit-public.xml
../../node_modules/.bin/jest --clearCache && ../../node_modules/.bin/jest --testPathIgnorePatterns=public  --config ./tests/jest.config.js --reporters="default"
end_section tests
rm -rf "node_modules"
start_section build "Building Search Guard Plugin"
start_section plugin_install_prod "Doing pnpm install --prod"
pnpm install --prod --frozen-lockfile
end_section plugin_install_prod
start_section plugin_build "Doing pnpm run build -v $SF_VERSION --skip-archive"

# This was a fix for 8.10.4 but it should not be neccessary for >= 8.11.4
#export NODE_OPTIONS=--openssl-legacy-provider

pnpm run build -v $SF_VERSION --skip-archive

# plugin-helpers only log "Optimizer failure: ..." when webpack cannot compile the
# browser bundle and still exit 0, leaving target/public empty. Such a plugin
# installs fine but has no UI at all (seen with Kibana 9.5.6, which moved
# src/core/public and broke a relative import of it). Fail the build instead of
# publishing a plugin without its bundle.
if [[ ! -s build/kibana/searchguard/target/public/searchguard.plugin.js ]]; then
   echo "ERROR: build/kibana/searchguard/target/public/searchguard.plugin.js is missing: the optimizer failed, see 'Optimizer failure' above"
   exit 1
fi

# plugin-helpers would install the plugin's production dependencies into the
# build dir with `pnpm install --prod --ignore-workspace`. That ignores
# pnpm-workspace.yaml and with it the settings the lockfile was made with, and
# fails with ERR_PNPM_LOCKFILE_CONFIG_MISMATCH. So .kibana-plugin-helpers.json
# keeps skipInstallDependencies=true and we do the install here, with the
# workspace file next to it. plugin-helpers copy package.json and
# pnpm-lock.yaml into the build dir.
start_section plugin_deps "Installing plugin production dependencies into build dir"
cp -a pnpm-workspace.yaml build/kibana/searchguard/
(cd build/kibana/searchguard && pnpm install --prod --frozen-lockfile)
# pnpm's own bookkeeping does not belong in the release zip.
rm -rf build/kibana/searchguard/pnpm-workspace.yaml \
       build/kibana/searchguard/node_modules/.pnpm \
       build/kibana/searchguard/node_modules/.modules.yaml \
       build/kibana/searchguard/node_modules/.pnpm-workspace-state-v1.json
end_section plugin_deps

# Fix only for Kibana 8.7.x
cd build
find ./ -type f -exec $SED -i -e 's#".*core-doc-links-server-internal"#"@kbn/core-doc-links-server-internal"#g' {} \;
find ./ -type f -exec $SED -i -e 's#".*packages/kbn-config-schema"#"@kbn/config-schema"#g' {} \;
find ./ -type f -exec $SED -i -e 's#".*core-saved-objects-migration-server-internal"#"@kbn/core-saved-objects-migration-server-internal"#g' {} \;
find ./ -type f -exec $SED -i -e 's#".*core-http-router-server-internal"#"@kbn/core-http-router-server-internal"#g' {} \;
find ./ -type f -exec $SED -i -e 's#".*core-http-server"#"@kbn/core-http-server"#g' {} \;
cd ..

end_section plugin_build
end_section build
# Move build result from repo dir to the build folder in the project root dir.
cd $PROJECT_DIR
rm -rf build
mv $SF_REPO_DIR/plugins/search-guard/build build
# Remove search-guard dir from repo to have a clean repo for the Gitlab CI cache
rm -rf $SF_REPO_DIR/plugins/search-guard
