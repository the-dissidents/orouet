import type { AgentRequest, AgentResponse } from "./Protocol.ts";
import { AgentError, agentErrorResponse } from "./Protocol.ts";
import type { AgentHandler, HandlerContext } from "./handlers/Types.ts";
import { statusHandler } from "./handlers/Status.ts";
import { docGetHandler } from "./handlers/DocGet.ts";
import { docClustersHandler } from "./handlers/DocClusters.ts";
import { docEmptyTargetHandler } from "./handlers/DocEmptyTarget.ts";
import { findHandler } from "./handlers/Find.ts";
import { editHandler } from "./handlers/Edit.ts";
import { historyLogHandler } from "./handlers/HistoryLog.ts";
import { historyShowHandler } from "./handlers/HistoryShow.ts";
import { historyDiffHandler } from "./handlers/HistoryDiff.ts";
import { historyGotoHandler } from "./handlers/HistoryGoto.ts";
import { importHandler } from "./handlers/Import.ts";
import { skillHandler } from "./handlers/Skill.ts";

export type AgentServiceOptions = HandlerContext;

export class AgentService {
    #context: HandlerContext;
    #queue: Promise<unknown> = Promise.resolve();

    constructor(options: AgentServiceOptions) {
        this.#context = options;
    }

    async handle(request: AgentRequest): Promise<AgentResponse> {
        try {
            return await this.#dispatch(request);
        } catch (error) {
            return agentErrorResponse(error);
        }
    }

    async #dispatch(request: AgentRequest): Promise<AgentResponse> {
        switch (request.method) {
            case 'status':
                return await this.#run(statusHandler, undefined);
            case 'docGet':
                return await this.#run(docGetHandler, request.params);
            case 'docClusters':
                return await this.#run(docClustersHandler, request.params);
            case 'docEmptyTarget':
                return await this.#run(docEmptyTargetHandler, request.params);
            case 'find':
                return await this.#run(findHandler, request.params);
            case 'edit':
                return await this.#run(editHandler, request.params);
            case 'historyLog':
                return await this.#run(historyLogHandler, request.params);
            case 'historyShow':
                return await this.#run(historyShowHandler, request.params);
            case 'historyDiff':
                return await this.#run(historyDiffHandler, request.params);
            case 'historyGoto':
                return await this.#run(historyGotoHandler, request.params);
            case 'import':
                return await this.#run(importHandler, request.params);
            case 'skill':
                return await this.#run(skillHandler, undefined);
            default:
                request satisfies never;
                throw new AgentError('invalid_request', 'unknown method');
        }
    }

    async #run<P>(handler: AgentHandler<P>, params: P): Promise<AgentResponse> {
        if (handler.serialize) {
            return await this.#serialize(async () => await handler.handle(this.#context, params));
        }
        return await handler.handle(this.#context, params);
    }

    #serialize<T>(task: () => Promise<T>): Promise<T> {
        const run = this.#queue.then(task, task);
        this.#queue = run.then(() => undefined, () => undefined);
        return run;
    }
}
