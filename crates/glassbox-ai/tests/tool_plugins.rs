use std::path::Path;
use std::process::Command;
use std::time::Duration;

use glassbox_ai::{Failure, Outcome, ProviderError, Request, ToolPluginIssue, discover_providers};
use tokio::io::AsyncReadExt;

const TIMEOUT: Duration = Duration::from_secs(10);
const PROFILE: &str = r#"
id = "fixture"
display_name = "Fixture Tool"
[detection]
binaries = ["fixture-tool"]
[drive]
program = "fixture-tool"
transport = "claude-channel"
structured_call_args = ["{prompt}", "{schema}", "{system_prompt}"]
models = [{ id = "fixture-secondary" }, { id = "fixture-primary" }]
default_model = "fixture-primary"
"#;

fn write_profile(root: &Path, name: &str, contents: &str) {
    let directory = root.join(name);
    std::fs::create_dir(&directory).unwrap();
    std::fs::write(directory.join("manifest.toml"), contents).unwrap();
}

fn fixture_executable(path: &Path, name: &str) -> std::path::PathBuf {
    path.join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
}

#[tokio::test]
async fn hotsheet_discovery_is_read_only_and_keeps_builtin_precedence() {
    let binaries = tempfile::tempdir().unwrap();
    let directory = tempfile::tempdir().unwrap();
    let legacy = tempfile::tempdir().unwrap();
    let invalid_executable = fixture_executable(binaries.path(), "claude");
    std::fs::write(&invalid_executable, "provider must not be started").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&invalid_executable, std::fs::Permissions::from_mode(0o700))
            .unwrap();
    }
    write_profile(
        directory.path(),
        "a-duplicate",
        &PROFILE.replace("id = \"fixture\"", "id = \"claude\""),
    );
    write_profile(
        directory.path(),
        "b-invalid",
        &PROFILE.replace("fixture-primary\"\n", "missing\"\n"),
    );
    write_profile(directory.path(), "c-missing-binary", PROFILE);
    write_profile(
        directory.path(),
        "d-interactive",
        // GB2-M95XMG: ACP is a review call now; a spawn-only profile still offers none.
        &PROFILE.replace("claude-channel", "spawn"),
    );
    std::fs::write(legacy.path().join("existing.json"), serde_json::json!({
        "version": 1, "id": "existing", "name": "Existing provider", "executable": invalid_executable,
    }).to_string()).unwrap();

    let registry = discover_providers(
        Some(legacy.path()),
        Some(directory.path()),
        Some(binaries.path().as_os_str()),
    )
    .unwrap();
    assert_eq!(
        registry
            .providers
            .keys()
            .map(String::as_str)
            .collect::<Vec<_>>(),
        ["existing", "hotsheet-claude"]
    );
    assert_eq!(registry.providers["hotsheet-claude"].name, "Claude Code");
    assert_eq!(
        registry.tool_issues,
        [
            ToolPluginIssue::DuplicateId {
                path: directory.path().join("a-duplicate/manifest.toml"),
                id: "hotsheet-claude".into()
            },
            ToolPluginIssue::InvalidManifest(directory.path().join("b-invalid/manifest.toml")),
        ]
    );
    assert_eq!(
        registry.providers["hotsheet-claude"]
            .invoke(Request::ListModels, Default::default(), TIMEOUT)
            .await
            .unwrap(),
        Outcome::Models {
            models: ["sonnet", "fable", "opus", "haiku"]
                .map(String::from)
                .to_vec()
        }
    );
    let disabled = discover_providers(Some(legacy.path()), Some(directory.path()), None).unwrap();
    assert_eq!(disabled.providers.len(), 1);
    assert!(disabled.tool_issues.is_empty());
}

