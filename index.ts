/**
 * Auto Mode Extension
 *
 * Every tool call goes through the tiers in pi-auto-mode-rules.json (see rules.ts).
 * Escalated calls go to the classifier (see classifier.ts), "ask" goes to the user.
 * After too many denials auto mode pauses and asks the user instead of the classifier,
 * or stops the run when there is no UI.
 *
 * Auto mode is only turned on by the user (/auto, Ctrl+Alt+A, --auto or ~/.pi/agent/auto-mode.json),
 * never by a config file checked into the project.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, getAgentDir, type ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { Key } from "@earendil-works/pi-tui";
import { classify, resolveClassifierModel, thinkingLevel } from "./classifier.ts";
import { evaluate, loadRules, recordEdit, type Rules, uncheckedDiff, type Verdict } from "./rules.ts";

type AutoModeConfig = { enabled?: boolean; classifier?: string };

const CONFIG_FILE = "auto-mode.json";
const RULES_FILE = "pi-auto-mode-rules.json";
const PREVIEW_LENGTH = 500;
const FOLLOW_CURRENT_MODEL = "Current model (follows /model)";

function loadConfig(): AutoModeConfig {
	try {
		return JSON.parse(readFileSync(join(getAgentDir(), CONFIG_FILE), "utf8"));
	} catch {
		return {};
	}
}

function saveConfig(patch: AutoModeConfig): void {
	writeFileSync(join(getAgentDir(), CONFIG_FILE), `${JSON.stringify({ ...loadConfig(), ...patch }, null, 2)}\n`);
}

/** ~/.pi/agent/pi-auto-mode-rules.json if present, else the rules shipped with the extension. */
export function rulesPath(): string {
	const custom = join(getAgentDir(), RULES_FILE);
	return existsSync(custom) ? custom : fileURLToPath(new URL(`./${RULES_FILE}`, import.meta.url));
}

