import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { AgentRequestEvent } from "./Protocol.ts";
import type { AgentService } from "./Service.ts";

export async function startAgentBridge(service: AgentService): Promise<() => Promise<void>> {
    let disposed = false;
    const unlisten = await listen<AgentRequestEvent>("agent-request", (event) => {
        if (disposed) return;
        const { id, request } = event.payload;
        void (async () => {
            const response = await service.handle(request);
            if (disposed) return;
            try {
                await invoke("agent_respond", { id, response });
            } catch (error) {
                console.warn("failed to respond to agent request", error);
            }
        })();
    });
    return async () => {
        disposed = true;
        unlisten();
    };
}
