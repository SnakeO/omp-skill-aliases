# omp-skill-aliases

An [omp](https://github.com/can1357/oh-my-pi) extension that exposes a repo's
Claude-format plugin skills as **`/plugin:skill`** slash commands — the same
`plugin:skill` names you use in Claude Code.

omp already discovers the skills, but names them by their frontmatter `name`
and only adds a namespace when two plugins share a name (`/skill:<name>`). This
extension registers one command per skill as `plugin:skill`, so every skill has
a stable, unambiguous name.

## What it registers

For each plugin folder in the repo's `.claude/skills/<plugin>/skills/<skill>/SKILL.md`
(or `.agents/plugins/<plugin>/skills/<skill>/SKILL.md` when there is no
`.claude/skills`), it registers a `/<plugin>:<skill>` slash command.

- The command description comes from the skill's frontmatter `description`.
- Invoking it reads the SKILL.md fresh, substitutes `${CLAUDE_PLUGIN_ROOT}` /
  `${OMP_PLUGIN_ROOT}` with the plugin directory, and sends the skill body in
  omp's `User invoked the "<plugin>:<skill>" skill` prompt format.
- Arguments after the command become the `User: <args>` line, like omp's own
  `/skill:` commands.
- The repo root is found by walking up from the current directory, so it works
  from the repo root or any subfolder.

Nothing is written to `~/.omp/agent/commands`; the commands exist only at
runtime, one registration per skill, from a single extension file.

## Install

```sh
git clone https://github.com/SnakeO/omp-skill-aliases ~/.omp/agent/extensions/skill-aliases
```

Restart omp (extensions load at startup; `/reload` does not pick up new
extension modules). The commands appear in the `/` picker and can be typed
directly.

Alternatively drop `index.ts` into a project's `.omp/extensions/skill-aliases/`
to scope the commands to that repo.

## How it works

`index.ts` walks up from `process.cwd()` to `.claude/skills` (or
`.agents/plugins`), scans every `<plugin>/skills/*/SKILL.md`, parses the small
YAML frontmatter (`name`, `description`) and calls `pi.registerCommand` for
each `plugin:name`. The handler renders the prompt and calls
`pi.sendUserMessage`. It only uses the extension API (`registerCommand`,
`sendUserMessage`) and the Node standard library — no dependencies.

## Tests

```sh
bun test index.test.ts
```

Covers command naming, collision handling (same-named skills in different
plugins), quoted frontmatter, plugin-root placeholders, walking up from nested
directories, `.agents/plugins` fallback, and ignoring flat or incomplete skills.

## License

MIT
