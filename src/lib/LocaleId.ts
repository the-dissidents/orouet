import * as z from "zod/v4-mini";
import { LanguageCodes, type LanguageCode } from "../data/LocaleData";

export const LocaleId = z.tuple([
    z.nullable(z.enum(Object.keys(LanguageCodes) as LanguageCode[])),
    z.nullable(z.string()),
    z.nullable(z.string()),
]);

export type LocaleId = z.infer<typeof LocaleId>;
