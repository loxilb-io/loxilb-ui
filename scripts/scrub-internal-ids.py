#!/usr/bin/env python3
# Scrub internal development tracking IDs from code comments and log strings for
# the open-source release. Removes ticket/phase/decision identifiers that read as
# unprofessional in a public project, while keeping the surrounding descriptive
# prose and descriptive [EVENT] log tags.
#
# SAFETY MODEL
#   - Dry-run by default; --apply to write; --check to gate (exit 1 if IDs remain).
#   - A multi-state lexer scrubs ONLY comment bodies and string-literal contents:
#       * // and # line comments, /* ... */ block comments
#       * "..." double-quoted and (Python) '...' single-quoted strings
#       * Python triple-quoted strings ("""/''')
#     Code position is never touched. Backtick strings (JS/TS template literals,
#     Go raw strings) and C/Go char literals are treated as OPAQUE (never
#     scrubbed) so template literals / struct tags / URLs stay intact. All
#     string/comment delimiters are preserved, so syntax cannot break.
#   - JS/TS single-quoted strings (test titles included) are scrubbed for
#     every family, like double-quoted ones.
#   - --text reads each line whole, as prose (a commit message, a PR body):
#     no comment or quote lexing, which an apostrophe would make opaque.
#   - A .json path is check-only: every string value is checked, the file is
#     never rewritten, and a file that does not parse fails.
#   - Conservative pattern set: only well-formed ID families. Ambiguous bare
#     numeric forms (e.g. 44-04) are matched ONLY when prefixed by "Phase".
#
# Usage:
#     python3 scripts/scrub-internal-ids.py [PATHS...]         # dry-run
#     python3 scripts/scrub-internal-ids.py --apply [PATHS...]
#     python3 scripts/scrub-internal-ids.py --check [PATHS...]
#     python3 scripts/scrub-internal-ids.py --check --text MESSAGE_FILE

import argparse
import json
import os
import re
import sys

JS_EXTS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")
CODE_EXTS = JS_EXTS + (".go", ".c", ".h", ".py")
SKIP_DIRS = {".git", "vendor", "node_modules", "build", "dist", "coverage", "libbpf", ".codegraph"}

# --- ID token families (well-formed only) -----------------------------------
# Each family consumes its OWN natural numeric/dash/slash tail so a compound
# citation is removed whole and never leaves an orphan fragment (e.g. the "/NN"
# of "FR-NN/NN" or the "-NN/NN" of "D-NN-NN/NN"). Order matters: longer / more
# specific alternatives first. Examples below use NN placeholders on purpose so
# this file stays clean under its own --check gate.
_FAMILY = (
    r"US-ERR\d+|US-\d+[a-z]?|"                            # user stories
    # The IPsec negotiation phases are product terms: "IKE (Phase N)" and
    # "ESP (Phase N)" with their own digit, and "Phase N SA lifetime", pass.
    r"(?!(?<=IKE \()Phase [1]\))(?!(?<=ESP \()Phase [2]\))(?!Phase [12] SA lifetime\b)"
    r"Phase \d+[A-Za-z]?(?:[-/]\d+)*(?: ?M\d+[a-z]?)?|"   # phases: "Phase NN-NN/NN", "Phase NN MN"
    r"D-\d+[a-z]?(?:[-/]\d+[a-z]?)*|"                     # decisions: "D-NN-NN/NN", "D-NN-NN/NN/NNx"
    r"FR-\d+(?:/\d+)*|"                                   # requirements: "FR-NN/NN", "FR-NN/NN/NN"
    r"REQ-M?\d+(?:/\d+)*|FIX-\d+(?:/\d+)*|"               # requirements / fixes: "FIX-NN/NN/NN"
    r"T-\d+(?:[-/]\d+)+(?:-[A-Z]{2,})?|"                  # test ids: "T-NN-NN/NN", "T-NN-NN-ROT"
    r"UI-P\d+-\d+(?:[a-z])?|"                             # internal UI task ids: "UI-PN-NN"
    r"ES-\d{2}|"                                          # evaluation/assessment item codes: "ES-NN"
    r"Q-\d+(?:-[a-z]+)?|"                                 # internal open questions: "Q-N"
    r"Bug [A-Z]|"                                         # bug labels
    r"[A-Z]{1,7}-E2E-[A-Z]?\d+[a-z]?(?:(?:/|\.\.)\d+[a-z]?)*|"  # test-case ids: "XX-E2E-NN..NN", "XX-E2E-RN"
    r"Stage \d+\.\d+[a-z]?|"                              # plan stages, dotted form only: "Stage N.N"
    r"UI-MON-\d+[a-z]?(?:/\d+)*|"                         # UI task ids: "UI-MON-N"
    r"AC-\d+(?:(?:/|\.\.)(?:AC-)?\d+)*|"                  # acceptance ids: "AC-N/N", "AC-N..AC-N"
    r"GW-\d+|"                                           # gateway hand-off ids: "GW-N"
    r"F-[A-Z]{2,}-\d+(?:/\d+)*|"                          # finding ids: "F-AREA-N"
    r"LX-(?:READ|CONTRACT)(?:-\d+)?|"                     # upstream-suite case ids: "LX-<suite>-N"
    r"UC-\d+"                                            # use-case ids: "UC-N"
)
_PLAN_FAMILY = (
    r"U\d+[a-z]?|"                                        # plan units: "UN", "UNx"
    r"SD-\d+"                                             # spec-drift items: "SD-N"
)
_FAMILY = _FAMILY + "|" + _PLAN_FAMILY
# A citation is one family, optionally chained to more via "/" or " / "
# (mixed-family runs like "FR-NN / D-NN-NN / D-NN-NN" or "D-NN/D-NN/D-NN").
ID_TOKEN = re.compile(r"\b(?:%s)(?:\s*/\s*(?:%s))*\b" % (_FAMILY, _FAMILY))

