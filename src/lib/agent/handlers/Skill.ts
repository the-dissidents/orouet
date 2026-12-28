import { buildSkillFiles } from "../Skill.ts";
import type { AgentHandler } from "./Types.ts";

export const skillHandler: AgentHandler<undefined> = {
    handle() {
        return { ok: true, files: buildSkillFiles() };
    },
};
