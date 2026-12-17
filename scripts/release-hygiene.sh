#!/usr/bin/env bash
#
# release-hygiene.sh — repeatable hygiene gate for the public repository.
#
# Fails non-zero on any finding. Run locally before pushing and in CI on
# every PR. Checks the *committed* tree (HEAD) and the commit range being
# published, not the working tree.
#
# Usage:
#   scripts/release-hygiene.sh [--base <ref>] [--skip-gitleaks]
#
#   --base <ref>      history range to audit is <ref>..HEAD
#                     (default: upstream merge-base, i.e. commits unique to
#                     this repository; falls back to full history)
#   --skip-gitleaks   skip the gitleaks secret scan (e.g. when the binary
#                     is unavailable in a restricted CI job)
set -u

BASE=""
SKIP_GITLEAKS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="$2"; shift 2 ;;
    --skip-gitleaks) SKIP_GITLEAKS=1; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

FAIL=0
fail() { FAIL=1; printf 'FAIL: %s\n' "$1"; }
pass() { printf 'ok:   %s\n' "$1"; }

# Resolve the history range to audit.
if [ -z "$BASE" ]; then
  for cand in upstream/main origin/main; do
    if git rev-parse -q --verify "$cand" >/dev/null 2>&1; then
      BASE=$(git merge-base "$cand" HEAD 2>/dev/null) && break
    fi
  done
fi
# A base that does not name a commit would make every range check below read
# nothing and pass, so it ends the run.
if [ -n "$BASE" ] && ! git rev-parse -q --verify "$BASE^{commit}" >/dev/null 2>&1; then
  printf "FAIL: base '%s' does not resolve to a commit; nothing was checked\n" "$BASE"
  exit 2
fi
RANGE=${BASE:+$BASE..}HEAD

# 1. AI attribution / internal process jargon in commit messages ---------------
if git log --format='%an %ae %B' "$RANGE" 2>/dev/null \
     | grep -qiE 'claude|anthropic|copilot|openai codex|co-authored-by:.*(bot|ai)'; then
  fail "AI attribution found in commit messages ($RANGE)"
else
  pass "commit messages clean ($RANGE)"
fi
# The same range must carry no internal development IDs: commit messages are
# published text. --text reads them as prose, line by line.
if command -v python3 >/dev/null 2>&1; then
  if ! msgfile=$(mktemp); then
    fail "commit-message ID check: mktemp failed"
  elif ! git log --format=%B "$RANGE" > "$msgfile"; then
    fail "commit-message ID check: git log $RANGE failed"
  elif msgout=$(python3 "$(dirname "$0")/scrub-internal-ids.py" --check --text "$msgfile"); then
    pass "no internal development IDs in commit messages ($RANGE)"
  else
    fail "internal development tracking IDs in commit messages ($RANGE; fix: state the condition the label stands for):"
    printf '%s\n' "$msgout" | grep -E 'internal ID:' | head -10
  fi
  [ -n "${msgfile:-}" ] && rm -f "$msgfile"
else
  echo "skip: commit-message ID check (python3 unavailable)"
fi

# 2. AI tooling artifacts tracked ---------------------------------------------
if git ls-files | grep -qE '(^|/)(CLAUDE\.md|AGENTS\.md|GEMINI\.md|\.mcp\.json)$|(^|/)(\.claude|claudedocs|\.planning|\.serena|claude-agents)/'; then
  fail "AI tooling artifacts are tracked"
else
  pass "no AI tooling artifacts tracked"
fi

# 3. Internal hosts / infrastructure identifiers ------------------------------
# (.gitignore and this script are allowlisted: they name the patterns
# themselves. The instance-id regex requires a non-word char before "i-" so
# public AMI ids such as ami-0cca... do not match.)
HOSTS_RE='kv-loxilb|kv-client|elice|(^|[^a-z])i-0[0-9a-f]{8,}'
if git grep -Iqn -E "$HOSTS_RE" HEAD -- \
     ':(exclude).gitignore' ':(exclude)scripts/release-hygiene.sh' 2>/dev/null; then
  fail "internal host/infrastructure identifiers in tracked files:"
  git grep -In -E "$HOSTS_RE" HEAD -- \
     ':(exclude).gitignore' ':(exclude)scripts/release-hygiene.sh' | head -20
else
  pass "no internal host identifiers"
fi

# 4. Personal identifiers (home directories, personal paths) ------------------
if git grep -Iqn -E '/Users/[a-z]+|/home/(kong|gongseoghwan)' HEAD 2>/dev/null; then
  fail "personal paths in tracked files:"
  git grep -In -E '/Users/[a-z]+|/home/(kong|gongseoghwan)' HEAD | head -20
else
  pass "no personal paths"
fi

# 4b. Personal container registry namespaces ----------------------------------
# Deployment manifests must reference the org's published image, never a
# maintainer's personal Docker Hub namespace — a k8s manifest shipped with one
# for a long time, pointing every reader at an image the project does not
# control or scan.
REGISTRY_RE='(^|[^a-z0-9_.-])kongseokhwan/'
if git grep -Iqn -E "$REGISTRY_RE" HEAD -- ':(exclude)scripts/release-hygiene.sh' 2>/dev/null; then
  fail "personal container registry namespace in tracked files:"
  git grep -In -E "$REGISTRY_RE" HEAD -- ':(exclude)scripts/release-hygiene.sh' | head -20
else
  pass "no personal registry namespaces"
fi

