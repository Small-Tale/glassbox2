use std::io::{Read, Write};

fn api_error(status: u16, exit_code: i32) -> ! {
    println!(
        r#"{{"type":"result","subtype":"success","is_error":true,"api_error_status":{status},"terminal_reason":"api_error"}}"#
    );
    std::process::exit(exit_code);
}

fn main() {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    let value = |flag: &str| {
        let index = arguments.iter().position(|arg| arg == flag).unwrap();
        arguments[index + 1].as_str()
    };
    let model = value("--model");
    // GB2-04KFSP: an effort level, when Glassbox passes one, follows the model in the marker.
    let effort = arguments
        .iter()
        .position(|arg| arg == "--effort")
        .map(|index| arguments[index + 1].as_str());
    if let Some(path) = std::env::var_os("GLASSBOX_TOOL_FIXTURE_INVOCATIONS") {
        let mut marker = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .unwrap();
        match effort {
            Some(effort) => writeln!(marker, "{model} {effort}").unwrap(),
            None => writeln!(marker, "{model}").unwrap(),
        }
    }
    for flag in [
        "--print",
        "--no-session-persistence",
        "--disable-slash-commands",
        "--strict-mcp-config",
    ] {
        assert!(arguments.iter().any(|argument| argument == flag), "{flag}");
    }
    assert_eq!(value("--tools"), "");
    assert_eq!(value("--setting-sources"), "");
    assert_eq!(value("--mcp-config"), r#"{"mcpServers":{}}"#);
    assert_eq!(value("--settings"), r#"{"disableAllHooks":true}"#);
    assert_eq!(value("--output-format"), "json");
    assert!(value("--json-schema").contains(r#""text":{"type":"string"}"#));
    let system_file = std::path::Path::new(value("--system-prompt-file"));
    assert_eq!(
        system_file.parent().unwrap().canonicalize().unwrap(),
        std::env::current_dir().unwrap().canonicalize().unwrap()
    );
    let system = std::fs::read_to_string(system_file).unwrap();

    let mut prompt = String::new();
    std::io::stdin().read_to_string(&mut prompt).unwrap();
    assert!(!arguments.iter().any(|argument| argument.contains(&prompt)));
    match model {
        "fixture-rate-limited" => api_error(429, 1),
        "fixture-authentication-required" => api_error(401, 1),
        _ => {}
    }
    if let Some(address) = prompt.strip_prefix("watch:") {
        let mut stream = std::net::TcpStream::connect(address).unwrap();
        stream.write_all(b"ready").unwrap();
        let _ = stream.read_exact(&mut [0]);
        return;
    }
    match prompt.as_str() {
        "valid\nreview" => {
            assert_eq!(system, "Synthetic instructions.");
            assert_eq!(model, "fixture-secondary");
            let text = effort.map_or("Synthetic review reply.".to_owned(), |effort| {
                format!("Synthetic review reply at {effort} effort.")
            });
            println!(r#"{{"is_error":false,"structured_output":{{"text":"{text}"}}}}"#);
        }
        "error reply" => println!(r#"{{"is_error":true,"result":"private fixture detail"}}"#),
        "rate limit" => api_error(429, 1),
        "overload" => api_error(529, 1),
        "temporary gateway" => api_error(503, 1),
        "auth failure" => api_error(401, 1),
        "request failure" => api_error(400, 1),
        "unclassified server error" => api_error(500, 1),
        "unexpected exit" => api_error(429, 2),
        "unrelated result kind" => {
            println!(r#"{{"type":"assistant","subtype":"success","is_error":true,"api_error_status":429}}"#);
            std::process::exit(1);
        }
        "untyped rate limit text" => {
            println!(r#"{{"type":"result","subtype":"success","is_error":true,"result":"429 rate limit"}}"#);
            std::process::exit(1);
        }
        "malformed failed reply" => {
            println!("not JSON");
            std::process::exit(1);
        }
        "missing result" => println!(r#"{{"is_error":false}}"#),
        "malformed reply" => println!("not JSON"),
        "failed process" => std::process::exit(1),
        _ => {
            assert!(system.contains("Assess this diff"));
            assert!(prompt.contains("review.txt"));
            assert!(prompt.contains("fixture replacement"));
            assert_eq!(model, "fixture-chosen");
            println!(
                r#"{{"is_error":false,"structured_output":{{"text":"{{\"scores\":{{\"security\":0.1,\"correctness\":0.6,\"error_handling\":0.2,\"maintainability\":0.1,\"architecture\":0.1,\"performance\":0.1}},\"rationale\":\"Reviewed the synthetic change.\",\"observations\":[{{\"side\":\"after\",\"line\":1,\"text\":\"Check the replacement.\"}}]}}"}}}}"#
            );
        }
    }
}
