# NOTICE

This repository is a **modified fork** of
[`NousResearch/hermes-agent`](https://github.com/NousResearch/hermes-agent), used as a
personal build channel for the Hermes desktop app.

- Upstream: Hermes Agent, MIT License, Copyright (c) 2025 Nous Research.
  The full upstream license text is preserved verbatim in [`LICENSE`](LICENSE).
- Local modifications: damped wheel scrolling for the desktop transcript
  (`apps/desktop/src/components/assistant-ui/thread/smooth-wheel.ts`,
  `smooth-wheel.test.ts`, and the wiring in `thread/list.tsx`),
  Copyright (c) 2026 AI4tools, released under the same MIT terms.

No credentials, tokens, private keys or personal configuration are published here:
the app's secrets live in the user's own `HERMES_HOME` (`.env`, `auth.json`), never in
this tree. Build artefacts are published separately as release assets.

This fork is not affiliated with or endorsed by Nous Research.
