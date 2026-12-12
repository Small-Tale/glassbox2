//! GB2-M95XMG: Codex, OpenCode and Antigravity are detected from Hot Sheet 2's profiles, and Glassbox's own
//! review calls (`codex exec` and an Agent Client Protocol session) reach synthetic tools.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use glassbox_ai::{Outcome, Provider, ProviderError, Request, discover_providers};

const TIMEOUT: Duration = Duration::from_secs(10);

fn compile(fixture: &str, output: &Path) {
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(fixture);
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    assert!(
        Command::new(compiler)
            .arg("--edition=2024")
            .arg(source)
            .arg("-o")
            .arg(output)
            .status()
            .unwrap()
            .success()
    );
}

fn executable(directory: &Path, name: &str) -> PathBuf {
    directory.join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
}

fn models(outcome: Outcome) -> Vec<String> {
    let Outcome::Models { models } = outcome else {
        panic!("expected models, got {outcome:?}")
    };
    models
}

async fn review(
    provider: &Provider,
    model: &str,
    effort: Option<&str>,
    mode: &str,
) -> Result<String, ProviderError> {
    let request = Request::Generate {
        model: model.into(),
        system: "Synthetic instructions.".into(),
        prompt: format!("review body mode:{mode}"),
    };
    match provider
        .invoke_with_effort(request, Default::default(), TIMEOUT, effort)
        .await?
    {
        Outcome::Generated { text } => Ok(text),
        other => panic!("expected text, got {other:?}"),
    }
}

async fn list(provider: &Provider) -> Vec<String> {
    models(
        provider
            .invoke(Request::ListModels, Default::default(), TIMEOUT)
            .await
            .unwrap(),
    )
}

fn failure(result: Result<String, ProviderError>) -> String {
    match result {
        Err(ProviderError::Backend(failure)) => format!("{failure:?}"),
        Err(error) => format!("{error:?}"),
        Ok(text) => panic!("expected a failure, got {text}"),
    }
}

