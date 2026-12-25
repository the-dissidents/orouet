use rusqlite::{params, Connection};
use serde_json::Value;

use super::db::{
    ensure_schema, insert_document, insert_root, load_children, load_commit, load_summaries,
    load_summaries_page,
};
use super::document::{append_commit_into, import_document_into, VcsDocument};
use super::model::{
    BoundaryCondition, CommitAttrs, ImportCommit, ImportDocument, NewCommit, VcsCommit,
};
use super::path::plan_path;
use super::visible::{find_boundary, visible_history};

fn add_delta_at(conn: &Connection, seq: i64, parent: i64, timestamp: i64) {
    conn.execute(
        "INSERT INTO commits (seq, kind, parent_id, timestamp)
             VALUES (?1, 'delta', ?2, ?3)",
        params![seq, parent, timestamp],
    )
    .unwrap();
}

fn add_delta(conn: &Connection, seq: i64, parent: i64) {
    add_delta_at(conn, seq, parent, 0);
}

#[test]
fn schema_and_paths() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    insert_root(&conn, 0).unwrap();
    add_delta(&conn, 2, 1);
    add_delta(&conn, 3, 2);
    add_delta(&conn, 4, 1);

    let summaries = load_summaries(&conn).unwrap();
    assert_eq!(summaries.len(), 4);
    assert!(matches!(summaries[0], VcsCommit::Root { .. }));

    let back = plan_path(&conn, "3", "2").unwrap();
    assert_eq!(
        back.iter()
            .map(|s| (s.id.as_str(), s.direction.as_str()))
            .collect::<Vec<_>>(),
        vec![("3", "backward")]
    );

    let forward = plan_path(&conn, "2", "3").unwrap();
    assert_eq!(
        forward
            .iter()
            .map(|s| (s.id.as_str(), s.direction.as_str()))
            .collect::<Vec<_>>(),
        vec![("3", "forward")]
    );

    let branch = plan_path(&conn, "3", "4").unwrap();
    assert_eq!(
        branch
            .iter()
            .map(|s| (s.id.as_str(), s.direction.as_str()))
            .collect::<Vec<_>>(),
        vec![("3", "backward"), ("2", "backward"), ("4", "forward")]
    );

    assert!(plan_path(&conn, "3", "3").unwrap().is_empty());
    assert!(plan_path(&conn, "missing", "2").is_err());
}

fn commit_seq(commit: &VcsCommit) -> i64 {
    match commit {
        VcsCommit::Root { seq, .. }
        | VcsCommit::Delta { seq, .. }
        | VcsCommit::Merge { seq, .. } => *seq,
    }
}

#[test]
fn history_pages_in_both_directions() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    insert_root(&conn, 0).unwrap();
    for seq in 2..=5 {
        add_delta(&conn, seq, seq - 1);
    }

    let ids = |page: Vec<VcsCommit>| page.iter().map(commit_seq).collect::<Vec<_>>();

    let (page, has_more) = load_summaries_page(&conn, Some(6), None, 2).unwrap();
    assert_eq!(ids(page), vec![4, 5]);
    assert!(has_more);

    let (page, has_more) = load_summaries_page(&conn, Some(4), None, 10).unwrap();
    assert_eq!(ids(page), vec![1, 2, 3]);
    assert!(!has_more);

    let (page, has_more) = load_summaries_page(&conn, None, Some(2), 2).unwrap();
    assert_eq!(ids(page), vec![3, 4]);
    assert!(has_more);
}

#[test]
fn visible_history_filters_fine_grained_commits() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    insert_root(&conn, 0).unwrap();
    for (seq, timestamp) in [(2, 100), (3, 200), (4, 1000), (5, 1100)] {
        add_delta_at(&conn, seq, seq - 1, timestamp);
    }

    let condition = BoundaryCondition {
        delay: Some(500),
        ..Default::default()
    };
    let forced = std::collections::HashSet::new();
    let page = visible_history(&conn, &condition, &forced, None, 10).unwrap();

    let describe = |page: &super::model::VisiblePage| {
        page.entries
            .iter()
            .map(|e| (e.commit.seq(), e.parent.clone()))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        describe(&page),
        vec![(1, None), (3, Some("1".into())), (5, Some("3".into()))]
    );
    assert!(!page.has_more);

    let page = visible_history(&conn, &condition, &forced, None, 2).unwrap();
    assert_eq!(
        describe(&page),
        vec![(3, Some("1".into())), (5, Some("3".into()))]
    );
    assert!(page.has_more);
}

