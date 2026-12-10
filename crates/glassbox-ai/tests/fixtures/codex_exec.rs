//! A synthetic `codex exec` for GB2-M95XMG, compiled with plain `rustc`. It checks the arguments Glassbox owns,
//! then writes the schema-shaped reply to the `--output-last-message` file, as the real CLI does.

use std::io::Read;

fn main() {
    let arguments = std::env::args().skip(1).collect::<Vec<_>>();
    let value = |flag: &str| {
        let index = arguments.iter().position(|argument| argument == flag).unwrap();
        arguments[index + 1].clone()
    };
    assert_eq!(arguments[0], "exec");
    for flag in ["--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules"] {
        assert!(arguments.iter().any(|argument| argument == flag), "{flag}");
    }
    assert_eq!(value("--sandbox"), "read-only");
    assert_eq!(arguments.last().unwrap(), "-", "the prompt comes from stdin");
    let workspace = std::path::PathBuf::from(value("--cd"));
    assert_eq!(
        workspace.canonicalize().unwrap(),
        std::env::current_dir().unwrap().canonicalize().unwrap()
    );
    assert!(std::fs::read_dir(&workspace).unwrap().next().is_none(), "the workspace is empty");
    let schema = std::fs::read_to_string(value("--output-schema")).unwrap();
    assert!(schema.contains(r#""text":{"type":"string"}"#));
    let effort = arguments
        .iter()
        .position(|argument| argument == "--config")
        .map(|index| arguments[index + 1].clone())
        .unwrap_or_else(|| "none".into());
    let mut prompt = String::new();
    std::io::stdin().read_to_string(&mut prompt).unwrap();
    assert!(prompt.starts_with("Synthetic instructions.\n\n"));
    assert!(!arguments.iter().any(|argument| argument.contains("review body")));
    if prompt.contains("mode:failure") {
        std::process::exit(1);
    }
    if prompt.contains("mode:silent") {
        return;
    }
    let model = value("--model");
    let effort = effort.replace('"', "'");
    std::fs::write(
        value("--output-last-message"),
        format!(r#"{{"text":"model={model} effort={effort}"}}"#),
    )
    .unwrap();
}
