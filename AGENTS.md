# AGENTS.md

Guidance for AI agents working in this repo.

## Each project stands alone

This repo holds independent projects, one per top-level directory. Treat each project directory as if it were its own repository.

- **No shared tooling.** Put no build config, package manifest, lockfile, linter, formatter, CI config or scripts at the repo root that projects depend on. Each project owns all of its own tooling.
- **No shared code.** Never import, reference or symlink files from another project or from the root. If two projects need the same thing, each gets its own copy.
- **Stay in scope.** When working on a project, create and change files only inside that project's directory. Leave other projects and the root untouched unless the user asks otherwise.
- **Self-contained setup.** Each project must install, build, test and run from inside its own directory, using only what that directory contains.
- **Own README.** Every project has a `README.md` with the challenge requirements, how to run it, and notes (see the root `README.md`).

The only files at the repo root are `README.md`, `AGENTS.md`, `CLAUDE.md`, `logo.png`, the `.claude/` directory (Claude Code settings and hooks for the whole repo) and repo-wide git files such as `.gitignore`.
