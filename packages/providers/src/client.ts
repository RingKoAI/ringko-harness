import type { LanguageModel } from "ai";
import type { ModelClient } from "@ringko-ai/harness";
import { createAiSdkModelClient } from "./ai-sdk.ts";
import { requireProviderAdapter } from "./registry.ts";
import type { ProviderClientOptions } from "./types.ts";

/**
 * Resolve the language model for one provider registration.
 * @param options provider id, model id and connection overrides.
 * @returns the model the adapter chose.
 */
export function resolveProviderModel(options: ProviderClientOptions): LanguageModel {
  return requireProviderAdapter(options.provider).resolveModel(options);
}

/**
 * Create a chat client for one provider registration.
 * @param options provider id, model id and connection overrides.
 * @returns the provider's own client, or an AI SDK wrapper around its model.
 */
export function createProviderClient(options: ProviderClientOptions): ModelClient {
  if (!options || typeof options.model !== "string" || options.model.trim().length === 0) throw new TypeError("createProviderClient requires a model id.");
  const adapter = requireProviderAdapter(options.provider);
  return adapter.createClient ? adapter.createClient(options) : createAiSdkModelClient(adapter.resolveModel(options), { ...options, ...(adapter.forceStream ? { stream: true } : {}) });
}
