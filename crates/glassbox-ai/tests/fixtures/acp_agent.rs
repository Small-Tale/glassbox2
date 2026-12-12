//! A synthetic Agent Client Protocol agent for GB2-M95XMG, compiled with plain `rustc`. It speaks the message
//! shapes of Hot Sheet 2's ACP client and reports what it observed in its reply, so the test can check the
//! model, effort, declared capabilities, environment and working directory Glassbox gave it.
//!
//! Arguments choose the session's model surface: `acp` offers session config options, `acp --legacy-models`
//! the older `models` list, `acp --no-models` neither. `models` prints a model catalog instead. The prompt
//! text chooses a behavior with a `mode:` word.

use std::io::{BufRead, Write};

fn id_of(line: &str) -> String {
    let start = line.find("\"id\":").expect("request id") + 5;
    line[start..]
        .chars()
        .take_while(char::is_ascii_digit)
        .collect()
}

fn send(out: &mut impl Write, message: &str) {
    writeln!(out, "{message}").unwrap();
    out.flush().unwrap();
}

fn chunk(out: &mut impl Write, text: &str) {
    send(
        out,
        &format!(
            r#"{{"jsonrpc":"2.0","method":"session/update","params":{{"sessionId":"s1","update":{{"sessionUpdate":"agent_message_chunk","content":{{"type":"text","text":"{text}"}}}}}}}}"#
        ),
    );
}