# 5. Links into docs/internal/ from tracked files -----------------------------
# .gitignore, .dockerignore, .gitleaks.toml and this script legitimately *name*
# the docs/internal/ path (to exclude it); they are allowlisted so only real
# content links into the gitignored internal docs are flagged.
DOCS_INTERNAL_EXCLUDES=(
  ':(exclude).gitignore' ':(exclude).dockerignore'
  ':(exclude).gitleaks.toml' ':(exclude)scripts/release-hygiene.sh'
)
if git grep -Iqn 'docs/internal/' HEAD -- "${DOCS_INTERNAL_EXCLUDES[@]}" 2>/dev/null; then
  fail "tracked files link into docs/internal/:"
  git grep -In 'docs/internal/' HEAD -- "${DOCS_INTERNAL_EXCLUDES[@]}" | head -20
else
  pass "no docs/internal references"
fi

# 6. Private key material (belt-and-braces on top of gitleaks) ----------------
# e2e/helpers/ipsec-pem.ts is allowlisted: it holds a disposable self-signed
# key pair generated only for the IPsec e2e specs (throwaway testbed cert store,
# swept after each run) — the same fixture is allowlisted in .gitleaks.toml.
PRIVKEY_EXCLUDES=( ':(exclude)e2e/helpers/ipsec-pem.ts' )
if git grep -Iqn -E 'BEGIN ((RSA|EC|OPENSSH) )?PRIVATE KEY' HEAD -- "${PRIVKEY_EXCLUDES[@]}" 2>/dev/null; then
  fail "private key material in tracked files:"
  git grep -In -E 'BEGIN ((RSA|EC|OPENSSH) )?PRIVATE KEY' HEAD -- "${PRIVKEY_EXCLUDES[@]}" | head -10
else
  pass "no private key material"
fi

# 7. Secrets — gitleaks over the published history ----------------------------
if [ "$SKIP_GITLEAKS" = 1 ]; then
  echo "skip: gitleaks (--skip-gitleaks)"
elif command -v gitleaks >/dev/null 2>&1; then
  if [ -n "$BASE" ]; then LOGOPTS="$BASE..HEAD"; else LOGOPTS="--all"; fi
  if gitleaks detect --source . --log-opts="$LOGOPTS" --no-banner --redact -v >/dev/null 2>&1; then
    pass "gitleaks clean ($LOGOPTS)"
  else
    fail "gitleaks found candidate secrets — run: gitleaks detect --source . --log-opts=\"$LOGOPTS\" --redact -v"
  fi
else
  fail "gitleaks not installed (use --skip-gitleaks to bypass locally)"
fi

# 8. Internal development tracking IDs in comments/log strings ----------------
# Ticket, phase, task and assessment-item tags read as unprofessional in a
# public repo and mean nothing to a reader outside the project.
# scrub-internal-ids.py is comment/string-aware, so code identifiers (e.g.
# TestPhase4) are ignored. The hand-kept contract-gap record is published text
# too: every string value of api-spec/KNOWN_CONTRACT_GAPS.json is checked.
# Tracked Markdown and workflow files are read whole, line by line, as prose
# (--text); the vendored specs under api-spec/ are not.
#
# Only TRACKED files are scanned. This gate is about what gets published, and
# an untracked working-tree directory is not published — scanning "." instead
# would fail on a maintainer's gitignored notes while passing in CI, which is
# the wrong way round for a gate people are meant to trust.
if command -v python3 >/dev/null 2>&1; then
  SCRUB_FILES=$(git ls-files -- '*.ts' '*.tsx' '*.js' '*.jsx' '*.mjs' '*.cjs' '*.go' '*.c' '*.h' '*.py' \
    'api-spec/KNOWN_CONTRACT_GAPS.json' 2>/dev/null)
  if [ -z "$SCRUB_FILES" ]; then
    echo "skip: internal-ID check (no tracked source files)"
  elif idout=$(printf '%s\n' "$SCRUB_FILES" | xargs python3 "$(dirname "$0")/scrub-internal-ids.py" --check); then
    pass "no internal development IDs in comments/strings"
  else
    fail "internal development tracking IDs in comments/strings (fix: state the condition the label stands for; scripts/scrub-internal-ids.py --apply <files> rewrites code files, JSON values are edited by hand):"
    printf '%s\n' "$idout" | grep -E 'internal ID:|cannot parse JSON' | head -10
  fi
  DOC_FILES=$(git ls-files -- '*.md' ':(glob).github/**/*.yml' ':(exclude)api-spec/**' 2>/dev/null)
  if [ -z "$DOC_FILES" ]; then
    echo "skip: internal-ID check of documents (no tracked Markdown or workflow files)"
  elif docout=$(printf '%s\n' "$DOC_FILES" | xargs python3 "$(dirname "$0")/scrub-internal-ids.py" --check --text); then
    pass "no internal development IDs in documents and workflows"
  else
    fail "internal development tracking IDs in documents or workflows (fix: state the condition the label stands for):"
    printf '%s\n' "$docout" | grep -E 'internal ID:' | head -10
  fi
else
  echo "skip: internal-ID check (python3 unavailable)"
fi

# 9. Release version is single-sourced ----------------------------------------
# package.json's `version` is what the login page shows, what the image's OCI
# label carries, and what release.yml checks the git tag against. The lockfile
# carries its own copy, which npm rewrites on install — if the two disagree, a
# release ships a UI reporting one number and a package claiming another.
if command -v node >/dev/null 2>&1; then
  pkg_v=$(node -p "require('./package.json').version")
  lock_v=$(node -p "require('./package-lock.json').version")
  lock_pkg_v=$(node -p "require('./package-lock.json').packages[''].version")
  if [ "$pkg_v" = "$lock_v" ] && [ "$pkg_v" = "$lock_pkg_v" ]; then
    pass "version single-sourced (${pkg_v})"
  else
    fail "version drift: package.json=${pkg_v} package-lock.json=${lock_v}/${lock_pkg_v}"
  fi
else
  echo "skip: version check (node unavailable)"
fi

exit $FAIL
