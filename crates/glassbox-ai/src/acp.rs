//! A one-shot Agent Client Protocol review call (GB2-M95XMG) for tools such as OpenCode (`opencode acp`) and
//! Antigravity (`agy acp`). The message shapes follow Hot Sheet 2's ACP client: newline-delimited JSON-RPC
//! over stdio, `initialize`, `session/new`, `session/set_config_option` or `session/set_model`, then
//! `session/prompt`, with the reply streamed as `agent_message_chunk` updates.
//!
//! Glassbox sends review data only. It declares no file or terminal capability, gives the session an empty
//! working directory and no MCP servers, answers any other agent request with "method not found", and ends
//! the call as rejected the moment the agent reports or asks to use a tool.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{ChildStdin, ChildStdout, Command};

use super::{Failure, MAX_MESSAGE_BYTES, Outcome, ProviderError};

const PROTOCOL_VERSION: u64 = 1;
/// ACP's "authentication required" error code.
const AUTH_REQUIRED: i64 = -32000;

/// One ACP review call.
pub(crate) struct Call<'a> {
    pub(crate) executable: &'a Path,
    pub(crate) args: &'a [String],
    pub(crate) environment: &'a [(&'static str, &'static str)],
    pub(crate) model: &'a str,
    pub(crate) effort: Option<&'a str>,
    pub(crate) system: &'a str,
    pub(crate) prompt: &'a str,
}

pub(crate) async fn generate(call: Call<'_>, timeout: Duration) -> Result<Outcome, ProviderError> {
    if !call.executable.is_absolute() {
        return Err(ProviderError::Manifest(call.executable.into()));
    }
    if call.system.len().saturating_add(call.prompt.len()) > MAX_MESSAGE_BYTES {
        return Err(ProviderError::MessageTooLarge);
    }
    let scratch = tempfile::tempdir()?;
    let directory = scratch.path().canonicalize()?;
    let mut child = Command::new(call.executable)
        .args(call.args)
        .envs(call.environment.iter().copied())
        .current_dir(&directory)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut peer = Peer {
        writer: child.stdin.take().expect("piped ACP stdin"),
        // A bound on everything the agent may send keeps a runaway stream from exhausting memory.
        lines: BufReader::new(
            child
                .stdout
                .take()
                .expect("piped ACP stdout")
                .take(4 * MAX_MESSAGE_BYTES as u64),
        )
        .lines(),
        next_id: 0,
        reply: String::new(),
    };
    let outcome = tokio::time::timeout(timeout, peer.review(&call, &directory))
        .await
        .map_err(|_| ProviderError::Timeout)?;
    // Dropping the child ends the agent, whatever the outcome.
    drop(peer);
    drop(child);
    outcome
}

struct Peer {
    writer: ChildStdin,
    lines: Lines<BufReader<tokio::io::Take<ChildStdout>>>,
    next_id: u64,
    reply: String,
}

