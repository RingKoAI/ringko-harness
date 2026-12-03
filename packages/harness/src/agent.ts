import { DEFAULT_ACCESS_MODE, type AccessMode } from "./access.ts";
import type { ApprovalHandler, ToolMetadata, ToolRegistry } from "./tools.ts";
import { abortable } from "./cancellation.ts";
import type { JobManager } from "./jobs.ts";

/**
 * One structured piece of a chat message. Images carry their bytes as base64;
 * a provider adapter maps them onto its own multimodal content blocks.
 */
export type MessagePart =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: string; data: string };

/** The model-facing form of a tool result: text plus optional structured parts. */
export interface ToolMessageContent {
  content: string;
  parts?: readonly MessagePart[];
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** Structured content for messages that carry more than text (e.g. images). */
  parts?: readonly MessagePart[];
  toolCallId?: string;
  name?: string;
  /** Tool calls the model requested in this assistant turn (arguments included). */
  toolCalls?: readonly ModelToolCall[];
  /** Model reasoning for this assistant turn, when the provider returns it. */
  reasoning?: string;
  /**
   * Provider reasoning blocks for this turn, replayable verbatim. Each block
   * carries its text plus the provider options (e.g. an Anthropic thinking
   * signature) needed to resend it unchanged on the next request.
   */
  reasoningDetails?: readonly ReasoningDetail[];
}

/** One provider reasoning block, replayable verbatim. */
export interface ReasoningDetail {
  text: string;
  providerOptions?: Record<string, Record<string, unknown>>;
}

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface ModelUsage {
  /** Total input tokens, including cache read/write tokens when present. */
  inputTokens?: number;
  outputTokens?: number;
  /** Prompt-cache read tokens, when the provider reports them. */
  cacheReadTokens?: number;
  /** Prompt-cache write tokens, when the provider reports them. */
  cacheWriteTokens?: number;
}

export interface ModelTurn {
  content: string;
  toolCalls: readonly ModelToolCall[];
  /** Model reasoning text, when the provider exposes it. */
  reasoning?: string;
  /** Provider reasoning blocks, replayed verbatim on the next request. */
  reasoningDetails?: readonly ReasoningDetail[];
  /** Token usage reported by the provider, when available. */
  usage?: ModelUsage;
}

export interface ModelRequest {
  /** Transport-only conversation identity; never part of model messages. */
  sessionId?: string;
  /** Host-owned transport headers (e.g. provider conversation routing). */
  headers?: Record<string, string>;
  messages: readonly ChatMessage[];
  tools: readonly ToolMetadata[];
  /** Aborts the underlying provider request (e.g. the user pressed Esc). */
  signal?: AbortSignal;
  /** Transient presentation chunks; only the completed turn enters history. */
  onDelta?: (delta: ModelDelta) => void;
  onToolInput?: (delta: ModelToolInputDelta) => void;
}

export interface ModelDelta { kind: "text" | "reasoning"; text: string }
/** Presentation only: partial arguments never authorize or execute a tool. */
export type ModelToolInputDelta =
  | { kind: "start"; id: string; name: string }
  | { kind: "delta"; id: string; text: string }
  | { kind: "end"; id: string };

export type ModelClient = (request: ModelRequest) => Promise<ModelTurn>;

export interface SteeredInput {
  /** Optional caller correlation identifier preserved on the emitted user event. */
  id?: string;
  content: string;
}

export interface AgentEvent {
  type: "user" | "model" | "tool_call" | "tool" | "tool_error";
  turn: number;
  message: ChatMessage;
  toolName?: string;
  error?: string;
  /** Correlation identifier for a steered mid-run user message, when supplied. */
  inputId?: string;
}

export interface AgentRunResult {
  messages: readonly ChatMessage[];
  content: string;
  turns: number;
  /** Usage of the final model turn, when the provider reported it. */
  usage?: ModelUsage;
}

export interface ToolExecutionEvent {
  toolName: string;
  input: unknown;
  turn: number;
  callId?: string;
}

export interface ToolExecutionResult extends ToolExecutionEvent {
  output: unknown;
  failed: boolean;
}

