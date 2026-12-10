//! Claude Code's one-shot structured call (GB2-Z31YHP). Glassbox owns every argument so a profile cannot
//! re-enable tools or put the diff on the command line.

use std::path::Path;
use std::time::Duration;

use serde::Deserialize;
use tokio::process::Command;

use super::{Failure, MAX_MESSAGE_BYTES, Outcome, ProviderError, exchange};

pub(crate) const REVIEW_SCHEMA: &str = r#"{"type":"object","properties":{"text":{"type":"string"}},"required":["text"],"additionalProperties":false}"#;

#[derive(Deserialize)]
struct StructuredReply {
    #[serde(rename = "type")]
    kind: Option<String>,
    subtype: Option<String>,
    is_error: bool,
    api_error_status: Option<u16>,
    structured_output: Option<StructuredText>,
}

impl StructuredReply {
    fn reported_api_failure(&self) -> Option<Failure> {
        if !self.is_error
            || self.kind.as_deref() != Some("result")
            || self.subtype.as_deref() != Some("success")
        {
            return None;
        }
        match self.api_error_status? {
            401 | 403 => Some(Failure::AuthenticationRequired),
            400 | 404 | 413 | 422 => Some(Failure::RequestRejected),
            429 | 502 | 503 | 504 | 529 => Some(Failure::Unavailable),
            _ => None,
        }
    }
}

#[derive(Deserialize)]
pub(crate) struct StructuredText {
    pub(crate) text: String,
}

pub(crate) async fn generate(
    executable: &Path,
    model: &str,
    effort: Option<&str>,
    system: &str,
    prompt: &str,
    timeout: Duration,
) -> Result<Outcome, ProviderError> {
    if !executable.is_absolute() {
        return Err(ProviderError::Manifest(executable.into()));
    }
    if system
        .len()
        .saturating_add(prompt.len())
        .saturating_add(model.len())
        > MAX_MESSAGE_BYTES
    {
        return Err(ProviderError::MessageTooLarge);
    }
    let scratch = tempfile::tempdir()?;
    let directory = scratch.path().canonicalize()?;
    let system_file = directory.join("system.txt");
    std::fs::write(&system_file, system)?;
    // The installed manifest declares a capability. Glassbox owns the review-specific
    // arguments so a profile cannot re-enable tools or put the diff on the command line.
    let mut command = Command::new(executable);
    command
        .current_dir(directory)
        .arg("--print")
        .args([
            "--model",
            model,
            "--output-format",
            "json",
            "--json-schema",
            REVIEW_SCHEMA,
        ])
        .arg("--system-prompt-file")
        .arg(system_file)
        .args([
            "--tools",
            "",
            "--strict-mcp-config",
            "--mcp-config",
            r#"{"mcpServers":{}}"#,
            "--setting-sources",
            "",
            "--settings",
            r#"{"disableAllHooks":true}"#,
            "--disable-slash-commands",
            "--no-session-persistence",
        ]);
    if let Some(effort) = effort {
        command.args(["--effort", effort]);
    }
    command.env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1");
    let (status, output) = tokio::time::timeout(timeout, exchange(command, prompt.as_bytes()))
        .await
        .map_err(|_| ProviderError::Timeout)??;
    let success = status.success();
    // GB2-P10SC5: Claude Code exits 1 after emitting a final API error result.
    if !success && status.code() != Some(1) {
        return Err(ProviderError::ProcessFailed);
    }
    let reply: StructuredReply = serde_json::from_slice(&output).map_err(|error| {
        if success {
            ProviderError::Json(error)
        } else {
            ProviderError::ProcessFailed
        }
    })?;
    if let Some(failure) = reply.reported_api_failure() {
        return Err(ProviderError::Backend(failure));
    }
    if !success {
        return Err(ProviderError::ProcessFailed);
    }
    if reply.is_error {
        return Err(ProviderError::Backend(Failure::BackendFailure));
    }
    let text = reply
        .structured_output
        .ok_or(ProviderError::ProcessFailed)?
        .text;
    Ok(Outcome::Generated { text })
}