_EMPTY_PARENS = re.compile(r"\(\s*(?:,\s*)*\)")
_EMPTY_BRACKETS = re.compile(r"\[\s*\]")
# separators-only parens left after a whole citation was removed: "( / )", "( - )"
_SEP_ONLY_PARENS = re.compile(r"\(\s*[/\-—,|\s]*\)")
# a lone separator hugging "(" or ")" — spaces REQUIRED so real paths like
# "(/etc/loxilb/certs)" (slash immediately followed by a word) are never touched.
_LEAD_SEP_IN_PAREN = re.compile(r"\(\s+[/\-—|:,]\s+")
_TIGHT_SEP_IN_PAREN = re.compile(r"\(\s*[—|]\s*")
_TAIL_SEP_IN_PAREN = re.compile(r"\s+[/\-—|,]\s*\)")
_LEADING_PUNCT = re.compile(r"^(\s*)[:\-—|,/]\s*")
_LEADING_DOT = re.compile(r"^(\s*)\.\s+")                     # "(citation). text" -> "text"
_LEADING_STAR_PUNCT = re.compile(r"^(\s*\*\s*)[:\-—|,/]\s*")  # block-comment "* : text" leader
_MULTISPACE = re.compile(r"[ \t]{2,}")
_SPACE_BEFORE_PUNCT = re.compile(r"(?<=\S)\s+([:.,;)])")


def _scrub_segment(seg, token=ID_TOKEN):
    """Remove ID tokens from one comment/string segment and tidy the debris."""
    if not token.search(seg):
        return seg
    out = token.sub("", seg)
    out = re.sub(r"\(\s*(?:,\s*)+", "(", out)    # "(, , RFC" / "(, RFC" -> "(RFC"
    out = re.sub(r",(?:\s*,)+", ",", out)        # "a, , b" -> "a, b"
    out = re.sub(r"(?:,\s*)+\)", ")", out)       # "a, , )" -> "a)"
    out = _SEP_ONLY_PARENS.sub("", out)       # "( / )" -> removed
    out = _LEAD_SEP_IN_PAREN.sub("(", out)    # "( / Pitfall" -> "(Pitfall"
    out = _TIGHT_SEP_IN_PAREN.sub("(", out)   # "( — the"    -> "(the"
    out = _TAIL_SEP_IN_PAREN.sub(")", out)    # "x / )"      -> "x)"
    out = _EMPTY_PARENS.sub("", out)
    out = _EMPTY_BRACKETS.sub("", out)
    out = _LEADING_STAR_PUNCT.sub(r"\1", out)  # "* : text" -> "* text" (before space-before-punct)
    out = _LEADING_PUNCT.sub(r"\1", out)       # leading "ID: " / "ID - " / "/: " scaffolding
    out = _LEADING_DOT.sub(r"\1", out)         # leading ". text" left by "(citation)." at comment start
    out = _SPACE_BEFORE_PUNCT.sub(r"\1", out)
    out = _MULTISPACE.sub(" ", out)
    return out


