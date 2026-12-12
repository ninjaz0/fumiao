"""Check the frozen Git inventory and the audit's current source anchors."""
from collections import Counter
import csv
from functools import cache
from pathlib import Path
import re
import subprocess
import sys

BASELINE = "ae8dda029c539c56add8c52efa367b45ac9865fc"
FIX_SUBJECT = re.compile(r"\bfix(?:es|ed)?\b|SWF\(bug\)|修复", re.IGNORECASE)
REPO = Path(__file__).resolve().parents[2]
AUDIT = Path(__file__).with_name("commit-behaviors.tsv")
FIELDS = ["commit", "selection", "coverage", "fix_scope", "behavior and gaps", "current evidence"]
SELECTIONS = ("fix-title", "additional", "diff", "merge")
LEVELS = ("quantified", "example", "retired", "unresolved")


def git(*args):
    return subprocess.check_output(["git", "-C", REPO, *args], text=True)


@cache
def test_source(path):
    source = REPO / "tests" / path
    if not source.is_relative_to(REPO / "tests") or ".." in source.parts:
        return ""
    return source.read_text(encoding="utf-8") if source.is_file() else ""


def main():
    history = dict(
        line.split("\t", 1)
        for line in git("log", "--no-merges", "--format=%H%x09%s", BASELINE).splitlines()
    )
    merges = set(git("rev-list", "--merges", BASELINE).splitlines())
    candidates = {sha for sha, subject in history.items() if FIX_SUBJECT.search(subject)}
    reachable = history.keys() | merges
    with AUDIT.open(encoding="utf-8", newline="") as audit:
        table = csv.DictReader(audit, delimiter="\t", quoting=csv.QUOTE_NONE)
        if table.fieldnames != FIELDS:
            print(f"{AUDIT.name}: invalid header", file=sys.stderr)
            return 1
        rows = list(table)

    errors = []
    seen = set()
    counts = Counter()
    multiple = Counter()
    for number, row in enumerate(rows, start=2):
        if None in row or None in row.values():
            errors.append(f"{AUDIT.name}:{number}: wrong field count")
            continue
        sha = row["commit"]
        selection = row["selection"]
        coverage = row["coverage"]
        scope = row["fix_scope"]
        if sha in seen or sha not in reachable:
            errors.append(f"{sha}: duplicate or outside the baseline's history")
        seen.add(sha)
        if sha in merges:
            expected = {"merge"}
        elif sha in candidates:
            expected = {"fix-title"}
        else:
            expected = {"additional", "diff"}
        if selection not in expected:
            errors.append(f"{sha}: incorrect selection")
        if scope not in {"single", "multi"} or not row["behavior and gaps"].strip():
            errors.append(f"{sha}: missing scope or behavior")
        counts[selection, coverage] += 1
        multiple[selection] += scope == "multi"

        evidence = row["current evidence"]
        links = [] if evidence == "-" else evidence.split(" | ")
        anchors = [link for link in links if not link.startswith("git:")]
        retirements = [link[4:] for link in links if link.startswith("git:")]
        if coverage == "retired":
            valid = bool(retirements) and not anchors
        elif coverage == "unresolved":
            valid = not links
        else:
            valid = coverage in {"quantified", "example"} and bool(anchors)
        if not valid:
            errors.append(f"{sha}: invalid evidence for {coverage}")

        for link in anchors:
            path, _, anchor = link.partition("#")
            if not anchor or anchor not in test_source(path):
                errors.append(f"{sha[:8]}: missing test anchor {link}")
        for prefix in retirements:
            if len(prefix) < 8 or sum(commit.startswith(prefix) for commit in reachable) != 1:
                errors.append(f"{sha[:8]}: invalid retirement reference {prefix}")

    errors.extend(f"{sha}: missing fix-title commit" for sha in sorted(candidates - seen))
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1

    print(f"{len(history)} non-merge commits, {len(candidates)} fix-title candidates, {len(merges)} merges")
    print("selection\taudited\tquantified\texample\tretired\tunresolved\tmulti")
    for selection in SELECTIONS:
        values = [counts[selection, level] for level in LEVELS]
        print(selection, sum(values), *values, multiple[selection], sep="\t")
    print(f"{len(history.keys() - seen)} non-merge commits without a fix row")
    print(f"{len(merges - seen)} merges without a merge-only fix row")
    return 0


if __name__ == "__main__":
    sys.exit(main())
