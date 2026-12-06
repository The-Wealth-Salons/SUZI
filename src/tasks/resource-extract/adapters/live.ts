import type { ExtractionAdapter } from "../types.js";
import {
  createOpenAICompatibleAdapter,
  openAICompatibleConfigFromEnv,
  MODEL_ENV,
} from "./openai-compatible.js";
import type { OpenAICompatibleAdapterConfig } from "./openai-compatible.js";

/**
 * The LIVE adapter: SUZI's one named route to a real model.
 *
 * This is deliberately a thin provider shim over the OpenAI-compatible
 * transport, not a second transport. Which model serves Pinq is a
 * configuration decision, never a code decision: the endpoint, the exact
 * model id and the optional key all arrive through the environment
 * (SUZI_MODEL_BASE_URL, SUZI_MODEL_ID, SUZI_MODEL_API_KEY), and the
 * receipt records the configured model_ref, so a result always names the
 * model that actually produced it.
 *
 * Selection state (2026-12-05): Pinq's model is being chosen by a
 * measured bake-off of free candidates against the resource.extract.v1
 * contract. Until a winner is pinned, NO default model is baked in here
 * and nothing in this file prefers a provider. When the bake-off lands,
 * the winner drops in as configuration alone; if its transport ever
 * needs an adjustment the openai-compatible grammar cannot express, that
 * adjustment belongs in this shim, behind the same ExtractionAdapter
 * interface — never in the task service, whose validation is
 * provider-blind.
 *
 * An unconfigured live adapter is a configuration error
 * (ModelConfigurationError from the env path). It never falls back to
 * the mock: a canned response presented as inference would be a false
 * claim about the model, and SUZI does not make those.
 */
export function createLiveAdapter(config: OpenAICompatibleAdapterConfig): ExtractionAdapter {
  return createOpenAICompatibleAdapter(config);
}

/** Reads the live adapter's configuration from the environment. Missing values are an error, not a mock fallback. */
export function liveAdapterConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): OpenAICompatibleAdapterConfig {
  return openAICompatibleConfigFromEnv(env);
}

/** The environment variable names the live adapter reads. Values are never stored in this repository. */
export const LIVE_MODEL_ENV = MODEL_ENV;