export interface AgentOptions {
  onToolInput?: (delta: ModelToolInputDelta) => void;
  onDelta?: (delta: ModelDelta) => void;
  jobs?: JobManager;
  model: ModelClient;
  tools: ToolRegistry;
  requestApproval?: ApprovalHandler;
  instructions?: string;
  /** Host preparation before every model request, including tool continuations. */
  prepareMessages?: (messages: readonly ChatMessage[], signal?: AbortSignal) => readonly ChatMessage[] | Promise<readonly ChatMessage[]>;
  maxTurns?: number;
  onEvent?: (event: AgentEvent) => void;
  /** Prior conversation to continue from (resume). */
  messages?: readonly ChatMessage[];
  /** Aborts in-flight provider requests. */
  signal?: AbortSignal;
  /** Permission mode for the approval gate (default: approval). */
  accessMode?: AccessMode;
  /** Max parallel (non-exclusive) tool calls per turn (default: 10). */
  maxParallelTools?: number;
  /** Runs before a tool call; throwing blocks execution. */
  beforeTool?: (event: ToolExecutionEvent) => void | Promise<void>;
  /** Runs after a tool call settles; hook failures are reported as tool failures. */
  afterTool?: (event: ToolExecutionResult) => void | Promise<void>;
  /** Drains steered user inputs queued for the next step boundary in this run. */
  drainSteering?: () => readonly (string | SteeredInput)[];
}

const DEFAULT_MAX_PARALLEL_TOOLS = 10;
export const MAX_STEERING_QUEUE = 16;
const MAX_STEERING_PROMPT_LENGTH = 65_536;

export class AgentTurnLimitError extends Error {
  constructor(maxTurns: number) {
    super(`Agent stopped after ${String(maxTurns)} turns without a final response.`);
    this.name = "AgentTurnLimitError";
  }
}

// One run budget for an agentic task. Coding loops routinely need dozens of
// tool rounds, so 8 stopped mid-task; hosts tune this per run via `maxTurns`.
const DEFAULT_MAX_TURNS = 50;

function serialize(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value) ?? "null";
}

export class Agent {
  private readonly onToolInput?: AgentOptions["onToolInput"];
  private readonly onDelta?: (delta: ModelDelta) => void;
  private readonly model: ModelClient;
  private readonly jobs?: JobManager;
  private readonly tools: ToolRegistry;
  private readonly requestApproval?: ApprovalHandler;
  private readonly instructions?: string;
  private readonly prepareMessages?: AgentOptions["prepareMessages"];
  private readonly maxTurns: number;
  private readonly onEvent?: (event: AgentEvent) => void;
  private readonly initialMessages: readonly ChatMessage[];
  private readonly signal?: AbortSignal;
  private readonly accessMode: AccessMode;
  private readonly maxParallelTools: number;
  private readonly beforeTool?: AgentOptions["beforeTool"];
  private readonly afterTool?: AgentOptions["afterTool"];
  private readonly drainSteering?: AgentOptions["drainSteering"];
  private readonly steeringQueue: SteeredInput[] = [];
  /** Serializes approval prompts so a host sees at most one at a time. */
  private approvalChain: Promise<unknown> = Promise.resolve();

  constructor(options: AgentOptions) {
    if (typeof options.model !== "function") {
      throw new TypeError("Agent requires a model client.");
    }
    if (!options.tools || typeof options.tools.list !== "function" || typeof options.tools.call !== "function") {
      throw new TypeError("Agent requires a tool registry.");
    }
    if (options.maxTurns !== undefined && (!Number.isInteger(options.maxTurns) || options.maxTurns < 1)) {
      throw new TypeError("maxTurns must be a positive integer.");
    }
    this.model = options.model;
    this.onToolInput = options.onToolInput;
    this.onDelta = options.onDelta;
    this.jobs = options.jobs;
    this.tools = options.tools;
    this.requestApproval = options.requestApproval;
    this.instructions = options.instructions;
    this.prepareMessages = options.prepareMessages;
    this.maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;
    this.onEvent = options.onEvent;
    this.initialMessages = options.messages ?? [];
    this.signal = options.signal;
    this.accessMode = options.accessMode ?? DEFAULT_ACCESS_MODE;
    if (
      options.maxParallelTools !== undefined &&
      (!Number.isInteger(options.maxParallelTools) || options.maxParallelTools < 1)
    ) {
      throw new TypeError("maxParallelTools must be a positive integer.");
    }
    this.maxParallelTools = options.maxParallelTools ?? DEFAULT_MAX_PARALLEL_TOOLS;
    this.beforeTool = options.beforeTool;
    this.afterTool = options.afterTool;
    this.drainSteering = options.drainSteering;
  }

