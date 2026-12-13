#!/usr/bin/env python3
"""Self-check for log_prompt.py. Run: python3 .claude/hooks/test_log_prompt.py"""
import json
import shutil
import subprocess
import tempfile
from datetime import date
from pathlib import Path

HOOK = Path(__file__).with_name("log_prompt.py")


def run(root, cwd, prompt):
    r = subprocess.run(
        ["python3", str(root / ".claude/hooks/log_prompt.py")],
        input=json.dumps({"prompt": prompt, "cwd": str(cwd)}),
        capture_output=True, text=True,
    )
    assert r.returncode == 0 and r.stdout == "", (r.returncode, r.stdout)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    (root / ".claude/hooks").mkdir(parents=True)
    shutil.copy(HOOK, root / ".claude/hooks")
    subprocess.run(["git", "init", "-q", "-b", "proj-a", str(root)], check=True)
    for d in ("proj-a", "proj-b/src", "prompts"):
        (root / d).mkdir(parents=True)
    log = f"prompts/{date.today():%Y-%m-%d}.md"

    run(root, root / "proj-b/src", "from cwd\n  *verbatim*")  # cwd wins
    assert "from cwd\n  *verbatim*\n" in (root / "proj-b" / log).read_text()

    run(root, root, "from branch")  # cwd is root: fall back to branch name
    assert "from branch" in (root / "proj-a" / log).read_text()

    subprocess.run(["git", "-C", str(root), "checkout", "-q", "-b", "prompts"], check=True)
    run(root, root, "nowhere")  # branch "prompts" must not hit root/prompts
    subprocess.run(["git", "-C", str(root), "checkout", "-q", "-b", "no-such-dir"], check=True)
    run(root, root, "nowhere")
    subprocess.run(["git", "-C", str(root), "checkout", "-q", "-b", "proj-a/feature-x"], check=True)
    run(root, root, "from sub-branch")  # first branch segment names the project
    assert "from sub-branch" in (root / "proj-a" / log).read_text()
    subprocess.run(["git", "-C", str(root), "checkout", "-q", "-b", "missing/x"], check=True)
    run(root, root, "nowhere")
    assert not any((root / "prompts").iterdir())

print("ok")