impl Peer {
    async fn review(
        &mut self,
        call: &Call<'_>,
        directory: &Path,
    ) -> Result<Outcome, ProviderError> {
        let initialized = self
            .request(
                "initialize",
                json!({
                    "protocolVersion": PROTOCOL_VERSION,
                    "clientCapabilities": {"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false},
                    "clientInfo": {"name": "glassbox", "version": env!("CARGO_PKG_VERSION")},
                }),
            )
            .await?;
        match initialized.get("protocolVersion").and_then(Value::as_u64) {
            Some(PROTOCOL_VERSION) => {}
            Some(other) => {
                return Err(ProviderError::UnsupportedVersion(
                    u32::try_from(other).unwrap_or(u32::MAX),
                ));
            }
            None => return Err(ProviderError::ProcessFailed),
        }
        let session = self
            .request("session/new", json!({"cwd": directory, "mcpServers": []}))
            .await?;
        let id = session
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or(ProviderError::ProcessFailed)?
            .to_owned();
        let mut options = session.get("configOptions").cloned().unwrap_or(Value::Null);
        if let Some(option) = find_option(&options, &["model"], "model") {
            if !option_values(option).contains(&call.model) {
                return Err(ProviderError::Backend(Failure::UnknownModel));
            }
            if option.get("currentValue").and_then(Value::as_str) != Some(call.model) {
                let configured = self
                    .request(
                        "session/set_config_option",
                        json!({"sessionId": id, "configId": option["id"], "value": call.model}),
                    )
                    .await?;
                // Other options, such as effort, can depend on the model.
                if let Some(updated) = configured.get("configOptions") {
                    options = updated.clone();
                }
            }
        } else if let Some(models) = session.get("models") {
            let listed = models
                .get("availableModels")
                .and_then(Value::as_array)
                .is_some_and(|available| {
                    available.iter().any(|entry| entry["modelId"] == call.model)
                });
            if !listed {
                return Err(ProviderError::Backend(Failure::UnknownModel));
            }
            if models.get("currentModelId").and_then(Value::as_str) != Some(call.model) {
                self.request(
                    "session/set_model",
                    json!({"sessionId": id, "modelId": call.model}),
                )
                .await?;
            }
        } else {
            return Err(ProviderError::Backend(Failure::UnknownModel));
        }
        // An effort applies only when the session offers that level; otherwise the tool uses its own.
        if let Some(effort) = call.effort
            && let Some(option) =
                find_option(&options, &["effort", "thought_level"], "thought_level")
            && option_values(option).contains(&effort)
            && option.get("currentValue").and_then(Value::as_str) != Some(effort)
        {
            self.request(
                "session/set_config_option",
                json!({"sessionId": id, "configId": option["id"], "value": effort}),
            )
            .await?;
        }
        self.reply.clear();
        // ACP has no separate system prompt, so the instructions lead the review data.
        let text = format!("{}\n\n{}", call.system, call.prompt);
        let finished = self
            .request(
                "session/prompt",
                json!({"sessionId": id, "prompt": [{"type": "text", "text": text}]}),
            )
            .await?;
        match finished.get("stopReason").and_then(Value::as_str) {
            Some("end_turn" | "max_tokens" | "max_turn_requests" | "stop_sequence") => {
                Ok(Outcome::Generated {
                    text: std::mem::take(&mut self.reply),
                })
            }
            Some("refusal") => Err(ProviderError::Backend(Failure::RequestRejected)),
            _ => Err(ProviderError::ProcessFailed),
        }
    }

    async fn send(&mut self, message: Value) -> Result<(), ProviderError> {
        let mut bytes = serde_json::to_vec(&message)?;
        bytes.push(b'\n');
        self.writer.write_all(&bytes).await?;
        self.writer.flush().await?;
        Ok(())
    }

    /// Sends one request and reads messages until its response, handling the agent's own messages meanwhile.
    async fn request(&mut self, method: &str, params: Value) -> Result<Value, ProviderError> {
        self.next_id += 1;
        let id = self.next_id;
        self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
            .await?;
        loop {
            let line = self
                .lines
                .next_line()
                .await?
                .ok_or(ProviderError::ProcessFailed)?;
            if line.trim().is_empty() {
                continue;
            }
            let message: Value = serde_json::from_str(&line)?;
            match (
                message.get("method").and_then(Value::as_str),
                message.get("id"),
            ) {
                (Some(method), Some(request)) => self.answer(method, request.clone()).await?,
                (Some("session/update"), None) => self.update(&message)?,
                (Some(_), None) => {}
                (None, Some(response)) if response.as_u64() == Some(id) => {
                    if let Some(error) = message.get("error") {
                        return Err(ProviderError::Backend(
                            if error.get("code").and_then(Value::as_i64) == Some(AUTH_REQUIRED) {
                                Failure::AuthenticationRequired
                            } else {
                                Failure::BackendFailure
                            },
                        ));
                    }
                    return Ok(message.get("result").cloned().unwrap_or(Value::Null));
                }
                (None, _) => {}
            }
        }
    }

    /// Answers a request from the agent. A permission request means the agent wants a tool: refuse it and
    /// end the call. Glassbox offers no other client method.
    async fn answer(&mut self, method: &str, request: Value) -> Result<(), ProviderError> {
        if method == "session/request_permission" {
            self.send(json!({"jsonrpc": "2.0", "id": request, "result": {"outcome": {"outcome": "cancelled"}}}))
                .await?;
            return Err(ProviderError::Backend(Failure::RequestRejected));
        }
        self.send(json!({
            "jsonrpc": "2.0",
            "id": request,
            "error": {"code": -32601, "message": "Glassbox offers no client methods to review providers."},
        }))
        .await
    }

    fn update(&mut self, message: &Value) -> Result<(), ProviderError> {
        let Some(update) = message.pointer("/params/update") else {
            return Ok(());
        };
        match update.get("sessionUpdate").and_then(Value::as_str) {
            Some("agent_message_chunk") => {
                if let Some(text) = update.pointer("/content/text").and_then(Value::as_str) {
                    if self.reply.len().saturating_add(text.len()) > MAX_MESSAGE_BYTES {
                        return Err(ProviderError::MessageTooLarge);
                    }
                    self.reply.push_str(text);
                }
                Ok(())
            }
            // The review call allows no tool; an agent that starts one is stopped.
            Some("tool_call" | "tool_call_update") => {
                Err(ProviderError::Backend(Failure::RequestRejected))
            }
            _ => Ok(()),
        }
    }
}

/// The session config option with one of `ids`, or of `category`.
fn find_option<'a>(options: &'a Value, ids: &[&str], category: &str) -> Option<&'a Value> {
    options.as_array()?.iter().find(|option| {
        option
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(|id| ids.contains(&id))
            || option.get("category").and_then(Value::as_str) == Some(category)
    })
}

/// A select option's values, including those inside option groups.
fn option_values(option: &Value) -> Vec<&str> {
    fn collect<'a>(entries: &'a Value, values: &mut Vec<&'a str>) {
        for entry in entries.as_array().into_iter().flatten() {
            if let Some(value) = entry.get("value").and_then(Value::as_str) {
                values.push(value);
            } else if let Some(group) = entry.get("options") {
                collect(group, values);
            }
        }
    }
    let mut values = Vec::new();
    collect(&option["options"], &mut values);
    values
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_are_found_by_id_or_category_and_groups_flatten() {
        let options = json!([
            {"id": "mode", "category": "mode", "options": [{"value": "build"}]},
            {"id": "model-choice", "category": "model", "currentValue": "a", "options": [
                {"group": "first", "name": "First", "options": [{"value": "a"}, {"value": "b"}]},
                {"value": "c"}
            ]},
            {"id": "reasoning", "category": "thought_level", "options": [{"value": "low"}, {"value": "high"}]}
        ]);
        let model = find_option(&options, &["model"], "model").unwrap();
        assert_eq!(model["id"], "model-choice");
        assert_eq!(option_values(model), ["a", "b", "c"]);
        let effort = find_option(&options, &["effort", "thought_level"], "thought_level").unwrap();
        assert_eq!(option_values(effort), ["low", "high"]);
        assert!(find_option(&json!(null), &["model"], "model").is_none());
        assert!(find_option(&json!([{"id": "other"}]), &["model"], "model").is_none());
    }
}