#[tokio::test]
async fn gb2_m95xmg_codex_opencode_and_antigravity_are_detected_and_reviewed() {
    let binaries = tempfile::tempdir().unwrap();
    let profiles = tempfile::tempdir().unwrap();
    compile("codex_exec.rs", &executable(binaries.path(), "codex"));
    compile("acp_agent.rs", &executable(binaries.path(), "opencode"));
    for copy in [
        "agy",
        "agy-session",
        "acp-legacy",
        "acp-bare",
        "acp-leveled",
    ] {
        std::fs::copy(
            executable(binaries.path(), "opencode"),
            executable(binaries.path(), copy),
        )
        .unwrap();
    }
    // Hot Sheet 2 profiles for other ACP tools: one with the older model list, one offering no model, and
    // one declaring effort levels for its models.
    for (id, args, models) in [
        (
            "acp-legacy",
            r#"["acp", "--legacy-models"]"#,
            r#"model_catalog_args = ["models"]"#,
        ),
        (
            "acp-bare",
            r#"["acp", "--no-models"]"#,
            r#"model_catalog_args = ["models"]"#,
        ),
        (
            "agy-session",
            r#"["acp"]"#,
            r#"models = [{ id = "gemini-4-hydrogen", effort_levels = ["low", "medium", "high", "xhigh"] }]"#,
        ),
        (
            "acp-leveled",
            r#"["acp"]"#,
            r#"models = [{ id = "fixture/alpha", effort_levels = ["low", "high"] }]"#,
        ),
    ] {
        let directory = profiles.path().join(id);
        std::fs::create_dir(&directory).unwrap();
        std::fs::write(
            directory.join("manifest.toml"),
            format!(
                "id = \"{id}\"\ndisplay_name = \"{id}\"\n[detection]\nbinaries = [\"{id}\"]\n[drive]\ntransport = \"acp\"\nprogram = \"{id}\"\nargs = {args}\n{models}\n"
            ),
        )
        .unwrap();
    }
    let mut registry = discover_providers(
        None,
        Some(profiles.path()),
        Some(binaries.path().as_os_str()),
    )
    .unwrap();
    assert!(
        registry.tool_issues.is_empty(),
        "{:?}",
        registry.tool_issues
    );
    let mut take = |id: &str| registry.providers.remove(id).unwrap();
    let codex = take("hotsheet-codex");
    let opencode = take("hotsheet-opencode");
    let antigravity = take("hotsheet-antigravity");
    let agy_session = take("hotsheet-agy-session");
    let legacy = take("hotsheet-acp-legacy");
    let bare = take("hotsheet-acp-bare");
    let leveled = take("hotsheet-acp-leveled");
    assert_eq!(
        [&codex, &opencode, &antigravity]
            .map(|provider| (provider.name.as_str(), provider.transport_id())),
        [
            ("Codex CLI", Some("codex-exec-v1")),
            ("OpenCode", Some("acp-v1")),
            ("Antigravity", Some("acp-v1")),
        ]
    );

    // Models: Codex and Antigravity declare theirs; OpenCode lists its catalog, skipping text that is no id.
    assert_eq!(list(&codex).await[0], "gpt-6-astra");
    assert_eq!(list(&antigravity).await[0], "gemini-3.8-flash-medium");
    assert_eq!(list(&opencode).await, ["fixture/alpha", "fixture/beta"]);
    assert_eq!(
        codex.effort_levels()["gpt-5.5"],
        ["low", "medium", "high", "xhigh"]
    );
    assert_eq!(
        antigravity.effort_levels()["gemini-3.8-flash-medium"],
        ["low", "medium", "high"]
    );
    assert!(opencode.effort_levels().is_empty());

    // GB2-0VT46V: the native catalog uses effort-suffixed IDs, but ACP uses a base ID and thought_level.
    let catalog = Command::new(executable(binaries.path(), "agy"))
        .arg("models")
        .output()
        .unwrap();
    assert!(catalog.status.success());
    let output = String::from_utf8(catalog.stdout).unwrap();
    assert_eq!(
        output
            .lines()
            .map(|line| line.split_once("  ").unwrap().0)
            .collect::<Vec<_>>(),
        [
            "gemini-4-hydrogen-low",
            "gemini-4-hydrogen-medium",
            "gemini-4-hydrogen-high",
            "gemini-4-hydrogen-xhigh",
        ]
    );
    assert_eq!(
        failure(
            review(
                &antigravity,
                "gemini-3.8-flash-medium",
                Some("low"),
                "reply"
            )
            .await
        ),
        "UnknownModel"
    );
    assert_eq!(
        review(&agy_session, "gemini-4-hydrogen", Some("low"), "reply")
            .await
            .unwrap(),
        "Reviewed: model=gemini-4-hydrogen effort=low capabilities=true denied=true empty=true"
    );

    // Codex: the schema-shaped reply file, the model, and an effort only when declared.
    assert_eq!(
        review(&codex, "gpt-5.5", Some("high"), "reply")
            .await
            .unwrap(),
        "model=gpt-5.5 effort=model_reasoning_effort='high'"
    );
    assert_eq!(
        review(&codex, "gpt-6-astra", None, "reply").await.unwrap(),
        "model=gpt-6-astra effort=none"
    );
    assert_eq!(
        failure(review(&codex, "gpt-5.5", Some("ultra"), "reply").await),
        "RequestRejected"
    );
    assert_eq!(
        failure(review(&codex, "unknown", None, "reply").await),
        "UnknownModel"
    );
    for mode in ["failure", "silent"] {
        assert_eq!(
            failure(review(&codex, "gpt-5.5", None, mode).await),
            "ProcessFailed"
        );
    }

    // ACP: config options choose the model, the reply joins message chunks without reasoning, and Glassbox
    // declares no capability, denies OpenCode's tools and gives an empty working directory.
    assert_eq!(
        review(&opencode, "fixture/beta", None, "reply")
            .await
            .unwrap(),
        "Reviewed: model=fixture/beta effort=none capabilities=true denied=true empty=true"
    );
    assert_eq!(
        review(&legacy, "fixture/beta", None, "reply")
            .await
            .unwrap(),
        "Reviewed: model=fixture/beta effort=none capabilities=true denied=true empty=true"
    );
    assert_eq!(
        review(&leveled, "fixture/alpha", Some("high"), "reply")
            .await
            .unwrap(),
        "Reviewed: model=fixture/alpha effort=high capabilities=true denied=true empty=true"
    );
    assert_eq!(
        failure(review(&opencode, "fixture/alpha", Some("high"), "reply").await),
        "RequestRejected"
    );
    assert_eq!(
        failure(review(&opencode, "fixture/gamma", None, "reply").await),
        "UnknownModel"
    );
    assert_eq!(
        failure(review(&bare, "fixture/alpha", None, "reply").await),
        "UnknownModel"
    );
    assert_eq!(
        review(&opencode, "fixture/alpha", None, "ask-file")
            .await
            .unwrap(),
        "Answered without the file."
    );
    for (mode, expected) in [
        ("auth", "AuthenticationRequired"),
        ("failure", "BackendFailure"),
        ("tool-call", "RequestRejected"),
        ("permission", "RequestRejected"),
        ("refusal", "RequestRejected"),
    ] {
        assert_eq!(
            failure(review(&opencode, "fixture/alpha", None, mode).await),
            expected,
            "{mode}"
        );
    }
    assert!(matches!(
        failure(review(&opencode, "not an id", None, "reply").await).as_str(),
        "UnknownModel"
    ));
}
