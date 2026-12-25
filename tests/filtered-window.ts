import { isBoundary, type BoundaryCondition } from "#lib/Boundary.ts";
import type { Commit, DeltaCommit, RootCommit } from "#lib/Backend.ts";
import type { Id } from "#lib/legacy/Schema.ts";
import type { HistoryWindow } from "#lib/VersionControl.ts";
import type { FakeVersionControl } from "./fake-version-control";

/** Mirrors the boundary-filtered window returned by `vcs_visible_history`. */
export function filteredWindow(
    vc: FakeVersionControl,
    condition: BoundaryCondition = {},
    extra: readonly Id<Commit>[] = [],
): HistoryWindow {
    const visible = new Set<Id<Commit>>([vc.initialCommit, ...extra]);

    for (const id of vc.sortedCommits) {
        if (!vc.isDelta(id)) continue;
        if (isBoundary(vc, id, 'forward', condition)) visible.add(id);
    }
    for (const id of extra) visible.add(id);

    const visibleParent = new Map<Id<Commit>, Id<Commit>>();
    for (const id of visible) {
        if (id === vc.initialCommit) continue;
        const commit = vc.get(id);
        if (commit.type !== 'delta') continue;

        let parent = commit.parent;
        while (!visible.has(parent)) {
            const older = vc.get(parent);
            if (!older || older.type !== 'delta') break;
            parent = older.parent;
        }
        if (visible.has(parent) && parent !== id) visibleParent.set(id, parent);
    }

    const sorted = vc.sortedCommits.filter((id) => visible.has(id));
    return {
        initialCommit: vc.initialCommit,
        latestCommit: vc.latestCommit,
        sortedCommits: sorted,
        hasOlder: false,
        get<C extends Commit>(id: Id<C>) {
            return visible.has(id) ? vc.get(id) : undefined;
        },
        visibleParent(id) {
            return visibleParent.get(id);
        },
        isDelta(id): id is Id<DeltaCommit> {
            return visible.has(id) && vc.isDelta(id);
        },
        isRoot(id): id is Id<RootCommit> {
            return visible.has(id) && vc.isRoot(id);
        },
    };
}
