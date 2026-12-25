import type { Id } from "#lib/legacy/Schema.ts";
import type { Commit } from "#lib/Backend.ts";
import * as z from "zod/v4-mini";

export const BoundaryCondition = z.object({
    // in ms
    delay: z.optional(z.number()),
    selectionSet: z.optional(z.boolean()),
    focusedClusterChange: z.optional(z.boolean()),
    hasLabel: z.optional(z.boolean()),
    fileSaved: z.optional(z.boolean()),
});

export type BoundaryCondition = z.infer<typeof BoundaryCondition>;

/** Sync lookup over an explicitly loaded set. `undefined` means unknown. */
export interface CommitLookup {
    get(id: Id<Commit>): Commit | undefined;
    forwardLinks(id: Id<Commit>): readonly Id<Commit>[] | undefined;
}

export function isBoundary(
    lookup: CommitLookup, current: Id<Commit>,
    direction: 'forward' | 'backward',
    condition: BoundaryCondition = {},
) {
    const from = lookup.get(current);
    // A missing commit means the caller's window is truncated here.
    if (!from) return true;

    if (from.type == 'root')
        return direction == 'forward';

    if (condition.fileSaved && from.attrs.fileSaved) return true;
    if (condition.hasLabel && from.attrs.label) return true;

    let nexts: readonly Id<Commit>[] | undefined;
    if (direction == 'forward') {
        nexts = lookup.forwardLinks(current);
    } else if (from.type == 'delta') {
        nexts = [from.parent];
    } else return true;

    if (!nexts) return true;
    if (nexts.length !== 1) return true;

    const next = lookup.get(nexts[0]);
    if (next?.type !== 'delta') return true;

    if (condition.selectionSet && next.attrs.selectionSet) return true;

    if (condition.delay !== undefined
     && Math.abs(from.attrs.timestamp - next.attrs.timestamp) > condition.delay) return true;
    if (condition.focusedClusterChange
     && next.attrs.currentCluster !== from.attrs.currentCluster) return true;

    return false;
}
