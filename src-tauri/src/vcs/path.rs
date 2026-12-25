use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use super::model::PathSegment;

enum Parent {
    Missing,
    Root,
    Delta(i64),
}

fn parent_of(conn: &Connection, seq: i64) -> Result<Parent, String> {
    let parent = conn
        .query_row(
            "SELECT parent_id FROM commits WHERE seq = ?1",
            params![seq],
            |r| r.get::<_, Option<i64>>(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    Ok(match parent {
        None => Parent::Missing,
        Some(None) => Parent::Root,
        Some(Some(parent)) => Parent::Delta(parent),
    })
}

struct CommitSteps {
    source: Option<Value>,
    target: Option<Value>,
    doc: Option<Value>,
}

fn steps(conn: &Connection, seq: i64) -> Result<CommitSteps, String> {
    let (source, target, doc): (Option<String>, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT source_steps, target_steps, doc_steps FROM commits WHERE seq = ?1",
            params![seq],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| e.to_string())?;
    Ok(CommitSteps {
        source: source.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
        target: target.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
        doc: doc.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
    })
}

pub(super) fn plan_path(
    conn: &Connection,
    from: &str,
    to: &str,
) -> Result<Vec<PathSegment>, String> {
    let from_seq = from
        .parse::<i64>()
        .map_err(|_| format!("invalid commit id {from}"))?;
    let to_seq = to
        .parse::<i64>()
        .map_err(|_| format!("invalid commit id {to}"))?;

    if from_seq == to_seq {
        if matches!(parent_of(conn, from_seq)?, Parent::Missing) {
            return Err(format!("commit {from} does not exist"));
        }
        return Ok(Vec::new());
    }

    // Walk the `from` side once and collect its ancestors. Then walk `to`
    // upwards until the paths meet. Only parent pointers are read here.
    let mut ancestors: HashSet<i64> = HashSet::new();
    let mut cursor = from_seq;
    loop {
        ancestors.insert(cursor);
        match parent_of(conn, cursor)? {
            Parent::Delta(parent) => cursor = parent,
            Parent::Root => break,
            Parent::Missing => return Err(format!("commit {from} does not exist")),
        }
    }

    let mut cursor = to_seq;
    let lca = loop {
        if ancestors.contains(&cursor) {
            break cursor;
        }
        match parent_of(conn, cursor)? {
            Parent::Delta(parent) => cursor = parent,
            Parent::Root => return Err("commits are not connected".into()),
            Parent::Missing => return Err(format!("commit {to} does not exist")),
        }
    };

    let mut backward: Vec<i64> = Vec::new();
    let mut cursor = from_seq;
    while cursor != lca {
        backward.push(cursor);
        match parent_of(conn, cursor)? {
            Parent::Delta(parent) => cursor = parent,
            Parent::Missing | Parent::Root => {
                return Err("broken parent chain".to_string());
            }
        }
    }

    let mut forward_rev: Vec<i64> = Vec::new();
    let mut cursor = to_seq;
    while cursor != lca {
        forward_rev.push(cursor);
        match parent_of(conn, cursor)? {
            Parent::Delta(parent) => cursor = parent,
            Parent::Missing | Parent::Root => {
                return Err("broken parent chain".to_string());
            }
        }
    }
    forward_rev.reverse();

    let mut result = Vec::with_capacity(backward.len() + forward_rev.len());
    for (direction, seqs) in [("backward", backward), ("forward", forward_rev)] {
        for seq in seqs {
            let steps = steps(conn, seq)?;
            result.push(PathSegment {
                id: seq.to_string(),
                direction: direction.into(),
                source: steps.source,
                target: steps.target,
                doc: steps.doc,
            });
        }
    }
    Ok(result)
}