#[test]
fn visible_history_includes_forced_commits_in_edges() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    insert_root(&conn, 0).unwrap();
    for seq in 2..=5 {
        add_delta_at(&conn, seq, seq - 1, seq * 100);
    }

    let condition = BoundaryCondition {
        delay: Some(500),
        ..Default::default()
    };
    let forced = std::collections::HashSet::from([2]);
    let page = visible_history(&conn, &condition, &forced, None, 10).unwrap();
    let entries = page
        .entries
        .iter()
        .map(|e| (e.commit.seq(), e.parent.clone()))
        .collect::<Vec<_>>();

    assert_eq!(
        entries,
        vec![(1, None), (2, Some("1".into())), (5, Some("2".into()))]
    );
}

#[test]
fn find_boundary_walks_graph() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    insert_root(&conn, 0).unwrap();
    for (seq, timestamp) in [(2, 100), (3, 200), (4, 1000), (5, 1100)] {
        add_delta_at(&conn, seq, seq - 1, timestamp);
    }

    let condition = BoundaryCondition {
        delay: Some(500),
        ..Default::default()
    };
    assert_eq!(
        find_boundary(&conn, &condition, "5", "backward").unwrap(),
        Some("4".into())
    );
    assert_eq!(
        find_boundary(&conn, &condition, "4", "backward").unwrap(),
        Some("2".into())
    );
    assert_eq!(
        find_boundary(&conn, &condition, "3", "forward").unwrap(),
        Some("5".into())
    );
    assert_eq!(
        find_boundary(&conn, &condition, "5", "forward").unwrap(),
        None
    );
}

#[test]
fn commit_and_children_lookup() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    insert_root(&conn, 0).unwrap();
    add_delta(&conn, 2, 1);
    add_delta(&conn, 3, 1);

    assert!(matches!(
        load_commit(&conn, 1).unwrap(),
        Some(VcsCommit::Root { seq: 1, .. })
    ));
    assert!(load_commit(&conn, 99).unwrap().is_none());
    assert_eq!(load_children(&conn, 1).unwrap(), vec!["2", "3"]);
}

#[test]
fn import_bulk_inserts_and_indexes() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    let commit = |id: &str, parent: &str, timestamp: i64| ImportCommit {
        id: id.into(),
        parent: parent.into(),
        kind: "delta".into(),
        attrs: CommitAttrs {
            timestamp,
            ..Default::default()
        },
        source: Some(serde_json::json!({ "steps": [], "invertedSteps": [] })),
        target: None,
    };
    let document = ImportDocument {
        initial_commit: "initial".into(),
        current_commit: "c2".into(),
        source: Value::Null,
        target: Value::Null,
        chats: Value::Array(vec![]),
        commits: vec![
            commit("c1", "initial", 1),
            commit("c2", "c1", 2),
            commit("b1", "initial", 3),
        ],
    };

    let (doc_id, initial) = import_document_into(&conn, &document).unwrap();
    assert!(!doc_id.is_empty());
    assert_eq!(initial, 1);

    let current: i64 = conn
        .query_row("SELECT current_commit FROM document", [], |r| r.get(0))
        .unwrap();
    assert_eq!(current, 3);

    let summaries = load_summaries(&conn).unwrap();
    assert_eq!(summaries.len(), 4);

    let path = plan_path(&conn, "3", "4").unwrap();
    assert_eq!(
        path.iter()
            .map(|s| (s.id.as_str(), s.direction.as_str()))
            .collect::<Vec<_>>(),
        vec![("3", "backward"), ("2", "backward"), ("4", "forward")]
    );
}

#[test]
fn import_rejects_unknown_parent() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    let document = ImportDocument {
        initial_commit: "initial".into(),
        current_commit: "initial".into(),
        source: Value::Null,
        target: Value::Null,
        chats: Value::Array(vec![]),
        commits: vec![ImportCommit {
            id: "orphan".into(),
            parent: "missing".into(),
            kind: "delta".into(),
            attrs: CommitAttrs::default(),
            source: None,
            target: None,
        }],
    };

    assert!(import_document_into(&conn, &document).is_err());
}

