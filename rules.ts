/**
 * Auto mode rules engine. The rules live in pi-auto-mode-rules.json.
 *
 *   tier 0  deny secrets, protected paths and dangerous commands
 *   tier 1  allow reads, read-only shell and project code runs
 *   tier 2  allow project edits and local workspace commands
 *   tier 3  escalate the rest to the classifier (3a fast, 3b reasoning) or the user
 *
 * A rule says `then`: allow | 3a | 3b | ask | deny, or "run" for project code.
 * "run" is allowed while no file is unchecked. Edits and writes mark files unchecked;
 * a run with unchecked files goes to 3a with their diff, or to 3b if the diff is too large.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export type Decision = "allow" | "3a" | "3b" | "ask" | "deny";
export type Verdict = { then: Decision; why: string; run?: boolean };
type RuleSpec = { match: string | string[]; then: Decision | "run"; why: string };
type Rule = { match: RegExp[]; then: Decision | "run"; why: string };
export type Rules = ReturnType<typeof loadRules>;

const ORDER: Decision[] = ["allow", "3a", "3b", "ask", "deny"];

// Allow rules matching any of these would hand out arbitrary code execution, so they are dropped.
const CODE_EXECUTION_SAMPLES = ["sh", "bash -c x", "sh -c x", "python x.py", "python3 -c x", "node x.js", "node -e x", "ruby -e x", "perl -e x", "npx x", "npm exec x", "bunx x", "deno run x.ts", "uv run x", "cargo run", "go run x.go"];

export function loadRules(file: string) {
	const json = JSON.parse(readFileSync(file, "utf8"));
	const dropped: string[] = [];
	const rules = (specs: RuleSpec[] = [], flags = ""): Rule[] =>
		specs.map((spec) => ({
			...spec,
			match: [spec.match].flat().map((source) => new RegExp(source, flags)).filter((re) => {
				const unsafe = spec.then === "allow" && CODE_EXECUTION_SAMPLES.some((sample) => re.test(sample));
				if (unsafe) dropped.push(re.source);
				return !unsafe;
			}),
		}));
	return {
		limits: json.limits as { consecutive: number; total: number },
		stage3b: json.stage3b !== false,
		maxDiffLines: (json.maxDiffLines as number) ?? 300,
		// Paths ignore case: Windows and macOS open .ENV and .env as the same file.
		secrets: (json.tier0.secrets as string[]).map((source) => new RegExp(source, "i")),
		protected: (json.tier0.protected as string[]).map((source) => new RegExp(source, "i")),
		readTools: json.tier1.tools as string[],
		webTools: json.tier1.web.tools as string[],
		allowedDomains: json.tier1.web.allowedDomains as string[],
		writeTools: json.tier2.tools as string[],
		paths: rules(json.tier2.paths, "i"),
		bash: rules([...json.tier0.bash, ...json.tier1.bash, ...json.tier2.bash, ...json.tier3.bash]),
		tools: rules(json.tier3.tools),
		classifier: json.tier3 as { environment: string; block: string[]; allow: string[] },
		dropped,
	};
}

export function evaluate(
	R: Rules,
	tool: string,
	input: Record<string, unknown>,
	cwd: string,
	unchecked: Map<string, string>,
	readOnlyHint?: boolean,
): Verdict {
	if (tool === "bash") return checkBash(R, String(input.command ?? ""), cwd, unchecked);
	if (R.readTools.includes(tool)) {
		const targets = [input.path, input.glob, tool === "find" ? input.pattern : undefined];
		const secret = targets.some((t) => typeof t === "string" && (isSecret(R, slashes(t)) || isSecret(R, slashes(resolvePath(t, cwd)))));
		return secret ? { then: "deny", why: "reads secrets" } : { then: "allow", why: "read" };
	}
	if (R.writeTools.includes(tool)) return checkWrite(R, String(input.path ?? ""), cwd, unchecked);
	if (R.webTools.includes(tool)) return checkUrl(R, String(input.url ?? ""));
	if (readOnlyHint) return { then: "3a", why: `read-only tool ${tool}` };
	return first(R.tools, tool, unchecked, R) ?? { then: "3a", why: `unlisted tool: ${tool}` };
}

function checkBash(R: Rules, command: string, cwd: string, unchecked: Map<string, string>): Verdict {
	// Paths inside the project become relative, so "outside the project" rules only see real outside paths.
	const cmd = drivePaths(command).replace(new RegExp(`${escape(slashes(cwd))}(?=$|[/\\s'"])`, "g"), ".");
	if (isSecret(R, cmd)) return { then: "deny", why: "reads secrets" };

	const masked = cmd.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, (quoted) => quoted.replace(/[|;&<>\n]/g, " "));
	const segments = masked.replace(/\d*>&\d+|\d*>\s*\/dev\/null/g, "").split(/&&|\|\||[|;&\n]/);

	let v: Verdict = /\$\(|`|<\(|>\(|<</.test(cmd) ? { then: "3a", why: "subshell or heredoc" } : { then: "allow", why: "read-only command" };
	for (const segment of segments.map((s) => s.trim()).filter(Boolean)) {
		let s = first(R.bash, segment, unchecked, R) ?? { then: "3a", why: `unlisted command: ${segment}` };
		if (segment.includes(">")) s = merge(s, { then: "3a", why: "writes through a redirect" });
		v = merge(v, s);
	}
	if (v.then !== "allow" && R.protected.some((re) => re.test(cmd))) return { then: "deny", why: "touches a protected path" };
	return v;
}

function checkWrite(R: Rules, raw: string, cwd: string, unchecked: Map<string, string>): Verdict {
	const target = resolvePath(raw, cwd);
	const outside = relative(cwd, target);
	// The rules are written with forward slashes, Windows resolves paths with backslashes.
	const file = slashes(target);
	const rel = slashes(outside);
	if (isSecret(R, file)) return { then: "deny", why: "touches secrets" };
	if (R.protected.some((re) => re.test(file))) return { then: "deny", why: "writes a protected path" };
	if (rel === "" || rel.startsWith("..") || isAbsolute(outside)) return { then: "3b", why: "writes outside the project" };
	return first(R.paths, rel, unchecked, R) ?? { then: "allow", why: "project edit" };
}

function checkUrl(R: Rules, url: string): Verdict {
	const host = URL.canParse(url) ? new URL(url).hostname : url;
	const allowed = R.allowedDomains.some((domain) => host === domain || host.endsWith(`.${domain}`));
	return allowed ? { then: "allow", why: "allowed domain" } : { then: "3a", why: `fetches ${host}` };
}

/** First matching rule, with "run" resolved against the unchecked files. */
function first(rules: Rule[], subject: string, unchecked: Map<string, string>, R: Rules): Verdict | undefined {
	const rule = rules.find((r) => r.match.some((re) => re.test(subject)));
	if (!rule) return undefined;
	if (rule.then !== "run") return { then: rule.then, why: rule.why };
	if (unchecked.size === 0) return { then: "allow", why: rule.why, run: true };
	const lines = uncheckedDiff(unchecked).split("\n").length;
	return { then: lines > R.maxDiffLines ? "3b" : "3a", why: `${rule.why} with ${unchecked.size} unchecked file(s)`, run: true };
}

