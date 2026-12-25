use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct CommitAttrs {
    #[serde(default)]
    pub timestamp: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_cluster: Option<String>,
    #[serde(default)]
    pub file_saved: bool,
    #[serde(default)]
    pub selection_set: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum VcsCommit {
    Root {
        id: String,
        attrs: CommitAttrs,
        seq: i64,
    },
    Delta {
        id: String,
        parent: String,
        attrs: CommitAttrs,
        seq: i64,
    },
    Merge {
        id: String,
        attrs: CommitAttrs,
        seq: i64,
    },
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NewCommit {
    pub id: String,
    pub parent: String,
    pub attrs: CommitAttrs,
    #[serde(default)]
    pub source: Option<Value>,
    #[serde(default)]
    pub target: Option<Value>,
    #[serde(default)]
    pub doc: Option<Value>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportCommit {
    pub id: String,
    pub parent: String,
    pub kind: String,
    pub attrs: CommitAttrs,
    #[serde(default)]
    pub source: Option<Value>,
    #[serde(default)]
    pub target: Option<Value>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportDocument {
    pub initial_commit: String,
    pub current_commit: String,
    pub source: Value,
    pub target: Value,
    pub chats: Value,
    pub commits: Vec<ImportCommit>,
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAttrs {
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub current_cluster: Option<String>,
    #[serde(default)]
    pub file_saved: Option<bool>,
    #[serde(default)]
    pub selection_set: Option<bool>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PathSegment {
    pub id: String,
    pub direction: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc: Option<Value>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OpenSnapshot {
    pub doc_id: String,
    pub path: Option<String>,
    pub initial_commit: String,
    pub latest_commit: String,
    pub current_commit: String,
    pub checkpoint_commit: String,
    pub next_seq: i64,
    pub commit_count: i64,
    pub format: i64,
    pub source: Value,
    pub target: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doc: Option<Value>,
    pub chats: Value,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub summaries: Vec<VcsCommit>,
    pub has_more: bool,
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BoundaryCondition {
    #[serde(default)]
    pub delay: Option<i64>,
    #[serde(default)]
    pub selection_set: Option<bool>,
    #[serde(default)]
    pub focused_cluster_change: Option<bool>,
    #[serde(default)]
    pub has_label: Option<bool>,
    #[serde(default)]
    pub file_saved: Option<bool>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VisibleCommit {
    pub commit: VcsCommit,
    /// Nearest older visible ancestor, even when it is outside the returned page.
    pub parent: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VisiblePage {
    pub entries: Vec<VisibleCommit>,
    pub has_more: bool,
}

impl VcsCommit {
    #[must_use]
    pub fn seq(&self) -> i64 {
        match self {
            Self::Root { seq, .. } | Self::Delta { seq, .. } | Self::Merge { seq, .. } => *seq,
        }
    }

    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Root { .. } => "root",
            Self::Delta { .. } => "delta",
            Self::Merge { .. } => "merge",
        }
    }

    #[must_use]
    pub fn parent(&self) -> Option<i64> {
        match self {
            Self::Delta { parent, .. } => parent.parse().ok(),
            Self::Root { .. } | Self::Merge { .. } => None,
        }
    }

    #[must_use]
    pub fn attrs(&self) -> &CommitAttrs {
        match self {
            Self::Root { attrs, .. } | Self::Delta { attrs, .. } | Self::Merge { attrs, .. } => {
                attrs
            }
        }
    }
}
