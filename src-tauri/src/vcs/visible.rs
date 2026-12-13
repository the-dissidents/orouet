use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};

use super::db::load_summaries_page;
use super::model::{BoundaryCondition, VcsCommit, VisibleCommit, VisiblePage};

const BLOCK: i64 = 512;
/// Hard cap on raw commits examined for one graph window.
const MAX_SCAN: usize = 20_000;

enum ChildAgg {
    One {
        kind: String,
        timestamp: i64,
        selection_set: bool,
        current_cluster: Option<String>,
    },
    Many,
}

fn child_agg(conn: &Connection, seq: i64) -> Result<Option<ChildAgg>, String> {
    let mut stmt = conn
        .prepare_cached(
            "SELECT kind, timestamp, selection_set, current_cluster
             FROM commits WHERE parent_id = ?1 ORDER BY seq ASC LIMIT 2",
        )
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![seq]).map_err(|e| e.to_string())?;

    let Some(row) = rows.next().map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let one = ChildAgg::One {
        kind: row.get(0).map_err(|e| e.to_string())?,
        timestamp: row.get(1).map_err(|e| e.to_string())?,
        selection_set: row.get::<_, i64>(2).map_err(|e| e.to_string())? != 0,
        current_cluster: row.get(3).map_err(|e| e.to_string())?,
    };
    let many = rows.next().map_err(|e| e.to_string())?.is_some();
    Ok(Some(if many { ChildAgg::Many } else { one }))
}

fn is_boundary(
    condition: &BoundaryCondition,
    forced: &HashSet<i64>,
    commit: &VcsCommit,
    child: Option<&ChildAgg>,
) -> bool {
    if forced.contains(&commit.seq()) || commit.kind() == "root" {
        return true;
    }

    let attrs = commit.attrs();
    if condition.file_saved == Some(true) && attrs.file_saved {
        return true;
    }
    if condition.has_label == Some(true)
        && attrs
            .label
            .as_deref()
            .is_some_and(|label| !label.is_empty())
    {
        return true;
    }

    let Some(child) = child else {
        // Zero children are always boundaries.
        return true;
    };
    let ChildAgg::One {
        kind,
        timestamp,
        selection_set,
        current_cluster,
    } = child
    else {
        return true;
    };

    if kind != "delta" {
        return true;
    }
    if condition.selection_set == Some(true) && *selection_set {
        return true;
    }
    if let Some(delay) = condition.delay {
        if (attrs.timestamp - *timestamp).abs() > delay {
            return true;
        }
    }
    if condition.focused_cluster_change == Some(true) && current_cluster != &attrs.current_cluster {
        return true;
    }
    false
}

/// Filter a history page down to the commits the graph should display. Only
/// these commits cross the IPC boundary; the raw keystroke history stays here.
pub(super) fn visible_history(
    conn: &Connection,
    condition: &BoundaryCondition,
    forced: &HashSet<i64>,
    before: Option<i64>,
    limit: usize,
) -> Result<VisiblePage, String> {
    let limit = limit.max(1);
    let mut cursor = before;
    let mut scanned: Vec<(VcsCommit, bool)> = Vec::new();
    let mut visible_count = 0usize;
    let mut remaining_forced = forced.clone();
    let mut exhausted = false;
    let mut enough = false;

    'scan: loop {
        let (mut page, has_more) =
            load_summaries_page(conn, cursor, None, BLOCK).map_err(|e| e.to_string())?;
        page.reverse();
        if page.is_empty() {
            exhausted = true;
            break;
        }

        for commit in page {
            cursor = Some(commit.seq());
            let child = child_agg(conn, commit.seq())?;
            let visible = is_boundary(condition, forced, &commit, child.as_ref());
            remaining_forced.remove(&commit.seq());
            scanned.push((commit, visible));
            if visible {
                visible_count += 1;
            }
            if visible_count > limit && remaining_forced.is_empty() {
                enough = true;
                break 'scan;
            }
            if scanned.len() >= MAX_SCAN {
                break 'scan;
            }
        }

        if !has_more {
            exhausted = true;
            break;
        }
    }

    // `scanned` is newest-first. Walk it oldest-first so each commit's nearest
    // visible ancestor is already known when we reach its child.
    let mut ancestor: HashMap<i64, Option<i64>> = HashMap::new();
    let mut entries: Vec<VisibleCommit> = Vec::new();
    for (commit, visible) in scanned.iter().rev() {
        let parent_ancestor = commit
            .parent()
            .and_then(|parent| ancestor.get(&parent).copied().flatten());
        if *visible {
            entries.push(VisibleCommit {
                commit: commit.clone(),
                parent: parent_ancestor.map(|seq| seq.to_string()),
            });
            ancestor.insert(commit.seq(), Some(commit.seq()));
        } else {
            ancestor.insert(commit.seq(), parent_ancestor);
        }
    }

    // Keep the newest `limit` visible commits, plus any forced older commits.
    // The extra one (if any) has already been used to resolve the oldest kept
    // commit's parent.
    if entries.len() > limit {
        let keep_from = entries.len() - limit;
        let cutoff = entries[keep_from].commit.seq();
        entries
            .retain(|entry| entry.commit.seq() >= cutoff || forced.contains(&entry.commit.seq()));
    }

    Ok(VisiblePage {
        entries,
        has_more: enough || !exhausted,
    })
}
