import type { AgentErrorCode } from "./bindings/ErrorCode.ts";
import type { AgentResponse } from "./bindings/Response.ts";

export type { AgentErrorCode } from "./bindings/ErrorCode.ts";
export type { AgentError as AgentErrorPayload } from "./bindings/Error.ts";
export type { AgentFile } from "./bindings/File.ts";
export type { AgentRequest } from "./bindings/Request.ts";
export type { AgentRequestEvent } from "./bindings/RequestEvent.ts";
export type { AgentResponse } from "./bindings/Response.ts";
export type { DocClustersParams } from "./bindings/DocClustersParams.ts";
export type { DocEmptyTargetParams } from "./bindings/DocEmptyTargetParams.ts";
export type { DocGetParams } from "./bindings/DocGetParams.ts";
export type { EditParams } from "./bindings/EditParams.ts";
export type { FindParams } from "./bindings/FindParams.ts";
export type { HistoryDiffParams } from "./bindings/HistoryDiffParams.ts";
export type { HistoryGotoParams } from "./bindings/HistoryGotoParams.ts";
export type { HistoryLogParams } from "./bindings/HistoryLogParams.ts";
export type { HistoryShowParams } from "./bindings/HistoryShowParams.ts";
export type { ImportParams } from "./bindings/ImportParams.ts";

export class AgentError extends Error {
    constructor(readonly code: AgentErrorCode, message: string) {
        super(message);
        this.name = 'AgentError';
    }

    toResponse(): AgentResponse {
        return {
            ok: false,
            error: {
                code: this.code,
                message: this.message,
            },
        };
    }
}

export function agentErrorResponse(error: unknown): AgentResponse {
    if (error instanceof AgentError) return error.toResponse();
    const message = error instanceof Error ? error.message : String(error);
    return {
        ok: false,
        error: { code: 'internal', message },
    };
}