  /** Queue a user message to be injected at the next step boundary of the active run. */
  steer(input: string | SteeredInput): void {
    const raw = typeof input === "string" ? input : input?.content;
    const id = typeof input === "object" && input !== null && typeof input.id === "string" && input.id.length > 0 ? input.id : undefined;
    if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > MAX_STEERING_PROMPT_LENGTH) {
      throw new TypeError("Steered prompt must be a non-empty string within the size limit.");
    }
    if (this.steeringQueue.length >= MAX_STEERING_QUEUE) {
      throw new Error("Steering queue is full.");
    }
    this.steeringQueue.push({ content: raw.trim(), ...(id ? { id } : {}) });
  }

  private commitSteering(turn: number, messages: ChatMessage[]): number {
    this.signal?.throwIfAborted();
    const external = this.drainSteering ? this.drainSteering() : [];
    const queued = [...this.steeringQueue.splice(0), ...external];
    let committed = 0;
    for (const entry of queued) {
      const raw = typeof entry === "string" ? entry : entry.content;
      const content = raw.trim();
      if (!content || content.length > MAX_STEERING_PROMPT_LENGTH) continue;
      const id = typeof entry === "object" && entry !== null && typeof entry.id === "string" && entry.id.length > 0 ? entry.id : undefined;
      const userMessage: ChatMessage = { role: "user", content };
      messages.push(userMessage);
      this.onEvent?.({ type: "user", turn, message: userMessage, ...(id ? { inputId: id } : {}) });
      committed += 1;
    }
    return committed;
  }

  async run(prompt?: string): Promise<AgentRunResult> {
    if ((prompt !== undefined && prompt.trim().length === 0) || (prompt === undefined && !this.initialMessages.length)) {
      throw new TypeError("Agent prompt must not be empty.");
    }

    let messages: ChatMessage[] = [...this.initialMessages];
    if (
      this.instructions &&
      this.instructions.trim().length > 0 &&
      !messages.some((message) => message.role === "system")
    ) {
      messages.unshift({ role: "system", content: this.instructions });
    }
    if (prompt !== undefined) messages.push({ role: "user", content: prompt });

    let lastUsage: ModelUsage | undefined;
    for (let turn = 1; turn <= this.maxTurns; turn += 1) {
      this.signal?.throwIfAborted();
      if (this.prepareMessages) messages = [...await abortable(Promise.resolve(this.prepareMessages(messages, this.signal)), this.signal)];
      this.signal?.throwIfAborted();
      const response = await abortable(this.model({
        messages,
        tools: this.tools.list(),
        ...(this.onToolInput ? { onToolInput: (delta: ModelToolInputDelta) => { this.signal?.throwIfAborted(); this.onToolInput?.(delta); } } : {}),
        ...(this.onDelta ? { onDelta: (delta: ModelDelta) => { this.signal?.throwIfAborted(); this.onDelta?.(delta); } } : {}),
        ...(this.signal ? { signal: this.signal } : {}),
      }), this.signal);
      this.signal?.throwIfAborted();
      if (!response || typeof response.content !== "string" || !Array.isArray(response.toolCalls)) {
        throw new TypeError("Model client returned an invalid turn.");
      }

      const callIds = new Set<string>();
      for (const call of response.toolCalls) {
        if (!call || typeof call.id !== "string" || call.id.length === 0 || typeof call.name !== "string" || call.name.length === 0 || callIds.has(call.id)) {
          throw new TypeError("Model client returned an invalid tool call.");
        }
        callIds.add(call.id);
      }

      const assistant: ChatMessage = {
        role: "assistant",
        content: response.content,
        toolCalls: response.toolCalls,
        ...(response.reasoning ? { reasoning: response.reasoning } : {}),
        ...(response.reasoningDetails && response.reasoningDetails.length > 0 ? { reasoningDetails: response.reasoningDetails } : {}),
      };
      messages.push(assistant);
      this.onEvent?.({ type: "model", turn, message: assistant });
      lastUsage = response.usage;

      if (response.toolCalls.length === 0) {
        // If user steering arrived while the model was generating its final turn,
        // keep the run open and continue with the steered input(s).
        if (this.commitSteering(turn, messages) > 0) continue;
        return { messages, content: response.content, turns: turn, ...(lastUsage ? { usage: lastUsage } : {}) };
      }

      // Schedule the turn's calls: parallel calls batch up to the concurrency
      // limit, exclusive calls run alone as a barrier. Results stay in call
      // order regardless of completion order.
      const { results, started } = await this.runToolCalls(response.toolCalls, turn);
      // Commit every known outcome before observing cancellation: a completed
      // write must not lose its result merely because a sibling was cancelled.
      response.toolCalls.forEach((call, index) => {
        const result = results[index];
        // Successful results may render structured parts (e.g. an image read).
        // A renderer failure must not lose a completed side effect: record the
        // error as the tool message and keep the outcome sequence intact.
        let rendered: ToolMessageContent | undefined;
        let renderError: string | undefined;
        if (result && !result.failed) {
          try {
            rendered = this.tools.renderResult(call.name, result.output);
          } catch (error) {
            renderError = `Tool "${call.name}" returned an invalid message: ${error instanceof Error ? error.message : "unknown error"}`;
          }
        }
        // A missing result means the call never completed (cancelled before
        // start, or still running); it must surface as a tool error.
        const failed = !result || result.failed || Boolean(renderError);
        const toolMessage: ChatMessage = {
          role: "tool",
          content: rendered?.content ?? renderError ?? (result ? serialize(result.output) : started[index]
            ? "Tool outcome unknown after interruption."
            : "Tool was not started before the run was interrupted."),
          ...(rendered?.parts && rendered.parts.length > 0 ? { parts: rendered.parts } : {}),
          toolCallId: call.id,
          name: call.name,
        };
        messages.push(toolMessage);
        this.onEvent?.({
          type: failed ? "tool_error" : "tool",
          turn,
          message: toolMessage,
          toolName: call.name,
          error: failed ? toolMessage.content : undefined,
        });
      });
      this.signal?.throwIfAborted();
      this.commitSteering(turn, messages);
    }

    throw new AgentTurnLimitError(this.maxTurns);
  }

  /** Execute one turn's tool calls under the concurrency/fence schedule. */
  private async runToolCalls(
    calls: readonly ModelToolCall[],
    turn: number,
  ): Promise<{ results: Array<{ output: unknown; failed: boolean } | undefined>; started: boolean[] }> {
    const results: Array<{ output: unknown; failed: boolean } | undefined> = Array.from({ length: calls.length });
    const started: boolean[] = Array.from({ length: calls.length }, () => false);
    let index = 0;
    while (index < calls.length) {
      // Cancellation stops new work; calls already running are awaited so their
      // real outcomes can be recorded.
      if (this.signal?.aborted) break;
      if (this.tools.get(calls[index].name)?.concurrency === "exclusive") {
        started[index] = true;
        results[index] = await this.invokeTool(calls[index], turn);
        index += 1;
        continue;
      }
      const batch: number[] = [];
      while (index < calls.length && this.tools.get(calls[index].name)?.concurrency !== "exclusive") {
        batch.push(index);
        index += 1;
      }
      let cursor = 0;
      const workers = Array.from({ length: Math.min(this.maxParallelTools, batch.length) }, async () => {
        for (;;) {
          const at = cursor;
          cursor += 1;
          if (at >= batch.length || this.signal?.aborted) return;
          const callIndex = batch[at];
          started[callIndex] = true;
          results[callIndex] = await this.invokeTool(calls[callIndex], turn);
        }
      });
      await Promise.all(workers);
    }
    return { results, started };
  }

  private async invokeTool(call: ModelToolCall, turn: number): Promise<{ output: unknown; failed: boolean }> {
    this.onEvent?.({
      type: "tool_call",
      turn,
      message: { role: "assistant", content: "", toolCalls: [call] },
      toolName: call.name,
    });
    const event: ToolExecutionEvent = {
      toolName: call.name,
      input: call.arguments,
      turn,
      ...(call.id ? { callId: call.id } : {}),
    };
    let output: unknown;
    let failed = false;
    try {
      await this.beforeTool?.(event);
      output = await this.tools.call(call.name, call.arguments, this.approvalHandler(), this.accessMode, { signal: this.signal, callId: call.id, jobs: this.jobs });
    } catch (error) {
      failed = true;
      output = error instanceof Error ? error.message : "Tool execution failed.";
    }
    try {
      await this.afterTool?.({ ...event, output, failed });
    } catch (error) {
      return { output: error instanceof Error ? error.message : "Tool post-execution hook failed.", failed: true };
    }
    return { output, failed };
  }

  /** Wrap the approval handler so concurrent calls prompt one at a time. */
  private approvalHandler(): ApprovalHandler | undefined {
    const handler = this.requestApproval;
    if (!handler) return undefined;
    return async (request) => {
      const run = this.approvalChain.then(() => { this.signal?.throwIfAborted(); request.signal?.throwIfAborted(); return handler(request); });
      this.approvalChain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    };
  }
}
