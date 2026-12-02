import { json, type RequestHandler } from '@sveltejs/kit';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createHealthChatHandler } from '$lib/server/healthChat';
import { LLM_API_BASE, LLM_API_KEY, LLM_MODEL } from '$lib/server/config';
import { SELECTABLE_MODEL_PREFIX, SELECTABLE_MODELS } from '$lib/config/chat';

// Access is checked in hooks.server.ts, which requires a valid bearer token for /api/*.
// Instances can disable this endpoint with INSTANCE_CONFIG.disallowedEndpoints: ['health-chat'].

// The generic OpenAI-compatible provider rather than @ai-sdk/openai: the latter treats any model
// id starting with "o" (e.g. "ollama/mistral:7b") as an OpenAI reasoning model and rewrites the
// request for it (system prompt sent as a "developer" message, sampling settings dropped).
const provider = LLM_API_KEY && LLM_API_BASE
  ? createOpenAICompatible({ name: 'llm-gateway', baseURL: LLM_API_BASE, apiKey: LLM_API_KEY })
  : undefined;

// chatModel() targets the gateway's /chat/completions endpoint. A configured LLM_MODEL always
// wins; otherwise the user's choice is used, or the first selectable model if they made none.
export const POST = createHealthChatHandler({
  model: (selected) =>
    provider?.chatModel(LLM_MODEL ?? SELECTABLE_MODEL_PREFIX + (selected ?? SELECTABLE_MODELS[0]))
});

// Tells the chat whether the model is fixed by configuration (shown as is) or null, in which
// case the chat offers SELECTABLE_MODELS to choose from
export const GET: RequestHandler = () => json({ model: LLM_MODEL ?? null });
