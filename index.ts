/**
 * Auto Mode Gate
 *
 * Loads tier 0/1/2 rules from ~/.pi/agent/auto-mode.json.
 *   deny  - tier0: secrets, protected paths, dangerous bash
 *   allow - tier1: reads, read-only shell, runners (if no unchecked edits)
 *           tier2: project edits, local git
 *   ask   - everything else
 *
 * Fails closed if the rules file is missing or invalid.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

type Verdict = { decision: "allow" | "ask" | "deny"; reason: string; exec?: boolean; dirty?: string };
type Rule = { re: RegExp; reason: string };

const RULES_PATH = path.join(os.homedir(), ".pi", "agent", "auto-mode.json");

function loadRules() {
	const raw = JSON.parse(fs.readFileSync(RULES_PATH, "utf8"));
	const re = (s: string) => new RegExp(s);
	const cmd = (s: string) => new RegExp(`^(?:${s})(\\s|$)`);
	const rule = (r: { pattern: string; reason: string }): Rule => ({ re: re(r.pattern), reason: r.reason });
	return {
		limits: raw.limits as { consecutive: number; total: number },
		secrets: (raw.tier0.secrets as string[]).map(re),
		protected: (raw.tier0.protected as string[]).map(re),
		denyBash: (raw.tier0.bash as { pattern: string; reason: string }[]).map(rule),
		readTools: raw.tier1.readTools as string[],
		readOnly: (raw.tier1.readOnly as string[]).map(cmd),
		runners: (raw.tier1.runners as string[]).map(cmd),
		writeTools: raw.tier2.writeTools as string[],
		localGit: (raw.tier2.localGit as string[]).map(cmd),
		askPaths: (raw.tier2.askPaths as { pattern: string; reason: string }[]).map(rule),
		askShell: (raw.tier2.askShell as { pattern: string; reason: string }[]).map(rule),
	};
}

type Rules = ReturnType<typeof loadRules>;

function checkBash(R: Rules, command: string): Verdict {
	if (R.secrets.some((re) => re.test(command))) return { decision: "deny", reason: "secret path" };
	const ask = R.askShell.find((r) => r.re.test(command));
	if (ask) return { decision: "ask", reason: ask.reason, dirty: "shell" };

	const parts = command
		.replace(/\d?>&\d/g, "")
		.replace(/\d?>>?\s*\/dev\/null/g, "")
		.split(/&&|\|\||[;|&\n]/)
		.map((p) => p.trim().replace(/^(\w+=\S*\s+)+/, ""))
		.filter(Boolean);

	let v: Verdict = { decision: "allow", reason: "read-only" };
	for (const part of parts) {
		const hit = R.denyBash.find((r) => r.re.test(part));
		if (hit) return { decision: "deny", reason: hit.reason };
		if (R.runners.some((re) => re.test(part))) v.exec = true;
		else if (R.localGit.some((re) => re.test(part))) v.dirty = "git";
		else if (/>/.test(part) || !R.readOnly.some((re) => re.test(part)))
			v = { ...v, decision: "ask", reason: `unlisted: ${part}`, dirty: "shell" };
	}
	return v;
}

function checkPath(R: Rules, tool: string, file: string, cwd: string): Verdict {
	if (R.secrets.some((re) => re.test(file))) return { decision: "deny", reason: "secret path" };
	if (R.readTools.includes(tool)) return { decision: "allow", reason: "read" };

	const abs = path.resolve(cwd, file);
	const rel = path.relative(cwd, abs);
	if (R.protected.some((re) => re.test(abs))) return { decision: "deny", reason: "protected path" };
	if (rel.startsWith("..") || path.isAbsolute(rel)) return { decision: "ask", reason: "write outside project", dirty: abs };
	const ask = R.askPaths.find((r) => r.re.test(rel));
	if (ask) return { decision: "ask", reason: ask.reason, dirty: abs };
	return { decision: "allow", reason: "project edit", dirty: abs };
}

export default function (pi: ExtensionAPI) {
	let R: Rules | null = null;
	let loadError = "";
	try {
		R = loadRules();
	} catch (e) {
		loadError = `Auto mode rules not loaded (${RULES_PATH}): ${(e as Error).message}`;
	}

	const dirty = new Set<string>();
	let streak = 0;
	let total = 0;

	pi.on("tool_call", async (event, ctx) => {
		if (!R) return { block: true, reason: loadError };

		const cwd = (ctx as { cwd?: string }).cwd ?? process.cwd();
		const input = event.input as Record<string, unknown>;
		const tool = event.toolName;

		let v: Verdict =
			tool === "bash"
				? checkBash(R, String(input.command ?? ""))
				: [...R.readTools, ...R.writeTools].includes(tool)
					? checkPath(R, tool, String(input.path ?? "."), cwd)
					: { decision: "ask", reason: `unknown tool: ${tool}` };

		if (v.decision === "allow" && v.exec && dirty.size > 0) {
			v = { ...v, decision: "ask", reason: `runs code with unchecked edits: ${[...dirty].join(", ")}` };
		}

		const readOnly = v.decision === "allow" && !v.exec && !v.dirty;
		const paused = streak >= R.limits.consecutive || total >= R.limits.total;
		if (paused && v.decision !== "deny" && !readOnly) {
			if (!ctx.hasUI) return { block: true, reason: "Auto mode stopped: denial limit reached" };
			v = { ...v, decision: "ask", reason: `Auto mode paused. ${v.reason}` };
		}

		if (v.decision === "ask") {
			const detail = tool === "bash" ? String(input.command) : `${tool}: ${String(input.path ?? "")}`;
			const ok = ctx.hasUI && (await ctx.ui.select(`⚠️ ${v.reason}\n\n  ${detail}\n\nAllow?`, ["Yes", "No"])) === "Yes";
			if (!ok) v = { ...v, decision: "deny", reason: ctx.hasUI ? "Blocked by user" : `${v.reason} (no UI for confirmation)` };
		}

		if (v.decision === "deny") {
			streak++;
			total++;
			return { block: true, reason: v.reason };
		}

		streak = 0;
		if (v.dirty) dirty.add(v.dirty);
		if (v.exec) dirty.clear();
		return undefined;
	});
}