fn main() {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    let executable = std::env::current_exe().unwrap();
    let program = executable.file_stem().and_then(|stem| stem.to_str()).unwrap();
    let antigravity = matches!(program, "agy" | "agy-session");
    if arguments == ["models"] {
        if antigravity {
            for level in ["low", "medium", "high", "xhigh"] {
                println!("gemini-4-hydrogen-{level}  Hydrogen ({level})");
            }
            return;
        }
        println!("fixture/alpha\tAlpha\nnot a valid model id here\nfixture/beta  Beta\n\nfixture/alpha");
        return;
    }
    assert_eq!(arguments[0], "acp");
    let surface = arguments.get(1).map(String::as_str);
    let workspace_empty = std::fs::read_dir(".").unwrap().next().is_none();
    let denied = std::env::var("OPENCODE_CONFIG_CONTENT")
        .is_ok_and(|config| ["bash", "edit", "webfetch"].iter().all(|tool| config.contains(&format!(r#""{tool}":"deny""#))));
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    let default_model = if antigravity { "gemini-4-hydrogen" } else { "fixture/alpha" };
    let (mut model, mut effort) = (default_model.to_owned(), "none".to_owned());
    let mut capabilities = false;
    let mut pending_prompt: Option<String> = None;
    for line in stdin.lock().lines() {
        let line = line.unwrap();
        let id = if line.contains("\"method\"") { id_of(&line) } else { String::new() };
        if line.contains(r#""method":"initialize""#) {
            capabilities = line.contains(r#""readTextFile":false"#)
                && line.contains(r#""writeTextFile":false"#)
                && line.contains(r#""terminal":false"#);
            send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{{"protocolVersion":1,"agentCapabilities":{{}}}}}}"#));
        } else if line.contains(r#""method":"session/new""#) {
            assert!(line.contains(r#""mcpServers":[]"#));
            let result = match (antigravity, surface) {
                (true, _) => concat!(
                    r#"{"sessionId":"s1","configOptions":["#,
                    r#"{"id":"model","category":"model","type":"select","currentValue":"gemini-4-hydrogen","options":[{"value":"gemini-4-hydrogen"}]},"#,
                    r#"{"id":"thought_level","type":"select","currentValue":"medium","options":[{"value":"low"},{"value":"medium"},{"value":"high"},{"value":"xhigh"}]}]}"#,
                ),
                (false, None) if program == "opencode" => concat!(
                    r#"{"sessionId":"s1","configOptions":["#,
                    r#"{"id":"model","category":"model","type":"select","currentValue":"fixture/alpha","options":[{"value":"fixture/alpha"},{"value":"fixture/beta"}]},"#,
                    r#"{"id":"effort","type":"select","currentValue":"default","options":[{"value":"default"},{"value":"high"},{"value":"low"},{"value":"max"},{"value":"medium"},{"value":"xhigh"}]}]}"#,
                ),
                (false, None) => r#"{"sessionId":"s1","configOptions":[{"id":"model","category":"model","type":"select","currentValue":"fixture/alpha","options":[{"value":"fixture/alpha","name":"Alpha"},{"group":"more","name":"More","options":[{"value":"fixture/beta","name":"Beta"}]}]},{"id":"reasoning","category":"thought_level","type":"select","currentValue":"medium","options":[{"value":"low"},{"value":"medium"},{"value":"high"}]}]}"#,
                (false, Some("--legacy-models")) => r#"{"sessionId":"s1","models":{"currentModelId":"fixture/alpha","availableModels":[{"modelId":"fixture/alpha","name":"Alpha"},{"modelId":"fixture/beta","name":"Beta"}]}}"#,
                (false, Some(_)) => r#"{"sessionId":"s1"}"#,
            };
            send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{result}}}"#));
        } else if line.contains(r#""method":"session/set_config_option""#) {
            let value = line.split(r#""value":""#).nth(1).unwrap().split('"').next().unwrap().to_owned();
            if line.contains(r#""configId":"model""#) {
                model = value;
            } else {
                let config = if antigravity {
                    r#""configId":"thought_level""#
                } else if program == "opencode" {
                    r#""configId":"effort""#
                } else {
                    r#""configId":"reasoning""#
                };
                assert!(line.contains(config));
                effort = value;
            }
            send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{{}}}}"#));
        } else if line.contains(r#""method":"session/set_model""#) {
            model = line.split(r#""modelId":""#).nth(1).unwrap().split('"').next().unwrap().to_owned();
            send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{{}}}}"#));
        } else if line.contains(r#""method":"session/prompt""#) {
            assert!(line.contains("Synthetic instructions."), "the instructions lead the prompt");
            let report = format!(
                "model={model} effort={effort} capabilities={capabilities} denied={denied} empty={workspace_empty}"
            );
            if line.contains("mode:auth") {
                send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":-32000,"message":"Authentication required"}}}}"#));
            } else if line.contains("mode:failure") {
                send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"error":{{"code":-32603,"message":"Internal error"}}}}"#));
            } else if line.contains("mode:tool-call") {
                send(&mut out, r#"{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"tool_call","toolCallId":"t1","title":"Read file","status":"pending"}}}"#);
            } else if line.contains("mode:permission") {
                send(&mut out, r#"{"jsonrpc":"2.0","id":"agent-1","method":"session/request_permission","params":{"sessionId":"s1","options":[{"optionId":"allow","kind":"allow_once"}]}}"#);
            } else if line.contains("mode:ask-file") {
                // An agent request Glassbox does not offer is answered with an error; the turn then goes on.
                send(&mut out, r#"{"jsonrpc":"2.0","id":"agent-2","method":"fs/read_text_file","params":{"sessionId":"s1","path":"/etc/hosts"}}"#);
                pending_prompt = Some(id);
            } else if line.contains("mode:refusal") {
                send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{{"stopReason":"refusal"}}}}"#));
            } else {
                send(&mut out, r#"{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"private reasoning "}}}}"#);
                chunk(&mut out, "Reviewed: ");
                chunk(&mut out, &report);
                send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{{"stopReason":"end_turn"}}}}"#));
            }
        } else if line.contains(r#""id":"agent-2""#) {
            assert!(line.contains("-32601"), "{line}");
            let id = pending_prompt.take().unwrap();
            chunk(&mut out, "Answered without the file.");
            send(&mut out, &format!(r#"{{"jsonrpc":"2.0","id":{id},"result":{{"stopReason":"end_turn"}}}}"#));
        } else if line.contains(r#""id":"agent-1""#) {
            assert!(line.contains(r#""outcome":"cancelled""#), "{line}");
            // A refused agent keeps waiting; Glassbox ends the call itself.
        }
    }
}
