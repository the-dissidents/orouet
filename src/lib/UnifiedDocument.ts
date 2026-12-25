import * as z from "zod/v4-mini";
import { Doc } from "./Schema.ts";
import { LocaleId } from "./TextSchema.ts";
import { TextOptions } from "./TextOptions.ts";

export const SideMeta = z.object({
    language: LocaleId,
    options: TextOptions,
});

export type SideMeta = z.infer<typeof SideMeta>;

export const UnifiedDocument = z.object({
    content: Doc,
    source: SideMeta,
    target: SideMeta,
});

export type UnifiedDocument = z.infer<typeof UnifiedDocument>;
