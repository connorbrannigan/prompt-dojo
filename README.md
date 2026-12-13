# prompt-dojo

![Prompt Dojo Logo](./logo.png)

A place to keep projects built from **prompt challenges**: each project starts from a set of given requirements and is built from scratch with AI.

The repo works like a monorepo. Every project lives in its own top-level directory and stands alone, with its own dependencies, tooling and README.

## Layout

```
prompt-dojo/
├── README.md            # this file
├── .claude/             # Claude Code settings and the prompt logger hook
├── <project-a>/
│   ├── README.md        # the challenge requirements, and how to run the project
│   ├── prompts/         # prompt log, one file per day (written by the hook)
│   └── ...              # the project's source
└── <project-b>/
    └── ...
```

## Adding a project

1. Create a new directory at the repo root, named after the challenge (kebab-case, e.g. `todo-cli`).
2. Add a `README.md` in that directory with:
   - **Challenge:** the requirements as given
   - **How to run:** setup and run steps
   - **Notes:** anything worth remembering (approach, tools or models used, what went well or badly)
3. Create a git branch named after the directory, either exactly (e.g. `todo-cli`) or as its first segment (e.g. `todo-cli/main`, `todo-cli/add-tasks`), so the prompt logger can find the project.
4. Build the project inside that directory only. Projects do not share code.

## Prompt log

A Claude Code hook (`.claude/hooks/log_prompt.py`) saves every prompt given to Claude, word for word, into the project being worked on, so you can look back later at how each project was built.

- Prompts go to `<project>/prompts/YYYY-MM-DD.md`, one file per day, each under a `## HH:MM:SS` timestamp.
- The project is the directory Claude Code is running in or, when it runs from the repo root, the directory named by the current git branch (the whole name, or the part before the first `/`).
- If neither matches a project directory, the prompt is not saved. The logger never writes to the repo root.

Check the logger with `python3 .claude/hooks/test_log_prompt.py`.
