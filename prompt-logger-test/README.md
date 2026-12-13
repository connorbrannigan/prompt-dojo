# prompt-logger-test

## Challenge

This project exists to test the project-level prompt logger: a Claude Code hook that saves every prompt, word for word, into the project being worked on.

What it checks:

- Prompts given while on the `prompt-logger-test` branch are saved to `prompts/YYYY-MM-DD.md` in this directory.
- Each prompt is saved exactly as typed, under a `## HH:MM:SS` heading.
- Nothing is written to a `prompts/` directory at the repo root.

## Where the logger lives

The logger is not part of this project. It lives at the repo root and is shared by every project's Claude Code sessions:

| File | Path from this project |
|------|------------------------|
| Hook script | `../.claude/hooks/log_prompt.py` |
| Hook registration | `../.claude/settings.json` |
| Self-check | `../.claude/hooks/test_log_prompt.py` |

This project only holds the logger's output, in `prompts/`.

## How to run

Nothing to run. Work in this project with Claude Code on the `prompt-logger-test` branch, then read `prompts/`.

## Notes

- First live run on 2026-12-13: the hook found this project from the branch name and saved each prompt word for word, typos included.
