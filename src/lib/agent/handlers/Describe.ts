import { AgentSpec } from "../Spec.ts";
import type { AgentHandler } from "./Types.ts";

export const describeHandler: AgentHandler<undefined> = {
    handle() {
        const kinds = AgentSpec.leafKinds.map((kind) => `<kind>${kind}</kind>`).join('');
        const containers = AgentSpec.containerTypes.map((type) => `<type>${type}</type>`).join('');
        const errors = AgentSpec.errorCodes.map((code) => `<error>${code}</error>`).join('');
        return {
            ok: true,
            output: `<agent protocol="${AgentSpec.protocolVersion}"><leaf-kinds>${kinds}</leaf-kinds><container-types>${containers}</container-types><error-codes>${errors}</error-codes></agent>`,
        };
    },
};
