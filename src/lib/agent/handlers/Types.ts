import type { AgentResponse } from "../Protocol.ts";
import type { DocumentContext } from "../../DocumentContext.svelte.ts";

export type HandlerContext = {
    getContext: () => DocumentContext | undefined;
    setContext?: (context: DocumentContext, path?: string) => void;
};

export type AgentHandler<Params = undefined> = {
    readonly serialize?: boolean;
    /** Markdown documentation for this command, included in the generated skill. */
    readonly doc: string;
    handle(ctx: HandlerContext, params: Params): Promise<AgentResponse> | AgentResponse;
};
