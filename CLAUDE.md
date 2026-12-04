# Conventions

- TypeScript, with `tsc` as the only tool: no bundler, linter or test framework. Tests use `node --test`.
- `src/core` has no Node or DOM types. `src/node` and `src/web` are the platform adapters, and replace the reconstruction skill's SDL3 rule.
- Every transcribed function carries its image address in a comment directly above it.
- Mask to 8 or 16 bits wherever the original's width matters.
- `QBASIC.EXE`, `QBASIC.HLP` and anything unpacked from them stay out of git.
- Python tools run with `uv run tools/NAME.py` (pinned in `pyproject.toml`) and reach `dos_emulator` through `tools/qbasic_machine.py`.