def _scan_quote(line, i, quote):
    """Return the index OF the matching close quote (respecting \\ escapes), or
    -1 if the quote is unterminated on this line. Returning the close index (not
    one-past) lets the caller distinguish 'closed at end-of-line' from
    'unterminated' — conflating them truncated the last char and appended a
    spurious closing quote on prose lines carrying a lone quote."""
    n = len(line)
    j = i + 1
    while j < n:
        if line[j] == "\\":
            j += 2
            continue
        if line[j] == quote:
            return j
        j += 1
    return -1  # unterminated on this line


def _rewrite_line(line, state, lc, js=False):
    """Multi-state lexer. state carries across lines and is one of:
       None, '/*' (block comment), '`' (backtick string, opaque),
       '\"\"\"' or \"'''\" (python triple string).
       Returns (new_line, new_state)."""
    out = []
    n = len(line)
    i = 0

    # --- continue a cross-line state -----------------------------------------
    if state == "/*":
        end = line.find("*/")
        if end == -1:
            return _scrub_segment(line), "/*"
        out.append(_scrub_segment(line[:end])); out.append("*/"); i = end + 2; state = None
    elif state == "`":                       # backtick string: opaque
        end = line.find("`")
        if end == -1:
            return line, "`"
        out.append(line[:end + 1]); i = end + 1; state = None
    elif state in ('"""', "'''"):            # python triple string: scrub body
        end = line.find(state)
        if end == -1:
            return _scrub_segment(line), state
        out.append(_scrub_segment(line[:end])); out.append(state); i = end + 3; state = None

    # --- normal scan ---------------------------------------------------------
    while i < n:
        ch = line[i]
        two = line[i:i + 2]
        three = line[i:i + 3]

        if lc == "#" and three in ('"""', "'''"):      # python triple string
            end = line.find(three, i + 3)
            if end == -1:
                out.append(three); out.append(_scrub_segment(line[i + 3:]))
                return "".join(out), three
            out.append(three); out.append(_scrub_segment(line[i + 3:end])); out.append(three)
            i = end + 3
            continue
        if (lc == "//" and two == "//") or (lc == "#" and ch == "#"):  # line comment
            out.append(lc); out.append(_scrub_segment(line[i + len(lc):]))
            return "".join(out), None
        if lc == "//" and two == "/*":                 # block comment
            end = line.find("*/", i + 2)
            if end == -1:
                out.append("/*"); out.append(_scrub_segment(line[i + 2:]))
                return "".join(out), "/*"
            out.append("/*"); out.append(_scrub_segment(line[i + 2:end])); out.append("*/")
            i = end + 2
            continue
        if lc == "//" and ch == "`":                    # backtick string: opaque
            end = line.find("`", i + 1)
            if end == -1:
                out.append(line[i:]); return "".join(out), "`"
            out.append(line[i:end + 1]); i = end + 1
            continue
        if ch == '"':                                   # double-quoted string
            j = _scan_quote(line, i, '"')
            if j == -1:                                 # unterminated: opaque tail, never corrupt
                out.append(line[i:]); i = n; continue
            out.append('"' + _scrub_segment(line[i + 1:j]) + '"')
            i = j + 1
            continue
        if ch == "'":
            j = _scan_quote(line, i, "'")
            if j == -1:                                 # unterminated: opaque tail, never corrupt
                out.append(line[i:]); i = n; continue
            if lc == "#":                               # python single-quoted string: scrub body
                out.append("'" + _scrub_segment(line[i + 1:j]) + "'")
            elif js:                                    # js/ts single-quoted string: scrub body
                out.append("'" + _scrub_segment(line[i + 1:j]) + "'")
            else:                                       # go/c char literal: opaque
                out.append(line[i:j + 1])
            i = j + 1
            continue
        out.append(ch)
        i += 1
    return "".join(out), None


