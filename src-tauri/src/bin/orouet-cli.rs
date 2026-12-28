use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};

use clap::{Parser, Subcommand};
use orouet_lib::agent::bridge::{discovery_path, AgentDiscovery};
use orouet_lib::agent::protocol::{
    AgentErrorCode, AgentRequest, AgentResponse, DocClustersParams, DocEmptyTargetParams, DocGetParams, EditParams, FindParams,
    HistoryDiffParams, HistoryGotoParams, HistoryLogParams, HistoryShowParams, ImportParams,
};

#[derive(Parser)]
#[command(name = "orouet", about = "Agent CLI for the currently open Orouët document")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Show information about the open document
    Status,
    /// Read the document
    Doc {
        #[command(subcommand)]
        command: DocCommand,
    },
    /// Search phrases in the document
    Find {
        pattern: String,
        #[arg(long)]
        side: Option<String>,
        #[arg(long)]
        ignore_case: bool,
        #[arg(long)]
        regex: bool,
        /// Characters of context before/after each match (default 40)
        #[arg(long)]
        context: Option<u32>,
        #[arg(long)]
        offset: Option<u32>,
        #[arg(long)]
        limit: u32,
    },
    /// Apply an XML edit script from stdin or --file
    Edit {
        #[arg(long)]
        base: String,
        #[arg(long)]
        label: Option<String>,
        #[arg(long)]
        dry_run: bool,
        #[arg(long)]
        file: Option<PathBuf>,
    },
    /// Inspect or move within history
    History {
        #[command(subcommand)]
        command: HistoryCommand,
    },
    /// Import a new document from XML
    Import {
        #[arg(long = "from")]
        from_file: PathBuf,
        #[arg(long)]
        path: Option<PathBuf>,
        #[arg(long)]
        source_locale: Option<String>,
        #[arg(long)]
        target_locale: Option<String>,
    },
    /// Print or install the generated agent skill bundle
    Skill {
        #[arg(long)]
        print: bool,
        #[arg(long)]
        output_dir: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
enum DocCommand {
    /// Read the document or a container's direct content, paged by offset/limit
    Get {
        #[arg(long)]
        commit: Option<String>,
        /// Container ID/prefix to read; omit for the document root
        #[arg(long)]
        id: Option<String>,
        #[arg(long)]
        offset: Option<u32>,
        #[arg(long)]
        limit: u32,
    },
    /// Read one or more clusters by ID
    Clusters {
        #[arg(long)]
        commit: Option<String>,
        #[arg(long = "id", required = true)]
        ids: Vec<String>,
    },
    /// Page through clusters with empty target text
    EmptyTarget {
        #[arg(long)]
        commit: Option<String>,
        #[arg(long)]
        offset: Option<u32>,
        #[arg(long)]
        limit: u32,
    },
}

#[derive(Subcommand)]
enum HistoryCommand {
    /// List commits
    Log {
        #[arg(long)]
        limit: u32,
        #[arg(long)]
        before: Option<String>,
        #[arg(long)]
        raw: bool,
    },
    /// Show one commit
    Show {
        commit: String,
        #[arg(long)]
        doc: bool,
    },
    /// Diff two commits
    Diff {
        from: Option<String>,
        to: Option<String>,
    },
    /// Move the current commit pointer without creating a commit
    Goto {
        #[arg(long)]
        base: String,
        commit: String,
    },
}

fn send_request(request: &AgentRequest) -> Result<AgentResponse, String> {
    let discovery_path = discovery_path();
    let data = fs::read_to_string(&discovery_path)
        .map_err(|e| format!("cannot read {}: {e}; is Orouët running?", discovery_path.display()))?;
    let discovery: AgentDiscovery = serde_json::from_str(&data)
        .map_err(|e| format!("invalid discovery file: {e}"))?;
    let body = serde_json::to_vec(request).map_err(|e| e.to_string())?;
    let mut stream = TcpStream::connect(("127.0.0.1", discovery.port))
        .map_err(|e| format!("cannot connect to Orouët: {e}"))?;
    let request = format!(
        "POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        discovery.token, body.len()
    );
    stream.write_all(request.as_bytes()).map_err(|e| e.to_string())?;
    stream.write_all(&body).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;

    let mut response = Vec::new();
    stream.read_to_end(&mut response).map_err(|e| e.to_string())?;
    let response = String::from_utf8(response).map_err(|e| e.to_string())?;
    let (head, body) = response
        .split_once("\r\n\r\n")
        .ok_or_else(|| "invalid HTTP response from Orouët".to_string())?;
    let status = head.lines().next().unwrap_or_default();
    if !status.contains(" 200 ") {
        let parsed: AgentResponse = serde_json::from_str(body).unwrap_or(AgentResponse {
            ok: false,
            output: None,
            commit: None,
            files: None,
            error: Some(orouet_lib::agent::protocol::AgentError {
                code: AgentErrorCode::AppUnavailable,
                message: format!("bridge returned {status}"),
            }),
        });
        return Ok(parsed);
    }
    serde_json::from_str(body).map_err(|e| format!("invalid response JSON: {e}"))
}

fn read_stdin_or_file(file: Option<&Path>) -> Result<String, String> {
    if let Some(path) = file {
        fs::read_to_string(path)
            .map_err(|e| format!("cannot read {}: {e}", path.display()))
    } else {
        let mut text = String::new();
        std::io::stdin()
            .read_to_string(&mut text)
            .map_err(|e| format!("cannot read stdin: {e}"))?;
        Ok(text)
    }
}

fn exit_code(code: AgentErrorCode) -> i32 {
    match code {
        AgentErrorCode::StaleBase => 3,
        AgentErrorCode::NoDocument | AgentErrorCode::AppUnavailable => 4,
        _ => 2,
    }
}

fn write_skill_files(files: &[orouet_lib::agent::protocol::AgentFile], output_dir: &Path) -> Result<(), String> {
    for file in files {
        let path = output_dir.join(&file.path);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(&path, &file.content).map_err(|e| {
            format!("cannot write {}: {e}", path.display())
        })?;
    }
    Ok(())
}

fn main() {
    let cli = Cli::parse();
    let mut print_skill = false;
    let mut skill_dir: Option<PathBuf> = None;
    let request = match cli.command {
        Command::Status => AgentRequest::Status,
        Command::Doc { command } => match command {
            DocCommand::Get { commit, id, offset, limit } => AgentRequest::DocGet(DocGetParams {
                commit,
                id,
                offset,
                limit,
            }),
            DocCommand::Clusters { commit, ids } => AgentRequest::DocClusters(DocClustersParams {
                commit,
                ids,
            }),
            DocCommand::EmptyTarget { commit, offset, limit } => AgentRequest::DocEmptyTarget(DocEmptyTargetParams {
                commit,
                offset,
                limit,
            }),
        },
        Command::Find { pattern, side, ignore_case, regex, context, offset, limit } => AgentRequest::Find(FindParams {
            pattern,
            side,
            ignore_case,
            regex,
            context,
            offset,
            limit,
        }),
        Command::Edit { base, label, dry_run, file } => {
            let xml = match read_stdin_or_file(file.as_deref()) {
                Ok(xml) => xml,
                Err(error) => {
                    eprintln!("error: {error}");
                    std::process::exit(1);
                }
            };
            AgentRequest::Edit(EditParams { base, xml, label, dry_run })
        }
        Command::History { command } => match command {
            HistoryCommand::Log { limit, before, raw } => AgentRequest::HistoryLog(HistoryLogParams { limit, before, raw }),
            HistoryCommand::Show { commit, doc } => AgentRequest::HistoryShow(HistoryShowParams { commit, include_doc: doc }),
            HistoryCommand::Diff { from, to } => AgentRequest::HistoryDiff(HistoryDiffParams { from, to }),
            HistoryCommand::Goto { base, commit } => AgentRequest::HistoryGoto(HistoryGotoParams { commit, base }),
        },
        Command::Import { from_file, path, source_locale, target_locale } => {
            let xml = match fs::read_to_string(&from_file) {
                Ok(xml) => xml,
                Err(error) => {
                    eprintln!("error: cannot read {}: {error}", from_file.display());
                    std::process::exit(1);
                }
            };
            AgentRequest::Import(ImportParams {
                xml,
                path: path.map(|p| p.to_string_lossy().to_string()),
                source_language: source_locale,
                target_language: target_locale,
            })
        }
        Command::Skill { print, output_dir } => {
            print_skill = print || output_dir.is_none();
            skill_dir = output_dir;
            AgentRequest::Skill
        }
    };

    let response = match send_request(&request) {
        Ok(response) => response,
        Err(error) => {
            eprintln!("error: {error}");
            std::process::exit(4);
        }
    };

    if response.ok {
        if let Some(files) = &response.files {
            if let Some(dir) = &skill_dir {
                if let Err(error) = write_skill_files(files, dir) {
                    eprintln!("error: {error}");
                    std::process::exit(1);
                }
                println!("wrote {} skill files to {}", files.len(), dir.display());
            }
            if print_skill {
                if let Some(skill) = files.iter().find(|f| f.path == "SKILL.md") {
                    print!("{}", skill.content);
                }
            }
        }
        if let Some(output) = &response.output {
            println!("{output}");
        }
    } else if let Some(error) = &response.error {
        eprintln!("error[{}]: {}", error.code.as_str(), error.message);
        std::process::exit(exit_code(error.code));
    } else {
        eprintln!("error: unknown failure");
        std::process::exit(1);
    }
}
