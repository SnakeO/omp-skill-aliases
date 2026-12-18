import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const CLAUDE_PLUGIN_ROOT = "$" + "{CLAUDE_PLUGIN_ROOT}";
const OMP_PLUGIN_ROOT = "$" + "{OMP_PLUGIN_ROOT}";

interface PluginSkill {
	command: string;
	plugin: string;
	name: string;
	description: string;
	file: string;
	dir: string;
	pluginRoot: string;
}

function unquote(raw: string): string {
	const value = raw.trim();
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		return value.slice(1, -1).replace(/\\(["\\])/g, "$1");
	}
	if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
		return value.slice(1, -1).replace(/''/g, "'");
	}
	return value;
}

function splitFrontmatter(text: string): { data: Record<string, string>; body: string } {
	const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	if (!match) return { data: {}, body: text };
	const data: Record<string, string> = {};
	for (const line of match[1]!.split(/\r?\n/)) {
		const field = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
		if (field) data[field[1]!] = unquote(field[2] ?? "");
	}
	return { data, body: text.slice(match[0].length) };
}

function isDirectory(entry: fs.Dirent, parent: string): boolean {
	if (entry.isDirectory()) return true;
	if (!entry.isSymbolicLink()) return false;
	try {
		return fs.statSync(path.join(parent, entry.name)).isDirectory();
	} catch {
		return false;
	}
}

/** Walk up from `start` to the repo root that holds the plugin skills. */
function findSkillsRoot(start: string): string | undefined {
	let dir = path.resolve(start);
	for (;;) {
		if (fs.existsSync(path.join(dir, ".claude", "skills"))) return path.join(dir, ".claude", "skills");
		if (fs.existsSync(path.join(dir, ".agents", "plugins"))) return path.join(dir, ".agents", "plugins");
		const parent = path.dirname(dir);
		if (parent === dir) return undefined;
		dir = parent;
	}
}

function discoverSkills(root: string): PluginSkill[] {
	const found: PluginSkill[] = [];
	const registered = new Set<string>();
	let plugins: fs.Dirent[];
	try {
		plugins = fs.readdirSync(root, { withFileTypes: true });
	} catch {
		return found;
	}
	for (const entry of plugins) {
		if (entry.name.startsWith(".") || !isDirectory(entry, root)) continue;
		const pluginRoot = path.join(root, entry.name);
		const skillsDir = path.join(pluginRoot, "skills");
		if (!fs.existsSync(skillsDir)) continue;
		let dirs: fs.Dirent[];
		try {
			dirs = fs.readdirSync(skillsDir, { withFileTypes: true });
		} catch {
			continue;
		}
		for (const skillEntry of dirs) {
			if (skillEntry.name.startsWith(".") || !isDirectory(skillEntry, skillsDir)) continue;
			const dir = path.join(skillsDir, skillEntry.name);
			const file = path.join(dir, "SKILL.md");
			let text: string;
			try {
				text = fs.readFileSync(file, "utf8");
			} catch {
				continue;
			}
			const { data } = splitFrontmatter(text);
			const name = data.name || skillEntry.name;
			const plugin = entry.name;
			const command = `${plugin}:${name}`;
			if (registered.has(command)) continue;
			registered.add(command);
			found.push({
				command,
				plugin,
				name,
				description: data.description || name,
				file,
				dir,
				pluginRoot,
			});
		}
	}
	return found;
}

function buildMessage(skill: PluginSkill, args: string): string {
	const { body } = splitFrontmatter(fs.readFileSync(skill.file, "utf8"));
	const resolved = body
		.trim()
		.replaceAll(CLAUDE_PLUGIN_ROOT, skill.pluginRoot)
		.replaceAll(OMP_PLUGIN_ROOT, skill.pluginRoot);
	const userArgs = args.trim();
	const lines = [
		`[IMPORTANT: User invoked the "${skill.command}" skill; follow its instructions. Full skill below.]`,
		"",
		resolved,
		"",
		"---",
		"",
		`[Skill directory: ${skill.dir}]`,
		"Resolve relative paths in this skill (e.g. `scripts/foo.js`, `templates/config.yaml`) against this absolute directory; read referenced assets and templates; run scripts with the terminal tool when skill instructions call for it.",
	];
	if (userArgs) lines.push("", `User: ${userArgs}`);
	lines.push("", "---");
	return lines.join("\n");
}

export default function skillAliases(pi: ExtensionAPI): void {
	const root = findSkillsRoot(process.cwd());
	if (!root) return;
	for (const skill of discoverSkills(root)) {
		pi.registerCommand(skill.command, {
			description: skill.description,
			handler: async (args: string) => {
				await pi.sendUserMessage(buildMessage(skill, args));
			},
		});
	}
}