def iter_files(paths):
    for p in paths:
        if os.path.isfile(p):
            yield p
            continue
        for dp, dns, fns in os.walk(p):
            dns[:] = [d for d in dns if d not in SKIP_DIRS]
            for fn in fns:
                if fn.endswith(CODE_EXTS):
                    yield os.path.join(dp, fn)


def process(path, text=False):
    try:
        with open(path, encoding="utf-8") as fh:
            lines = fh.readlines()
    except (OSError, UnicodeDecodeError):
        return None
    lc = "#" if path.endswith(".py") else "//"
    js = path.endswith(JS_EXTS)
    state = None
    changed, new_lines = [], []
    for idx, line in enumerate(lines):
        nl = line.rstrip("\n")
        if text:
            rewritten = _scrub_segment(nl)
        else:
            rewritten, state = _rewrite_line(nl, state, lc, js)
        if rewritten != nl:
            changed.append((idx + 1, nl, rewritten))
        new_lines.append(rewritten + ("\n" if line.endswith("\n") else ""))
    return changed, "".join(new_lines)


def json_findings(path):
    """(key path, value) of every string value holding an ID token. Raises
    OSError or ValueError when the file cannot be read or parsed."""
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    found = []

    def walk(node, where):
        if isinstance(node, dict):
            for key, value in node.items():
                walk(value, f"{where}.{key}" if where else key)
        elif isinstance(node, list):
            for i, value in enumerate(node):
                walk(value, f"{where}[{i}]")
        elif isinstance(node, str) and ID_TOKEN.search(node):
            found.append((where, node))

    walk(data, "")
    return found


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("paths", nargs="*", default=["."])
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--show", type=int, default=25)
    ap.add_argument("--text", action="store_true", help="read each line whole, as prose")
    args = ap.parse_args()

    total_files = total_changes = json_total = 0
    json_failed = False
    samples = []
    for f in iter_files(args.paths or ["."]):
        if f.endswith(".json"):                     # check-only, never rewritten
            try:
                found = json_findings(f)
            except (OSError, ValueError) as err:
                print(f"{f}: cannot parse JSON: {err}")
                json_failed = True
                continue
            for where, value in found:
                labels = ", ".join(m.group(0) for m in ID_TOKEN.finditer(value))
                print(f"{f}:{where}: internal ID: {labels}: {value.strip()[:80]}")
            json_total += len(found)
            continue
        res = process(f, args.text)
        if not res:
            continue
        changed, content = res
        if args.check:
            for ln, old, _ in changed:
                print(f"{f}:{ln}: internal ID: {old.strip()[:100]}")
            total_changes += len(changed)
            continue
        if changed:
            total_files += 1
            total_changes += len(changed)
            for ln, old, new in changed:
                if len(samples) < args.show:
                    samples.append((os.path.relpath(f), ln, old.strip(), new.strip()))
            if args.apply:
                with open(f, "w", encoding="utf-8") as fh:
                    fh.write(content)

    if args.check:
        total_changes += json_total
        print(f"\nremaining internal IDs: {total_changes}")
        return 1 if total_changes or json_failed else 0

    print(f"--- sample changes ({len(samples)} shown) ---")
    for f, ln, old, new in samples:
        print(f"\n{f}:{ln}\n  -  {old}\n  +  {new}")
    verb = "rewrote" if args.apply else "would rewrite"
    print(f"\nscrub-internal-ids: {verb} {total_changes} line(s) in {total_files} "
          f"file(s). {'APPLIED.' if args.apply else 'DRY-RUN (use --apply).'}")
    if json_total:
        print(f"JSON is never rewritten: edit the {json_total} value(s) listed above by hand.")
    return 1 if json_failed else 0


if __name__ == "__main__":
    sys.exit(main())
