// Limits shared by the health record chat client (HealthChat.svelte, recordContext.ts) and its
// server endpoint (/api/health-chat), so both sides agree on what a valid request looks like.

/** Endpoint the chat component posts to */
export const HEALTH_CHAT_API = '/api/health-chat';

/**
 * How the chat gives the model the patient's record:
 * - 'record': the serialized record is sent with every question (see MAX_RECORD_CHARS)
 * - 'tools':  no record is sent; the model calls client-side tools (recordTools.ts) to search it
 */
export type HealthChatMode = 'record' | 'tools';
/** Mode the chat starts in; users can switch it in the chat */
export const DEFAULT_HEALTH_CHAT_MODE: HealthChatMode = 'record';

/**
 * Models users can choose from when the server has no LLM_MODEL configured. The first is the
 * default. Names are as the gateway's Ollama backend knows them; the server adds
 * SELECTABLE_MODEL_PREFIX to route them through the gateway (LiteLLM's "ollama/*" entry).
 */
export const SELECTABLE_MODELS = [
  'gemma4:12b',
  'gemma4:26b',
  'gemma4:e2b',
  'gemma4:e4b',
  'granite3.3:8b',
  'hermes3:8b',
  'llama3.1:8b',
  'llama3.2:3b',
  'medgemma1.5:latest',
  'mistral-nemo:12b',
  'mistral:7b',
  'qwen2.5:14b',
  'qwen3:14b',
  'qwen3:4b',
  'qwen3:8b',
  'smollm2:latest'
] as const;
export type SelectableModel = (typeof SELECTABLE_MODELS)[number];
export const SELECTABLE_MODEL_PREFIX = 'ollama/';

/** Most model calls per question in 'tools' mode (each tool round trip is one more) */
export const MAX_TOOL_STEPS = 6;

/**
 * Upper bound on the serialized health record sent with each question. Kept below
 * adapter-node's default 512 KB BODY_SIZE_LIMIT with room left for the conversation itself.
 * Smarter context selection and compression happen downstream of this app.
 */
export const MAX_RECORD_CHARS = 300_000;

/** Longest single message (user question or prior assistant answer) the server accepts */
export const MAX_MESSAGE_CHARS = 8_000;

/** Most recent messages forwarded to the model; older turns are dropped on the server */
export const MAX_HISTORY_MESSAGES = 20;
