import { describe, expect, it } from "vitest";
import { parsePlainTextBlocks } from "#lib/component/documentview/PasteHandler.ts";

describe("paste parsing", () => {
    it("splits plain text into paragraph blocks", () => {
        expect(parsePlainTextBlocks('single paragraph').map((b) => b.textContent)).toEqual(['single paragraph']);
        expect(parsePlainTextBlocks('one\n\ntwo\n\nthree').map((b) => b.textContent)).toEqual(['one', 'two', 'three']);
        expect(parsePlainTextBlocks('one\ntwo').map((b) => b.textContent)).toEqual(['one', 'two']);
        expect(parsePlainTextBlocks('   ')).toEqual([]);
    });
});
