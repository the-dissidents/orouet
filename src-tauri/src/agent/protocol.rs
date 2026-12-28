use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "RequestEvent.ts")]
#[serde(rename_all = "camelCase")]
pub struct AgentRequestEvent {
    pub id: u32,
    pub request: AgentRequest,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "File.ts")]
#[serde(rename_all = "camelCase")]
pub struct AgentFile {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "Error.ts")]
#[serde(rename_all = "camelCase")]
pub struct AgentError {
    pub code: AgentErrorCode,
    pub message: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[ts(export, export_to = "ErrorCode.ts")]
#[serde(rename_all = "snake_case")]
pub enum AgentErrorCode {
    InvalidRequest,
    InvalidEdit,
    StaleBase,
    NoDocument,
    UnknownCommit,
    UnknownCluster,
    AmbiguousCluster,
    NoMatches,
    AppUnavailable,
    Internal,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "Response.ts")]
#[serde(rename_all = "camelCase")]
pub struct AgentResponse {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub files: Option<Vec<AgentFile>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub error: Option<AgentError>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "Request.ts")]
#[serde(tag = "method", content = "params", rename_all = "camelCase")]
pub enum AgentRequest {
    Status,
    DocGet(DocGetParams),
    DocClusters(DocClustersParams),
    DocEmptyTarget(DocEmptyTargetParams),
    Find(FindParams),
    Edit(EditParams),
    HistoryLog(HistoryLogParams),
    HistoryShow(HistoryShowParams),
    HistoryDiff(HistoryDiffParams),
    HistoryGoto(HistoryGotoParams),
    Import(ImportParams),
    Skill,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DocGetParams {
    #[serde(default)]
    #[ts(optional)]
    pub commit: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub id: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub offset: Option<u32>,
    pub limit: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DocClustersParams {
    #[serde(default)]
    #[ts(optional)]
    pub commit: Option<String>,
    pub ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct DocEmptyTargetParams {
    #[serde(default)]
    #[ts(optional)]
    pub commit: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub offset: Option<u32>,
    pub limit: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct FindParams {
    pub pattern: String,
    #[serde(default)]
    #[ts(optional)]
    pub side: Option<String>,
    #[serde(default)]
    pub ignore_case: bool,
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    #[ts(optional)]
    pub context: Option<u32>,
    #[serde(default)]
    #[ts(optional)]
    pub offset: Option<u32>,
    pub limit: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct EditParams {
    pub base: String,
    pub xml: String,
    #[serde(default)]
    #[ts(optional)]
    pub label: Option<String>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct HistoryLogParams {
    pub limit: u32,
    #[serde(default)]
    #[ts(optional)]
    pub before: Option<String>,
    #[serde(default)]
    pub raw: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct HistoryShowParams {
    pub commit: String,
    #[serde(default)]
    pub include_doc: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct HistoryDiffParams {
    #[serde(default)]
    #[ts(optional)]
    pub from: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub to: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct HistoryGotoParams {
    pub commit: String,
    pub base: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "camelCase")]
pub struct ImportParams {
    pub xml: String,
    #[serde(default)]
    #[ts(optional)]
    pub path: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub source_language: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub target_language: Option<String>,
}

impl AgentErrorCode {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidRequest => "invalid_request",
            Self::InvalidEdit => "invalid_edit",
            Self::StaleBase => "stale_base",
            Self::NoDocument => "no_document",
            Self::UnknownCommit => "unknown_commit",
            Self::UnknownCluster => "unknown_cluster",
            Self::AmbiguousCluster => "ambiguous_cluster",
            Self::NoMatches => "no_matches",
            Self::AppUnavailable => "app_unavailable",
            Self::Internal => "internal",
        }
    }
}

impl AgentResponse {
    #[must_use]
    pub fn ok(output: impl Into<String>) -> Self {
        Self {
            ok: true,
            output: Some(output.into()),
            commit: None,
            files: None,
            error: None,
        }
    }

    #[must_use]
    pub fn with_commit(mut self, commit: impl Into<String>) -> Self {
        self.commit = Some(commit.into());
        self
    }

    #[must_use]
    pub fn err(code: AgentErrorCode, message: impl Into<String>) -> Self {
        Self {
            ok: false,
            output: None,
            commit: None,
            files: None,
            error: Some(AgentError {
                code,
                message: message.into(),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_round_trip_as_tagged_json() {
        let requests = [
            AgentRequest::Status,
            AgentRequest::Skill,
            AgentRequest::DocGet(DocGetParams {
                commit: Some("2".into()),
                id: Some("container-id".into()),
                offset: Some(1),
                limit: 10,
            }),
            AgentRequest::DocClusters(DocClustersParams {
                commit: None,
                ids: vec!["abc".into()],
            }),
            AgentRequest::DocEmptyTarget(DocEmptyTargetParams {
                commit: None,
                offset: Some(1),
                limit: 10,
            }),
            AgentRequest::Find(FindParams {
                pattern: "term".into(),
                side: Some("target".into()),
                ignore_case: true,
                regex: false,
                context: Some(20),
                offset: None,
                limit: 5,
            }),
            AgentRequest::Edit(EditParams {
                base: "2".into(),
                xml: "<edits/>".into(),
                label: Some("agent:test".into()),
                dry_run: true,
            }),
            AgentRequest::HistoryLog(HistoryLogParams {
                limit: 10,
                before: Some("5".into()),
                raw: false,
            }),
            AgentRequest::HistoryShow(HistoryShowParams {
                commit: "2".into(),
                include_doc: true,
            }),
            AgentRequest::HistoryDiff(HistoryDiffParams {
                from: Some("1".into()),
                to: Some("2".into()),
            }),
            AgentRequest::HistoryGoto(HistoryGotoParams {
                commit: "1".into(),
                base: "2".into(),
            }),
            AgentRequest::Import(ImportParams {
                xml: "<doc/>".into(),
                path: None,
                source_language: Some("en".into()),
                target_language: Some("zh".into()),
            }),
        ];
        for request in requests {
            let json = serde_json::to_string(&request).unwrap();
            let parsed: AgentRequest = serde_json::from_str(&json).unwrap();
            assert_eq!(json, serde_json::to_string(&parsed).unwrap());
        }
    }

    #[test]
    fn errors_serialize_snake_case() {
        let response = AgentResponse::err(AgentErrorCode::StaleBase, "stale");
        let value = serde_json::to_value(response).unwrap();
        assert_eq!(value["ok"], false);
        assert_eq!(value["error"]["code"], "stale_base");
        assert_eq!(AgentErrorCode::NoDocument.as_str(), "no_document");
    }
}
