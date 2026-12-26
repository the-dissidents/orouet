import * as z from "zod/v4-mini";
import { Doc } from "./Schema.ts";
import { LocaleId } from "./LocaleId.ts";
import { TextOptions } from "./TextOptions.ts";

export const SideMeta = z.object({
    language: LocaleId,
    options: TextOptions,
});

export type SideMeta = z.infer<typeof SideMeta>;

export const DocumentData = z.object({
    content: Doc,
    source: SideMeta,
    target: SideMeta,
});

export type DocumentData = z.infer<typeof DocumentData>;