#[test]
fn append_updates_current() {
    let conn = Connection::open_in_memory().unwrap();
    ensure_schema(&conn).unwrap();
    let initial = insert_root(&conn, 0).unwrap();
    insert_document(
        &conn,
        "doc",
        initial,
        &Value::Null,
        &Value::Null,
        &Value::Array(vec![]),
        0,
    )
    .unwrap();

    let first = NewCommit {
        id: "2".into(),
        parent: "1".into(),
        attrs: CommitAttrs {
            timestamp: 1,
            ..Default::default()
        },
        source: Some(serde_json::json!({ "steps": [], "invertedSteps": [] })),
        target: None,
        doc: None,
    };
    let summary = append_commit_into(&conn, first).unwrap();
    assert!(matches!(summary, VcsCommit::Delta { id, .. } if id == "2"));

    let second = NewCommit {
        id: "3".into(),
        parent: "2".into(),
        attrs: CommitAttrs {
            timestamp: 2,
            ..Default::default()
        },
        source: None,
        target: Some(serde_json::json!({ "steps": [], "invertedSteps": [] })),
        doc: None,
    };
    let summary = append_commit_into(&conn, second).unwrap();
    assert!(matches!(summary, VcsCommit::Delta { id, .. } if id == "3"));

    let current: i64 = conn
        .query_row("SELECT current_commit FROM document", [], |r| r.get(0))
        .unwrap();
    assert_eq!(current, 3);
}

#[test]
fn commit_serializes_as_tagged_union() {
    let commit = VcsCommit::Delta {
        id: "2".into(),
        parent: "1".into(),
        attrs: CommitAttrs {
            timestamp: 1,
            ..Default::default()
        },
        seq: 2,
    };
    let value = serde_json::to_value(commit).unwrap();

    assert_eq!(value["type"], "delta");
    assert_eq!(value["id"], "2");
    assert_eq!(value["parent"], "1");
    assert_eq!(value["seq"], 2);
}


#[test]
fn unified_document_round_trip_and_path() {
    let doc = serde_json::json!({
        "content": { "type": "doc", "content": [] },
        "source": {},
        "target": {}
    });
    let document = VcsDocument::create_unified(None, &doc, &serde_json::json!([])).unwrap();
    let snapshot = document.snapshot().unwrap();
    assert_eq!(snapshot.format, 2);
    assert_eq!(snapshot.doc.as_ref(), Some(&doc));
    assert_eq!(snapshot.initial_commit, "1");

    let doc2 = serde_json::json!({
        "content": { "type": "doc", "content": [] },
        "source": {},
        "target": { "changed": true }
    });
    let commit = NewCommit {
        id: "2".into(),
        parent: "1".into(),
        attrs: CommitAttrs {
            timestamp: 1,
            ..Default::default()
        },
        source: None,
        target: None,
        doc: Some(serde_json::json!({ "steps": [], "invertedSteps": [] })),
    };
    document.append(commit).unwrap();
    let path = document.plan_path("1", "2").unwrap();
    assert_eq!(path.len(), 1);
    assert!(path[0].doc.is_some());
    assert!(path[0].source.is_none());

    document.save_checkpoint_unified("2", &doc2, &serde_json::json!([])).unwrap();
    let snapshot = document.snapshot().unwrap();
    assert_eq!(snapshot.current_commit, "2");
    assert_eq!(snapshot.doc.as_ref(), Some(&doc2));
}


#[test]
fn convert_legacy_document_to_unified() {
    let mut document = VcsDocument::create(
        None,
        &serde_json::json!({ "content": { "type": "doc", "content": [] } }),
        &serde_json::json!({ "content": { "type": "doc", "content": [] } }),
        &serde_json::json!([]),
    )
    .unwrap();
    assert_eq!(document.snapshot().unwrap().format, 1);

    let doc = serde_json::json!({
        "content": { "type": "doc", "content": [] },
        "source": {},
        "target": {}
    });
    document
        .convert_to_unified(&doc, &serde_json::json!([]))
        .unwrap();
    let snapshot = document.snapshot().unwrap();
    assert_eq!(snapshot.format, 2);
    assert_eq!(snapshot.doc.as_ref(), Some(&doc));
    assert_eq!(snapshot.initial_commit, snapshot.current_commit);
    assert!(document.convert_to_unified(&doc, &serde_json::json!([])).is_err());
}
