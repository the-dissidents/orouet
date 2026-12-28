import { buildSkillFiles, skillCommandDoc } from "../Skill.ts";
import type { AgentHandler } from "./Types.ts";

export const skillHandler: AgentHandler<undefined> = {
    doc: skillCommandDoc,
    handle() {
        return { ok: true, files: buildSkillFiles() };
    },
};
