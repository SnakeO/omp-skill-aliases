import { afterEach, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import skillAliases from "./index";

interface Registered {
	description?: string;
	handler: (args: string) => Promise<void>;
}

const temps: string[] = [];
afterEach(() => {
	for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "skill-aliases-")));
	temps.push(dir);
	return dir;
}

function writeSkill(
	root: string,
	layout: ".claude/skills" | ".agents/plugins",
	plugin: string,
	dir: string,
	frontmatter: string,
	body: string,
): string {
	const skillDir = path.join(root, layout, plugin, "skills", dir);
	fs.mkdirSync(skillDir, { recursive: true });
	fs.writeFileSync(path.join(skillDir, "SKILL.md"), `---\n${frontmatter}\n---\n\n${body}\n`);
	return skillDir;
}

function load(cwd: string) {
	const previous = process.cwd();
	process.chdir(cwd);
	try {
		const commands = new Map<string, Registered>();
		const sent: string[] = [];
		const pi = {
			registerCommand: (name: string, options: Registered) => commands.set(name, options),
			sendUserMessage: async (text: string) => {
				sent.push(text);
			},
		};
		skillAliases(pi as never);
		return { commands, sent };
	} finally {
		process.chdir(previous);
	}
}

test("registers plugin:skill commands and sends the skill body with args and directory", async () => {
	const root = tempDir();
	const skillDir = writeSkill(root, ".claude/skills", "vme", "dashboard", "name: dashboard\ndescription: Run the dashboard", "# Dashboard\nStart it.");
	const { commands, sent } = load(root);

	expect([...commands.keys()]).toEqual(["vme:dashboard"]);
	expect(commands.get("vme:dashboard")?.description).toBe("Run the dashboard");

	await commands.get("vme:dashboard")!.handler("--port 8080");
	expect(sent).toHaveLength(1);
	const message = sent[0]!;
	expect(message).toContain('[IMPORTANT: User invoked the "vme:dashboard" skill; follow its instructions. Full skill below.]');
	expect(message).toContain("# Dashboard\nStart it.");
	expect(message).toContain(`[Skill directory: ${skillDir}]`);
	expect(message).toContain("User: --port 8080");
});

test("same-named skills in different plugins get distinct commands", async () => {
	const root = tempDir();
	writeSkill(root, ".claude/skills", "meridial", "do-assessment-together", "name: do-assessment-together\ndescription: Meridial", "MERIDIAL_BODY");
	writeSkill(root, ".claude/skills", "outlier", "do-assessment-together", "name: do-assessment-together\ndescription: Outlier", "OUTLIER_BODY");
	const { commands, sent } = load(root);

	expect([...commands.keys()].sort()).toEqual(["meridial:do-assessment-together", "outlier:do-assessment-together"]);
	await commands.get("meridial:do-assessment-together")!.handler("");
	await commands.get("outlier:do-assessment-together")!.handler("");
	expect(sent[0]).toContain("MERIDIAL_BODY");
	expect(sent[0]).not.toContain("OUTLIER_BODY");
	expect(sent[1]).toContain("OUTLIER_BODY");
});

test("resolves plugin-root placeholders and unquotes frontmatter fields", async () => {
	const root = tempDir();
	writeSkill(
		root,
		".claude/skills",
		"mercor",
		"dawn-review",
		`name: "dawn-review"\ndescription: 'Review "Dawn" tasks'`,
		"Run ${CLAUDE_PLUGIN_ROOT}/scripts/a.sh then ${OMP_PLUGIN_ROOT}/b.sh",
	);
	const { commands, sent } = load(root);
	const pluginRoot = path.join(root, ".claude/skills", "mercor");

	expect(commands.get("mercor:dawn-review")?.description).toBe('Review "Dawn" tasks');
	await commands.get("mercor:dawn-review")!.handler("SLUG-1");
	expect(sent[0]).toContain(`Run ${pluginRoot}/scripts/a.sh then ${pluginRoot}/b.sh`);
	expect(sent[0]).toContain("User: SLUG-1");
});

test("falls back to the directory name and walks up from a nested cwd", async () => {
	const root = tempDir();
	const nested = path.join(root, "packages", "app", "src");
	fs.mkdirSync(nested, { recursive: true });
	writeSkill(root, ".claude/skills", "code-guide", "with-voice", "description: Talk while coding", "BODY");
	const { commands } = load(nested);

	expect([...commands.keys()]).toEqual(["code-guide:with-voice"]);
});

test("container with .claude/skills wins over .agents/plugins when both exist", () => {
	const root = tempDir();
	writeSkill(root, ".claude/skills", "vme", "dashboard", "name: dashboard\ndescription: Claude copy", "A");
	writeSkill(root, ".agents/plugins", "vme", "dashboard", "name: dashboard\ndescription: Agents copy", "B");
	const { commands } = load(root);

	expect(commands.get("vme:dashboard")?.description).toBe("Claude copy");
});

test("uses .agents/plugins when there is no .claude/skills directory", () => {
	const root = tempDir();
	writeSkill(root, ".agents/plugins", "outlier", "start-timer", "name: start-timer\ndescription: Start it", "BODY");
	const { commands } = load(root);

	expect([...commands.keys()]).toEqual(["outlier:start-timer"]);
});

test("ignores flat skills, missing SKILL.md files and hidden plugin folders", () => {
	const root = tempDir();
	fs.mkdirSync(path.join(root, ".claude/skills/interview"), { recursive: true });
	fs.writeFileSync(path.join(root, ".claude/skills/interview/SKILL.md"), "---\nname: interview\ndescription: Flat\n---\nBODY");
	fs.mkdirSync(path.join(root, ".claude/skills/vme/skills/empty"), { recursive: true });
	writeSkill(root, ".claude/skills", ".hidden", "x", "name: x\ndescription: hidden", "BODY");
	const { commands } = load(root);

	expect(commands.size).toBe(0);
});

test("does nothing when no skills directory is found", () => {
	const root = tempDir();
	const previousHome = process.env.HOME;
	process.env.HOME = root;
	try {
		const { commands } = load(root);
		expect(commands.size).toBe(0);
	} finally {
		process.env.HOME = previousHome;
	}
});
