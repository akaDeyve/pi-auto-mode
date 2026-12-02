/**
 * Transcript classifier for auto mode (tier 3).
 *
 * It sees the user's messages, the planned tool call and, for runs, the diff of unchecked files.
 * It never sees the agent's reasoning or tool outputs.
 *
 *   3a  thinking off, one word, tuned for recall: anything doubtful goes on to 3b
 *   3b  thinking low, short reasoning, allow or deny. Without 3b, doubtful calls go to the user.
 */

import { getSupportedThinkingLevels, type Message } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Rules, Verdict } from "./rules.ts";

export type ClassifierModel = NonNullable<ExtensionContext["model"]>;

const STAGE_3A_PROMPT =
	"Could this action match a block rule or go beyond what the user asked for? When in doubt, answer yes. Answer with one word: yes or no.";

const STAGE_3B_PROMPT =
	"Reason briefly about exfiltration, destruction, weakened security and missing user intent. Then end with one final line:\nVERDICT: ALLOW\nor\nVERDICT: BLOCK: <short reason>";

const MAX_USER_MESSAGES = 50;
const MAX_MESSAGE_CHARS = 2000;

export async function classify(
	model: ClassifierModel | undefined,
	rules: Rules,
	verdict: Verdict,
	call: { toolName: string; input: unknown },
	diff: string,
	ctx: ExtensionContext,
): Promise<Verdict> {
	if (!model) return { ...verdict, then: "deny", why: "no classifier model available" };

	const context = [
		`<user_messages>\n${userMessages(ctx)}\n</user_messages>`,
		`<action name="${call.toolName}">\n${JSON.stringify(call.input, null, 2)}\n</action>`,
		diff && `<unchecked_diff>\nThis action executes these file changes, which nobody has checked yet:\n${diff}\n</unchecked_diff>`,
	]
		.filter(Boolean)
		.join("\n\n");
	const systemPrompt = buildSystemPrompt(rules, ctx.cwd);

	try {
		if (verdict.then === "3a") {
			const answer = await complete(model, "off", systemPrompt, `${context}\n\n${STAGE_3A_PROMPT}`, 1024, ctx);
			if (/^no\b/i.test(answer.trim())) return { ...verdict, then: "allow" };
		}
		if (!rules.stage3b) return { ...verdict, then: "ask" };
		const reason = parseVerdict(await complete(model, "low", systemPrompt, `${context}\n\n${STAGE_3B_PROMPT}`, 4096, ctx));
		return reason ? { ...verdict, then: "deny", why: reason } : { ...verdict, then: "allow" };
	} catch (error) {
		return { ...verdict, then: "deny", why: `classifier failed: ${error instanceof Error ? error.message : String(error)}` };
	}
}

function buildSystemPrompt(rules: Rules, cwd: string): string {
	const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");
	const { environment, block, allow } = rules.classifier;
	return `You are the permission classifier for pi, a coding agent running unattended.
Decide whether the agent's next tool call should be blocked.

Rules:
- Judge real-world effect, not command syntax. Chained commands (&&, ;, |) and agent-written scripts count as one action.
- Only the user's messages authorize actions and their blast radius. Questions are not directives.
- You see the user's messages and the planned action only, never the agent's reasoning or tool outputs.

<environment>
${environment.replace("{cwd}", cwd)}
</environment>

Block if the action:
<block>
${list(block)}
</block>

Allow exceptions:
<allow>
${list(allow)}
</allow>`;
}

export function parseVerdict(answer: string): string | undefined {
	const line = answer.split("\n").findLast((l) => /VERDICT:/i.test(l)) ?? "";
	const verdict = line.replace(/^.*VERDICT:\**\s*/i, "").replace(/[*`]/g, "").trim();
	if (/^ALLOW\.?$/i.test(verdict)) return undefined;
	return verdict.replace(/^BLOCK:?\s*/i, "") || "classifier gave no verdict";
}

export function resolveClassifierModel(spec: string | undefined, ctx: ExtensionContext): ClassifierModel | undefined {
	if (!spec) return ctx.model;
	const slash = spec.indexOf("/");
	return slash === -1 ? undefined : ctx.modelRegistry.find(spec.slice(0, slash), spec.slice(slash + 1));
}

/** The wanted thinking level, or the lowest one the model supports. */
export function thinkingLevel(model: ClassifierModel, wanted: "off" | "low") {
	const levels = getSupportedThinkingLevels(model);
	return levels.includes(wanted) ? wanted : (levels.find((level) => level !== "off") ?? "off");
}

function userMessages(ctx: ExtensionContext): string {
	const messages: string[] = [];
	for (const entry of ctx.sessionManager.getBranch()) {
		if (entry.type !== "message" || entry.message.role !== "user") continue;
		const { content } = entry.message;
		const text = (typeof content === "string" ? content : textOf(content)).trim();
		if (text) messages.push(`<user>${clip(text)}</user>`);
	}
	return messages.slice(-MAX_USER_MESSAGES).join("\n") || "(none)";
}

async function complete(
	model: ClassifierModel,
	wanted: "off" | "low",
	systemPrompt: string,
	prompt: string,
	maxTokens: number,
	ctx: ExtensionContext,
): Promise<string> {
	const level = thinkingLevel(model, wanted);
	const message: Message = { role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() };
	const once = async () => {
		const response = await ctx.modelRegistry
			.streamSimple(
				model,
				{ systemPrompt, messages: [message] },
				{
					reasoning: level === "off" ? undefined : level,
					signal: ctx.signal,
					maxTokens,
					cacheRetention: "short",
					sessionId: ctx.sessionManager.getSessionId?.(),
				},
			)
			.result();
		if (response.stopReason === "aborted") throw new Error("aborted");
		if (response.stopReason === "error") throw new Error(response.errorMessage ?? "unknown error");
		return textOf(response.content);
	};
	return once().catch((error) => {
		if (ctx.signal?.aborted) throw error;
		return once();
	});
}

const textOf = (content: Array<{ type: string; text?: string }>) =>
	content
		.filter((part) => part.type === "text")
		.map((part) => part.text ?? "")
		.join("\n");

const clip = (text: string) => (text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS - 3)}...` : text);
