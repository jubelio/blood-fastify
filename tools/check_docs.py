#!/usr/bin/env python3
"""Check that Blood snippets in the docs match tested source.

Every ```blood block must follow a marker line:
  <!-- source: PATH#NAME -->      equals the region between `// docs:start NAME`
                                  and `// docs:end NAME` in PATH
  <!-- source: none (REASON) -->  not checked: a signature list or a wrong example
Common indentation is ignored. Run from anywhere; exits 1 on any problem.
"""
import re
import sys
import textwrap
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ["README.md", "docs.md", "examples/README.md"]
MARKER = re.compile(r"<!-- source: (?:none \((?P<reason>.+)\)|(?P<path>[^#\s]+)#(?P<name>[\w-]+)) -->$")


def region(path, name):
    """The text of one region, or an error message."""
    file = ROOT / path
    if not file.is_file():
        return None, f"{path} does not exist"
    lines = file.read_text().splitlines()
    starts = [i for i, l in enumerate(lines) if l.strip() == f"// docs:start {name}"]
    ends = [i for i, l in enumerate(lines) if l.strip() == f"// docs:end {name}"]
    if len(starts) != 1 or len(ends) != 1 or ends[0] < starts[0]:
        return None, f"{path} needs exactly one region named {name}"
    return normal(lines[starts[0] + 1 : ends[0]]), None


def normal(lines):
    return textwrap.dedent("\n".join(l.rstrip() for l in lines)).strip("\n")


def check(doc):
    lines = (ROOT / doc).read_text().splitlines()
    problems, checked, i = [], 0, 0
    while i < len(lines):
        if not lines[i].startswith("```"):
            i += 1
            continue
        start = i
        i += 1
        while i < len(lines) and lines[i].rstrip() != "```":
            i += 1
        if i == len(lines):
            problems.append(f"{doc}:{start + 1}: block is never closed")
            break
        block = lines[start + 1 : i]
        i += 1
        if lines[start].strip() != "```blood":
            continue
        checked += 1
        marker = MARKER.match(lines[start - 1].strip()) if start else None
        if not marker:
            problems.append(f"{doc}:{start + 1}: blood block has no source marker on the line above")
        elif not marker["reason"]:
            want, error = region(marker["path"], marker["name"])
            if error:
                problems.append(f"{doc}:{start + 1}: {error}")
            elif want != normal(block):
                problems.append(f"{doc}:{start + 1}: differs from {marker['path']}#{marker['name']}")
    return checked, problems


def main():
    total, problems = 0, []
    for doc in DOCS:
        checked, found = check(doc)
        total += checked
        problems += found
    print("\n".join(problems) if problems else f"ok: {total} blood blocks checked")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
