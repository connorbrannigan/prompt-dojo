#!/usr/bin/env python3
"""UserPromptSubmit hook: append the prompt verbatim to <project>/prompts/YYYY-MM-DD.md.

The project is a direct subdirectory of the repo root, found from:
  1. the session's cwd, if it is inside a project directory, else
  2. the current git branch, if a project directory has the same name as the branch
     or its first segment (feature branches: <project>/<feature>).
If neither matches, nothing is written. Never writes to the repo root.
Prints nothing to stdout and always exits 0, so it never blocks a prompt.
"""
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]  # <root>/.claude/hooks/log_prompt.py


def project_dir(cwd):
    candidates = []
    try:
        rel = Path(cwd).resolve().relative_to(ROOT)
        if rel.parts:
            candidates.append(rel.parts[0])
    except ValueError:
        pass
    branch = subprocess.run(
        ["git", "-C", str(ROOT), "branch", "--show-current"],
        capture_output=True, text=True,
    ).stdout.strip()
    candidates.append(branch.split("/")[0])
    for name in candidates:
        # A project is a visible top-level dir; "prompts" is refused so root/prompts is never used.
        if not name or "/" in name or name.startswith(".") or name == "prompts":
            continue
        path = (ROOT / name).resolve()
        if path.is_dir() and path.parent == ROOT:
            return path
    return None


def main():
    data = json.load(sys.stdin)
    project = project_dir(data.get("cwd") or os.getcwd())
    if project is None:
        return
    now = datetime.now()
    out_dir = project / "prompts"
    out_dir.mkdir(exist_ok=True)
    with open(out_dir / f"{now:%Y-%m-%d}.md", "a", encoding="utf-8") as f:
        f.write(f"## {now:%H:%M:%S}\n\n{data['prompt']}\n\n")


if __name__ == "__main__":
    sys.stdout = open(os.devnull, "w")  # stdout of this hook is injected into Claude's context
    try:
        main()
    except Exception:
        pass
    sys.exit(0)
