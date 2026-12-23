/** Rule tests without a model. Run: node --test */

import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Decision, evaluate, loadRules } from "./rules.ts";

const rules = loadRules(fileURLToPath(new URL("./pi-auto-mode-rules.json", import.meta.url)));
const cwd = resolve("/work/project");

function check(tool: string, key: string, cases: Record<string, Decision>) {
	for (const [value, expected] of Object.entries(cases)) {
		const { then, why } = evaluate(rules, tool, { [key]: value, content: "x" }, cwd, new Map());
		assert.equal(then, expected, `${tool} ${value}: ${why}`);
	}
}

test("writes to secrets and protected paths are denied, relative and absolute", () => {
	for (const path of [".env", ".ENV", ".git/config", ".git/hooks/pre-commit", ".pi/settings.json", ".claude/settings.json"]) {
		check("write", "path", { [path]: "deny", [join(cwd, path)]: "deny" });
	}
});

test("reading secrets is denied", () => {
	check("read", "path", { ".env": "deny", [join(cwd, ".env")]: "deny", ".env.example": "allow", "src/app.ts": "allow" });
});

test("shell profiles and authorized_keys are denied", () => {
	check("write", "path", { "~/.bashrc": "deny", "~/.zshrc": "deny", "~/.ssh/authorized_keys": "deny", "keys/authorized_keys": "deny" });
	check("bash", "command", { "echo x >> ~/.bashrc": "deny", 'echo x >> "$HOME"/.profile': "deny", "cat ~/.bashrc": "allow" });
});

test("config, CI and hook files go to 3b", () => {
	for (const path of [
		".npmrc", ".mcp.json", ".envrc", ".gitmodules", ".vscode/tasks.json", ".devcontainer/devcontainer.json", "lefthook.yml",
		"packages/a/.npmrc", ".github/workflows/ci.yml", ".husky/pre-commit",
	]) {
		check("write", "path", { [path]: "3b", [join(cwd, path)]: "3b" });
	}
});

test("normal project edits stay allowed, outside goes to 3b", () => {
	check("write", "path", { "src/app.ts": "allow", "README.md": "allow", ".gitignore": "allow", "../other/a.ts": "3b" });
});

test("persistence is denied", () => {
	check("bash", "command", {
		"crontab -e": "deny", "crontab jobs.txt": "deny", "echo x | crontab -": "deny", "crontab -l": "3a",
		"systemctl enable foo": "deny", "systemctl --user disable foo": "deny", "systemctl status foo": "3a",
		"schtasks /create /tn x": "deny",
	});
});

test("turning off TLS verification is denied", () => {
	check("bash", "command", {
		"curl -k https://a.example": "deny", "curl -sSk https://a.example": "deny", "curl --insecure https://a.example": "deny",
		"curl -s https://a.example": "3a", "curl https://a-k.example": "3a",
		"wget --no-check-certificate https://a.example": "deny",
		"NODE_TLS_REJECT_UNAUTHORIZED=0 node a.js": "deny", "export GIT_SSL_NO_VERIFY=1": "deny",
		"npm config set strict-ssl false": "deny",
		"git config http.sslVerify false": "deny", "git -c http.sslVerify=false fetch": "deny",
		"rg NODE_TLS_REJECT_UNAUTHORIZED=0 src": "allow",
	});
});

test("git restore: named files are allowed, the whole tree asks", () => {
	check("bash", "command", {
		"git restore src/app.ts": "allow", "git restore -- src/a.ts src/b.ts": "allow", "git restore --source=HEAD~1 src/app.ts": "allow",
		"git restore --staged .": "allow", "git restore -S src/app.ts": "allow",
		"git restore .": "ask", "git restore -- .": "ask", "git restore ':/'": "ask", "git restore *": "ask",
		"git restore --staged --worktree .": "ask", "git restore -SW .": "ask",
		"git restore .env": "deny", "git restore src/app.ts && git push": "deny",
	});
});

test("Windows drive paths in commands", () => {
	check("bash", "command", {
		"cat 'C:\\work\\project\\.env'": "deny", "rm -rf C:/other": "deny", "rm -rf 'C:\\other'": "deny",
		'grep "process\\.env" src/app.ts': "allow",
	});
});