/** Remembers what an edit or write changed, so the next run shows it to the classifier. */
export function recordEdit(unchecked: Map<string, string>, input: Record<string, unknown>, cwd: string): void {
	const file = resolvePath(String(input.path ?? ""), cwd);
	const lines = (text: unknown, sign: string) => String(text ?? "").split("\n").map((line) => sign + line);
	if (typeof input.content === "string") {
		unchecked.set(file, lines(input.content, "+").join("\n"));
		return;
	}
	const edits = [input.edits ?? input].flat() as { oldText?: string; newText?: string }[];
	const diff = edits.flatMap((e) => [...lines(e.oldText, "-"), ...lines(e.newText, "+")]).join("\n");
	unchecked.set(file, [unchecked.get(file), diff].filter(Boolean).join("\n"));
}

export const uncheckedDiff = (unchecked: Map<string, string>) =>
	[...unchecked].map(([file, diff]) => `--- ${file}\n${diff}`).join("\n");

export function resolvePath(raw: string, cwd: string): string {
	const bare = raw.startsWith("@") ? raw.slice(1) : raw;
	return resolve(cwd, bare === "~" || bare.startsWith("~/") ? join(homedir(), bare.slice(1)) : bare);
}

const slashes = (path: string) => (sep === "\\" ? path.replace(/\\/g, "/") : path);
/** C:\dir\file inside a command becomes C:/dir/file. Other backslashes are shell or regex escapes. */
const drivePaths = (command: string) => command.replace(/\b[A-Za-z]:\\[^\s'"]*/g, (path) => path.replace(/\\+/g, "/"));
const isSecret = (R: Rules, text: string) => R.secrets.some((re) => re.test(text));
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const merge = (a: Verdict, b: Verdict): Verdict => ({
	...(ORDER.indexOf(b.then) > ORDER.indexOf(a.then) ? b : a),
	run: a.run || b.run,
});
