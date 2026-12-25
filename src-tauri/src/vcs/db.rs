use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use super::model::{CommitAttrs, VcsCommit};

pub(super) fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

pub(super) fn new_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{}-{}-{}", now_ms(), std::process::id(), n)
}

pub(super) fn ensure_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        r"
        -- Documents are single files; WAL would leave -wal/-shm files beside
        -- them in the user's directory.
        PRAGMA journal_mode = DELETE;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
        PRAGMA synchronous = NORMAL;

        CREATE TABLE IF NOT EXISTS document (
            id                TEXT PRIMARY KEY,
            initial_commit    INTEGER NOT NULL,
            current_commit    INTEGER NOT NULL,
            checkpoint_commit INTEGER NOT NULL,
            format            INTEGER NOT NULL DEFAULT 1,
            source_json       TEXT NOT NULL,
            target_json       TEXT NOT NULL,
            doc_json          TEXT,
            chats_json        TEXT NOT NULL DEFAULT '[]',
            created_at        INTEGER NOT NULL,
            updated_at        INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS commits (
            seq              INTEGER PRIMARY KEY AUTOINCREMENT,
            kind             TEXT NOT NULL,
            parent_id        INTEGER,
            timestamp        INTEGER NOT NULL,
            label            TEXT,
            current_cluster  TEXT,
            file_saved       INTEGER NOT NULL DEFAULT 0,
            selection_set    INTEGER NOT NULL DEFAULT 0,
            source_steps     TEXT,
            target_steps     TEXT,
            doc_steps        TEXT
        );

        CREATE INDEX IF NOT EXISTS commits_parent_idx ON commits(parent_id);
        ",
    )?;

    // Existing files predate the unified single-document format.
    ensure_column(conn, "document", "format", "INTEGER NOT NULL DEFAULT 1")?;
    ensure_column(conn, "document", "doc_json", "TEXT")?;
    ensure_column(conn, "commits", "doc_steps", "TEXT")?;
    Ok(())
}

fn ensure_column(
    conn: &Connection,
    table: &str,
    column: &str,
    definition: &str,
) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let exists = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .iter()
        .any(|name| name == column);
    drop(stmt);
    if !exists {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"),
            [],
        )?;
    }
    Ok(())
}

pub(super) fn document_exists(conn: &Connection) -> rusqlite::Result<bool> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM document", [], |r| r.get(0))?;
    Ok(count > 0)
}

pub(super) fn insert_root(conn: &Connection, timestamp: i64) -> rusqlite::Result<i64> {
    conn.execute(
        "INSERT INTO commits (kind, parent_id, timestamp) VALUES ('root', NULL, ?1)",
        params![timestamp],
    )?;
    Ok(conn.last_insert_rowid())
}

pub(super) fn insert_document(
    conn: &Connection,
    id: &str,
    initial: i64,
    source: &Value,
    target: &Value,
    chats: &Value,
    timestamp: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO document
            (id, initial_commit, current_commit, checkpoint_commit,
             source_json, target_json, chats_json, created_at, updated_at)
         VALUES (?1, ?2, ?2, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![
            id,
            initial,
            serde_json::to_string(source).unwrap_or_else(|_| "null".into()),
            serde_json::to_string(target).unwrap_or_else(|_| "null".into()),
            serde_json::to_string(chats).unwrap_or_else(|_| "[]".into()),
            timestamp
        ],
    )?;
    Ok(())
}

pub(super) fn insert_document_unified(
    conn: &Connection,
    id: &str,
    initial: i64,
    doc: &Value,
    chats: &Value,
    timestamp: i64,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO document
            (id, initial_commit, current_commit, checkpoint_commit, format,
             source_json, target_json, doc_json, chats_json, created_at, updated_at)
         VALUES (?1, ?2, ?2, ?2, 2, 'null', 'null', ?3, ?4, ?5, ?5)",
        params![
            id,
            initial,
            serde_json::to_string(doc).unwrap_or_else(|_| "null".into()),
            serde_json::to_string(chats).unwrap_or_else(|_| "[]".into()),
            timestamp
        ],
    )?;
    Ok(())
}

fn commit_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<VcsCommit> {
    let seq: i64 = row.get("seq")?;
    let id = seq.to_string();
    let kind: String = row.get("kind")?;
    let attrs = CommitAttrs {
        timestamp: row.get("timestamp")?,
        label: row.get("label")?,
        current_cluster: row.get("current_cluster")?,
        file_saved: row.get::<_, i64>("file_saved")? != 0,
        selection_set: row.get::<_, i64>("selection_set")? != 0,
    };
    match kind.as_str() {
        "root" => Ok(VcsCommit::Root { id, attrs, seq }),
        "delta" => Ok(VcsCommit::Delta {
            id,
            parent: row.get::<_, i64>("parent_id")?.to_string(),
            attrs,
            seq,
        }),
        "merge" => Ok(VcsCommit::Merge { id, attrs, seq }),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

const SUMMARY_COLUMNS: &str = "SELECT seq, kind, parent_id, timestamp, label, current_cluster,
            file_saved, selection_set
     FROM commits";

/// Load a contiguous page. `after` is exclusive and selects forward pages;
/// `before` is exclusive and selects backward pages. Results are ascending.
pub(super) fn load_summaries_page(
    conn: &Connection,
    before: Option<i64>,
    after: Option<i64>,
    limit: i64,
) -> rusqlite::Result<(Vec<VcsCommit>, bool)> {
    let limit = limit.max(1);
    let mut summaries = if let Some(after) = after {
        let mut stmt = conn.prepare(&format!(
            "{SUMMARY_COLUMNS} WHERE seq > ?1 ORDER BY seq ASC LIMIT ?2"
        ))?;
        let rows = stmt.query_map(params![after, limit + 1], commit_from_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    } else {
        let mut stmt = conn.prepare(&format!(
            "{SUMMARY_COLUMNS} WHERE (?1 IS NULL OR seq < ?1) ORDER BY seq DESC LIMIT ?2"
        ))?;
        let mut rows = stmt
            .query_map(params![before, limit + 1], commit_from_row)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.reverse();
        rows
    };

    let has_more = summaries.len() > usize::try_from(limit).unwrap_or(usize::MAX);
    if has_more {
        // For forward pages the extra row is at the end; for backward pages
        // it was reversed to the front.
        if after.is_some() {
            summaries.pop();
        } else {
            summaries.remove(0);
        }
    }
    Ok((summaries, has_more))
}

pub(super) fn load_commit(conn: &Connection, seq: i64) -> rusqlite::Result<Option<VcsCommit>> {
    conn.query_row(
        &format!("{SUMMARY_COLUMNS} WHERE seq = ?1"),
        params![seq],
        commit_from_row,
    )
    .optional()
}

pub(super) fn load_children(conn: &Connection, seq: i64) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT seq FROM commits WHERE parent_id = ?1 ORDER BY seq ASC")?;
    let rows = stmt.query_map(params![seq], |r| r.get::<_, i64>(0))?;
    rows.map(|r| r.map(|s| s.to_string())).collect()
}

#[cfg(test)]
pub(super) fn load_summaries(conn: &Connection) -> rusqlite::Result<Vec<VcsCommit>> {
    let mut stmt = conn.prepare(&format!("{SUMMARY_COLUMNS} ORDER BY seq ASC"))?;
    let rows = stmt.query_map([], commit_from_row)?;
    rows.collect()
}
