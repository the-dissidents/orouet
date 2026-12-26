import * as z from "zod/v4-mini";
import { Doc } from "./Schema";
import { LocaleId } from "../LocaleId.ts";
import { TextOptions } from "../TextOptions.ts";



export const Text = z.object({
    content: Doc,
    language: z._default(LocaleId, ['en', null, null]),
    options: TextOptions
});

export type Text = z.infer<typeof Text>;
export type TextJSON = z.input<typeof Text>;
