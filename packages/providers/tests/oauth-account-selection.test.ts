import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setOAuthAccount } from "@ringko-ai/config";
import { createProviderClient } from "../src/index.ts";

const domains = ["anthropic-oauth", "github-copilot", "xai-oauth"] as const;
const providers = [
  { provider: "anthropic-oauth", model: "claude-fixture" },
  { provider: "github-copilot", model: "gpt-fixture" },
  { provider: "xai-oauth", model: "grok-fixture" },
] as const;

const home = mkdtempSync(join(tmpdir(), "ringko-oauth-account-"));
const savedHome = process.env.RINGKO_HOME;
const originalFetch = globalThis.fetch;

beforeAll(() => {
  process.env.RINGKO_HOME = home;
  for (const domain of domains) {
    for (const [id, access] of [["account-a", "token-a"], ["account-b", "token-b"]] as const) {
      setOAuthAccount(domain, {
        id,
        authenticatedAt: Date.now(),
        credential: { type: "oauth", refresh: `refresh-${id}`, access, expires: Date.now() + 3_600_000 },
      });
    }
  }
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  if (savedHome === undefined) delete process.env.RINGKO_HOME;
  else process.env.RINGKO_HOME = savedHome;
  rmSync(home, { recursive: true, force: true });
});

describe("OAuth account selection", () => {
  it("forwards the selected account to every OAuth provider", async () => {
    const seen: string[] = [];
    const previousFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      // Only intercept the OAuth provider endpoints; other suites keep their fetch.
      if (!/^https:\/\/(api\.anthropic\.com|api\.githubcopilot\.com|cli-chat-proxy\.grok\.com)\//.test(url)) {
        return previousFetch(input, init);
      }
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      seen.push(headers.get("authorization") ?? "");
      throw new Error("sentinel: request intercepted");
    }) as unknown as typeof fetch;

    try {
      for (const { provider, model } of providers) {
        const client = createProviderClient({ provider, model, accountId: "account-b" });
        await client({ messages: [{ role: "user", content: "hello" }], tools: [] }).catch(() => undefined);
        expect(seen.at(-1)).toBe("Bearer token-b");
      }
      expect(seen).toHaveLength(providers.length);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});