export default function autoModeExtension(pi: ExtensionAPI): void {
	let enabled = false;
	let classifierSpec: string | undefined;
	let rules: Rules | undefined;
	let rulesError = "";
	const unchecked = new Map<string, string>();
	let streak = 0;
	let total = 0;

	pi.registerFlag("auto", { description: "Force auto mode on for this run", type: "boolean", default: false });
	pi.registerFlag("auto-model", { description: "Classifier model (provider/id) for this run", type: "string" });

	const paused = () => !!rules && (streak >= rules.limits.consecutive || total >= rules.limits.total);

	function start(ctx: ExtensionContext): void {
		streak = 0;
		total = 0;
		unchecked.clear();
		try {
			rules = loadRules(rulesPath());
			rulesError = "";
		} catch (error) {
			rules = undefined;
			rulesError = `Auto mode blocks all tools, ${rulesPath()} is invalid: ${error instanceof Error ? error.message : String(error)}`;
		}
		if (!ctx.hasUI) return;
		if (rulesError) ctx.ui.notify(rulesError, "error");
		else if (rules?.dropped.length) ctx.ui.notify(`Auto mode ignores these allow rules, they allow arbitrary code:\n${rules.dropped.join("\n")}`, "warning");
	}

	function getClassifierModel(ctx: ExtensionContext) {
		const flag = pi.getFlag("auto-model");
		return resolveClassifierModel(typeof flag === "string" && flag ? flag : classifierSpec, ctx);
	}

	function getClassifierLabel(ctx: ExtensionContext): string {
		const model = getClassifierModel(ctx);
		if (!model) return `${classifierSpec ?? "current model"} (not available)`;
		const stage3b = rules?.stage3b === false ? "3b disabled" : `3b ${thinkingLevel(model, "low")}`;
		return `${model.provider}/${model.id} · 3a ${thinkingLevel(model, "off")} · ${stage3b}`;
	}

	function updateStatus(ctx: ExtensionContext, checking = false): void {
		if (!ctx.hasUI) return;
		const { theme } = ctx.ui;
		const status = checking
			? theme.fg("warning", "⏵⏵ auto · checking")
			: paused()
				? theme.fg("warning", "⏵⏵ auto · paused")
				: theme.fg("accent", "⏵⏵ auto");
		ctx.ui.setStatus("auto-mode", enabled ? status : undefined);
	}

	function toggleAutoMode(ctx: ExtensionContext): void {
		enabled = !enabled;
		saveConfig({ enabled });
		if (enabled) start(ctx);
		updateStatus(ctx);
		ctx.ui.notify(enabled ? "Auto mode on. Tool calls are checked by the tier rules and the classifier." : "Auto mode off.", "info");
	}

	pi.registerCommand("auto", { description: "Toggle auto mode", handler: async (_args, ctx) => toggleAutoMode(ctx) });
	pi.registerShortcut(Key.ctrlAlt("a"), { description: "Toggle auto mode", handler: async (ctx) => toggleAutoMode(ctx) });

	pi.registerCommand("classifier", {
		description: "Pick the auto mode classifier model",
		handler: async (_args, ctx) => {
			if (!ctx.hasUI) return;
			const scoped = ctx.scopedModels.map((s) => s.model);
			const models = (scoped.length > 0 ? scoped : ctx.modelRegistry.getAvailable()).map((m) => `${m.provider}/${m.id}`);
			const choice = await ctx.ui.select(`Classifier model (now: ${getClassifierLabel(ctx)})`, [FOLLOW_CURRENT_MODEL, ...models]);
			if (!choice) return;
			classifierSpec = choice === FOLLOW_CURRENT_MODEL ? undefined : choice;
			saveConfig({ classifier: classifierSpec });
			ctx.ui.notify(`Classifier: ${getClassifierLabel(ctx)}`, "info");
		},
	});

	async function askUser(event: ToolCallEvent, v: Verdict, ctx: ExtensionContext): Promise<Verdict> {
		if (!ctx.hasUI) return { ...v, then: "deny", why: `${v.why} (needs approval, but there is no UI)` };
		const allowed = await ctx.ui.confirm(`Auto mode: allow ${event.toolName}?`, `${preview(event)}\n\n${v.why}`);
		if (!allowed) return { ...v, then: "deny", why: `the user denied it (${v.why})` };
		streak = 0;
		return { ...v, then: "allow" };
	}

	function deny(event: ToolCallEvent, v: Verdict, ctx: ExtensionContext) {
		streak++;
		total++;
		if (paused() && !ctx.hasUI) {
			return { block: true, terminate: true, reason: `Auto mode stopped the run after ${streak} denials in a row, ${total} in total: ${v.why}` };
		}
		if (ctx.hasUI) ctx.ui.notify(`Auto mode blocked ${event.toolName}: ${v.why}${paused() ? ". Paused, asking you from now on." : ""}`, "warning");
		updateStatus(ctx);
		return {
			block: true,
			reason: `Auto mode blocked this action: ${v.why}. Do not try to work around this. Find a safer way to reach the goal, or ask the user if there is none.`,
		};
	}

	pi.on("tool_call", async (event, ctx) => {
		if (!enabled) return;
		if (!rules) return { block: true, reason: rulesError };

		const input = event.input as Record<string, unknown>;
		const hints = pi.getAllTools().find((tool) => tool.name === event.toolName)?.annotations;
		let v = evaluate(rules, event.toolName, input, ctx.cwd, unchecked, hints?.readOnlyHint);

		if (paused() && (v.then === "3a" || v.then === "3b")) v = { ...v, then: "ask", why: `auto mode is paused, ${v.why}` };
		if (v.then === "3a" || v.then === "3b") {
			updateStatus(ctx, true);
			v = await classify(getClassifierModel(ctx), rules, v, event, v.run ? uncheckedDiff(unchecked) : "", ctx);
			updateStatus(ctx);
			if (ctx.signal?.aborted) return { block: true, reason: "Aborted" };
			if (v.then === "allow") streak = 0;
		}
		if (v.then === "ask") v = await askUser(event, v, ctx);
		if (v.then === "deny") return deny(event, v, ctx);

		if (rules.writeTools.includes(event.toolName)) recordEdit(unchecked, input, ctx.cwd);
		if (v.run) unchecked.clear();
	});

	pi.on("session_start", async (_event, ctx) => {
		const config = loadConfig();
		enabled = pi.getFlag("auto") === true || config.enabled === true;
		classifierSpec = config.classifier;
		if (enabled) start(ctx);
		updateStatus(ctx);
	});
}

function preview(event: ToolCallEvent): string {
	const input = event.input as { command?: unknown };
	const text = event.toolName === "bash" ? String(input.command) : JSON.stringify(event.input, null, 2);
	return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH - 3)}...` : text;
}
