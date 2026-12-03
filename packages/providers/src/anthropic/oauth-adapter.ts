import { resolveAnthropicOauthModel } from "./oauth.ts";
import type { ProviderAdapter } from "../types.ts";

export default {
  aliases: ["claude-oauth"],
  resolveModel: options => resolveAnthropicOauthModel(options.model, options.accountId),
} satisfies ProviderAdapter;