#[tokio::test]
async fn hotsheet_structured_tool_honors_request_boundaries_and_cancellation() {
    let binaries = tempfile::tempdir().unwrap();
    let directory = tempfile::tempdir().unwrap();
    let program = fixture_executable(binaries.path(), "fixture-tool");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/structured_tool.rs");
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    assert!(
        Command::new(compiler)
            .arg("--edition=2024")
            .arg(fixture)
            .arg("-o")
            .arg(&program)
            .status()
            .unwrap()
            .success()
    );
    write_profile(directory.path(), "fixture", PROFILE);
    let mut registry = discover_providers(
        None,
        Some(directory.path()),
        Some(binaries.path().as_os_str()),
    )
    .unwrap();
    let provider = registry.providers.remove("hotsheet-fixture").unwrap();
    assert_eq!(
        provider
            .invoke(Request::ListModels, Default::default(), TIMEOUT)
            .await
            .unwrap(),
        Outcome::Models {
            models: ["fixture-primary", "fixture-secondary"]
                .map(String::from)
                .to_vec()
        }
    );

    let request = |model: &str, prompt: &str| Request::Generate {
        model: model.into(),
        system: "Synthetic instructions.".into(),
        prompt: prompt.into(),
    };
    assert!(provider.effort_levels().is_empty());
    assert!(matches!(
        provider
            .invoke_with_effort(
                request("fixture-secondary", "valid\nreview"),
                Default::default(),
                TIMEOUT,
                Some("high"),
            )
            .await,
        Err(ProviderError::Backend(Failure::RequestRejected))
    ));
    assert_eq!(
        provider
            .invoke(
                request("fixture-secondary", "valid\nreview"),
                Default::default(),
                TIMEOUT
            )
            .await
            .unwrap(),
        Outcome::Generated {
            text: "Synthetic review reply.".into()
        }
    );
    for (model, prompt, expected) in [
        ("unknown", "error reply", "unknown_model"),
        ("fixture-secondary", "error reply", "backend_failure"),
        ("fixture-secondary", "rate limit", "unavailable"),
        ("fixture-secondary", "overload", "unavailable"),
        ("fixture-secondary", "temporary gateway", "unavailable"),
        ("fixture-secondary", "auth failure", "authentication"),
        ("fixture-secondary", "request failure", "request_rejected"),
        ("fixture-secondary", "unclassified server error", "process"),
        ("fixture-secondary", "unexpected exit", "process"),
        ("fixture-secondary", "unrelated result kind", "process"),
        ("fixture-secondary", "untyped rate limit text", "process"),
        ("fixture-secondary", "malformed failed reply", "process"),
        ("fixture-secondary", "missing result", "process"),
        ("fixture-secondary", "malformed reply", "json"),
        ("fixture-secondary", "failed process", "process"),
    ] {
        let error = provider
            .invoke(request(model, prompt), Default::default(), TIMEOUT)
            .await
            .unwrap_err();
        let kind = match error {
            ProviderError::Backend(Failure::UnknownModel) => "unknown_model",
            ProviderError::Backend(Failure::Unavailable) => "unavailable",
            ProviderError::Backend(Failure::AuthenticationRequired) => "authentication",
            ProviderError::Backend(Failure::RequestRejected) => "request_rejected",
            ProviderError::Backend(Failure::BackendFailure) => "backend_failure",
            ProviderError::ProcessFailed => "process",
            ProviderError::Json(_) => "json",
            other => panic!("unexpected error: {other:?}"),
        };
        assert_eq!(kind, expected, "{prompt}");
    }
    assert!(matches!(
        provider
            .invoke(
                request("fixture-secondary", &"x".repeat(4 * 1024 * 1024)),
                Default::default(),
                TIMEOUT
            )
            .await,
        Err(ProviderError::MessageTooLarge)
    ));

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let watch = format!("watch:{}", listener.local_addr().unwrap());
    let call = tokio::spawn(async move {
        provider
            .invoke(
                request("fixture-secondary", &watch),
                Default::default(),
                TIMEOUT,
            )
            .await
    });
    let (mut connection, _) = tokio::time::timeout(TIMEOUT, listener.accept())
        .await
        .unwrap()
        .unwrap();
    let mut ready = [0; 5];
    connection.read_exact(&mut ready).await.unwrap();
    assert_eq!(&ready, b"ready");
    call.abort();
    assert!(call.await.unwrap_err().is_cancelled());
    assert!(matches!(
        tokio::time::timeout(TIMEOUT, connection.read_u8())
            .await
            .unwrap()
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::UnexpectedEof | std::io::ErrorKind::ConnectionReset
    ));
}

