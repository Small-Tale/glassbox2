//! Codex CLI's one-shot review call (GB2-M95XMG): `codex exec` with the documented `--output-schema` and
//! `--output-last-message` options. Glassbox owns every argument. The run is ephemeral, ignores the person's
//! Codex config and rules, and works in an empty temporary directory under the read-only sandbox, so the
//! review data on stdin is all the tool sees.

use std::path::Path;
use std::time::Duration;

use tokio::process::Command;

use super::claude::{REVIEW_SCHEMA, StructuredText};
use super::{MAX_MESSAGE_BYTES, Outcome, ProviderError, exchange};

/// Builds the `codex exec` arguments; split out so a test can pin them without running Codex.
pub(crate) fn arguments(
    directory: &Path,
    schema: &Path,
    reply: &Path,
    model: &str,
    effort: Option<&str>,
) -> Vec<std::ffi::OsString> {
    let mut arguments: Vec<std::ffi::OsString> = [
        "exec",
        "--ephemeral",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "--sandbox",
        "read-only",
        "--color",
        "never",
        "--model",
        model,
    ]
    .into_iter()
    .map(Into::into)
    .collect();
    if let Some(effort) = effort {
        arguments.push("--config".into());
        arguments.push(format!("model_reasoning_effort=\"{effort}\"").into());
    }
    for (flag, path) in [
        ("--cd", directory),
        ("--output-schema", schema),
        ("--output-last-message", reply),
    ] {
        arguments.push(flag.into());
        arguments.push(path.into());
    }
    // `-` reads the prompt from stdin, so the diff never appears on the command line.
    arguments.push("-".into());
    arguments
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
    // Codex takes no separate system prompt in `exec`, so the instructions lead the stdin prompt.
    let input = format!("{system}\n\n{prompt}");
    if input.len().saturating_add(model.len()) > MAX_MESSAGE_BYTES {
        return Err(ProviderError::MessageTooLarge);
    }
    let scratch = tempfile::tempdir()?;
    let root = scratch.path().canonicalize()?;
    // The workspace stays empty; the schema and reply live beside it, outside the tool's working root.
    let directory = root.join("workspace");
    std::fs::create_dir(&directory)?;
    let schema = root.join("schema.json");
    let reply = root.join("reply.json");
    std::fs::write(&schema, REVIEW_SCHEMA)?;
    let mut command = Command::new(executable);
    command
        .current_dir(&directory)
        .args(arguments(&directory, &schema, &reply, model, effort));
    let (status, _) = tokio::time::timeout(timeout, exchange(command, input.as_bytes()))
        .await
        .map_err(|_| ProviderError::Timeout)??;
    if !status.success() {
        return Err(ProviderError::ProcessFailed);
    }
    let bytes = std::fs::read(&reply).map_err(|_| ProviderError::ProcessFailed)?;
    if bytes.len() > MAX_MESSAGE_BYTES {
        return Err(ProviderError::MessageTooLarge);
    }
    let StructuredText { text } = serde_json::from_slice(&bytes)?;
    Ok(Outcome::Generated { text })
}