#[tokio::test]
async fn gb2_04kfsp_a_declared_effort_level_reaches_the_tool_and_others_are_refused() {
    let binaries = tempfile::tempdir().unwrap();
    let directory = tempfile::tempdir().unwrap();
    let program = fixture_executable(binaries.path(), "fixture-tool");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/structured_tool.rs");
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    assert!(
        Command::new(compiler)
            .arg("--edition=2024")
            .arg(fixture)
            .arg("-o")
            .arg(&program)
            .status()
            .unwrap()
            .success()
    );
    let with_efforts = PROFILE.replace(
        r#"models = [{ id = "fixture-secondary" }, { id = "fixture-primary" }]"#,
        r#"models = [{ id = "fixture-secondary", effort_levels = ["low", "high"] }, { id = "fixture-primary" }]
effort_args = ["--effort", "{effort}"]"#,
    );
    write_profile(directory.path(), "fixture", &with_efforts);
    // A profile that declares levels but no way to pass them offers none, and an unknown form is invalid.
    write_profile(
        directory.path(),
        "silent",
        &with_efforts
            .replace(r#"id = "fixture""#, r#"id = "silent""#)
            .replace(r#"effort_args = ["--effort", "{effort}"]"#, ""),
    );
    write_profile(
        directory.path(),
        "strange",
        &with_efforts
            .replace(r#"id = "fixture""#, r#"id = "strange""#)
            .replace(r#"["--effort", "{effort}"]"#, r#"["--reasoning={effort}"]"#),
    );
    write_profile(
        directory.path(),
        "repeated",
        &with_efforts
            .replace(r#"id = "fixture""#, r#"id = "repeated""#)
            .replace(r#"["low", "high"]"#, r#"["low", "low"]"#),
    );
    let mut registry = discover_providers(
        None,
        Some(directory.path()),
        Some(binaries.path().as_os_str()),
    )
    .unwrap();
    assert_eq!(
        registry.tool_issues,
        ["repeated", "strange"]
            .map(|name| ToolPluginIssue::InvalidManifest(
                directory.path().join(format!("{name}/manifest.toml"))
            ))
            .into_iter()
            .collect::<Vec<_>>()
    );
    assert!(
        registry.providers["hotsheet-silent"]
            .effort_levels()
            .is_empty()
    );
    let provider = registry.providers.remove("hotsheet-fixture").unwrap();
    assert_eq!(
        provider.effort_levels(),
        [(
            "fixture-secondary".to_owned(),
            vec!["low".to_owned(), "high".to_owned()]
        )]
        .into()
    );
    let request = |model: &str| Request::Generate {
        model: model.into(),
        system: "Synthetic instructions.".into(),
        prompt: "valid\nreview".into(),
    };
    let generate = |model: &'static str, effort: Option<&'static str>| {
        let provider = &provider;
        async move {
            provider
                .invoke_with_effort(request(model), Default::default(), TIMEOUT, effort)
                .await
        }
    };
    assert_eq!(
        generate("fixture-secondary", Some("high")).await.unwrap(),
        Outcome::Generated {
            text: "Synthetic review reply at high effort.".into()
        }
    );
    assert_eq!(
        generate("fixture-secondary", None).await.unwrap(),
        Outcome::Generated {
            text: "Synthetic review reply.".into()
        }
    );
    for (model, effort) in [("fixture-secondary", "max"), ("fixture-primary", "low")] {
        assert!(matches!(
            generate(model, Some(effort)).await,
            Err(ProviderError::Backend(Failure::RequestRejected))
        ));
    }
}
