use std::ffi::OsStr;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use glassbox_model::{DifftoolInput, ServiceHealth};

#[path = "http/registered_preview.rs"]
mod registered_preview;

struct RunningServer(Child);

impl Drop for RunningServer {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

impl RunningServer {
    fn start(assets: Option<&Path>) -> (Self, SocketAddr) {
        Self::start_configured(assets, &[], None)
    }

    fn start_with_args(assets: Option<&Path>, args: &[&OsStr]) -> (Self, SocketAddr) {
        Self::start_configured(assets, args, None)
    }

    fn start_configured(
        assets: Option<&Path>,
        args: &[&OsStr],
        settings_directory: Option<&Path>,
    ) -> (Self, SocketAddr) {
        Self::start_in_environment(assets, args, settings_directory, &[])
    }

    fn start_in_environment(
        assets: Option<&Path>,
        args: &[&OsStr],
        settings_directory: Option<&Path>,
        environment: &[(&str, &OsStr)],
    ) -> (Self, SocketAddr) {
        Self::start_without(assets, args, settings_directory, environment, &[])
    }

    /// Start with `removed` variables unset after the isolating defaults apply.
    fn start_without(
        assets: Option<&Path>,
        args: &[&OsStr],
        settings_directory: Option<&Path>,
        environment: &[(&str, &OsStr)],
        removed: &[&str],
    ) -> (Self, SocketAddr) {
        let mut command = Command::new(env!("CARGO_BIN_EXE_glassbox-server"));
        command
            .env_remove("GLASSBOX_AI_PROVIDER_DIRECTORY")
            .env_remove("GLASSBOX_AI_HOTSHEET_PLUGIN_DIRECTORY")
            .env_remove("GLASSBOX_AI_PROVIDER")
            .env_remove("GLASSBOX_AI_MODEL")
            .env_remove("GLASSBOX_AI_MODEL_REVISION")
            .env_remove("GLASSBOX_ANALYSIS_CACHE_DIRECTORY")
            .env_remove("GLASSBOX_TEST_GENERATIONS")
            .env_remove("GLASSBOX_FIXTURE_ATTEMPTS")
            .env_remove("GLASSBOX_AI_PROVIDER_SETTINGS")
            // GB2-NH3MXH: never detect the developer's installed AI tools.
            .env("GLASSBOX_AI_TOOL_PATH", "")
            .env_remove("GLASSBOX_CONTENT_RENDERER")
            .env_remove("GLASSBOX_MERMAID_EXECUTABLE")
            .env_remove("GLASSBOX_GRAPHVIZ_EXECUTABLE")
            .env_remove("GLASSBOX_JAVA_EXECUTABLE")
            .env_remove("GLASSBOX_PLANTUML_JAR");
        for (key, value) in environment {
            command.env(key, value);
        }
        for key in removed {
            command.env_remove(key);
        }
        if let Some(path) = assets {
            command.arg("--assets").arg(path);
        }
        if let Some(directory) = settings_directory {
            command.env("GLASSBOX_SETTINGS_DIRECTORY", directory);
            command.env("GLASSBOX_FEEDBACK_DIRECTORY", directory.join("feedback"));
        }
        let child = command
            .args(args)
            .stdout(Stdio::piped())
            .spawn()
            .expect("start Glassbox service");
        let mut server = Self(child);
        let stdout = server.0.stdout.take().expect("capture service stdout");
        let (sender, receiver) = mpsc::channel();
        std::thread::spawn(move || {
            let mut line = String::new();
            let result = BufReader::new(stdout).read_line(&mut line).map(|_| line);
            let _ = sender.send(result);
        });
        let address = receiver
            .recv_timeout(Duration::from_secs(5))
            .expect("service published its bound address")
            .expect("read service address")
            .trim()
            .parse()
            .expect("valid socket address");
        (server, address)
    }
}

fn get(address: SocketAddr, path: &str) -> String {
    request(address, path, &address.to_string(), "")
}

fn request(address: SocketAddr, path: &str, host: &str, extra_headers: &str) -> String {
    exchange(address, "GET", path, host, extra_headers, "")
}

fn exchange(
    address: SocketAddr,
    method: &str,
    path: &str,
    host: &str,
    extra_headers: &str,
    body: &str,
) -> String {
    let timeout = Duration::from_secs(5);
    let mut connection = TcpStream::connect_timeout(&address, timeout).unwrap();
    connection.set_read_timeout(Some(timeout)).unwrap();
    connection.set_write_timeout(Some(timeout)).unwrap();
    // Send the whole request in one write. `write!` on a socket sends it in several small pieces, and when the
    // host rejects a request after its headers (a foreign Origin) and closes while the body is still arriving,
    // the kernel resets the connection before the client reads the 403 (HS2-1KGW0H).
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host}\r\n{extra_headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    connection.write_all(request.as_bytes()).unwrap();
    let mut response = String::new();
    let started = std::time::Instant::now();
    // GB2-QDG7HK: a response that never arrives names its request, so a CI recurrence shows which one stalls.
    if let Err(error) = connection.read_to_string(&mut response) {
        panic!(
            "{method} {path} had no complete response after {:?} (read timeout {timeout:?}): {error}; received {:?}",
            started.elapsed(),
            response.chars().take(200).collect::<String>()
        );
    }
    response
}

#[test]
fn requests_without_a_host_header_are_forbidden() {
    // HTTP/1.0 lets a request omit Host, so it reaches the origin guard (HS2-FG6AH2).
    let (_server, address) = RunningServer::start(None);
    let timeout = Duration::from_secs(5);
    let mut connection = TcpStream::connect_timeout(&address, timeout).unwrap();
    connection.set_read_timeout(Some(timeout)).unwrap();
    connection.set_write_timeout(Some(timeout)).unwrap();
    connection
        .write_all(b"GET /api/v1/health HTTP/1.0\r\n\r\n")
        .unwrap();
    let mut response = String::new();
    connection.read_to_string(&mut response).unwrap();
    assert!(
        response.starts_with("HTTP/1.0 403 Forbidden")
            || response.starts_with("HTTP/1.1 403 Forbidden"),
        "{response}"
    );
}

#[test]
fn rejected_requests_with_a_body_are_answered_without_resetting_the_connection() {
    // The origin guard answers 403 after the headers. A client that sends its body in pieces can have the
    // connection reset before it reads that answer, about 1 in 25 times (HS2-1KGW0H), so repeat the request.
    let (_server, address) = RunningServer::start(None);
    let headers = "Content-Type: application/json\r\nOrigin: https://foreign.example\r\n";
    for attempt in 0..300 {
        let response = exchange(
            address,
            "PUT",
            "/api/v1/settings",
            &address.to_string(),
            headers,
            r#"{"appearance":"system"}"#,
        );
        assert!(
            response.starts_with("HTTP/1.1 403 Forbidden"),
            "attempt {attempt}: {response}"
        );
    }
}

#[test]
fn health_is_available_through_the_real_loopback_service() {
    let (_server, address) = RunningServer::start(None);
    assert!(IpAddr::is_loopback(&address.ip()));

    let response = get(address, "/api/v1/health");
    let (headers, body) = response.split_once("\r\n\r\n").unwrap();
    assert!(headers.starts_with("HTTP/1.1 200 OK"));
    assert!(headers.contains("content-type: application/json"));
    assert_eq!(
        serde_json::from_str::<ServiceHealth>(body).unwrap(),
        ServiceHealth::ready()
    );
    assert!(get(address, "/api/v2/health").starts_with("HTTP/1.1 404 Not Found"));
}

#[test]
fn built_pages_and_assets_are_served_by_the_same_application_origin() {
    let directory = tempfile::tempdir().unwrap();
    std::fs::create_dir(directory.path().join("ux-demo")).unwrap();
    std::fs::write(
        directory.path().join("index.html"),
        "<title>Glassbox</title>",
    )
    .unwrap();
    std::fs::write(
        directory.path().join("ux-demo/index.html"),
        "<title>Catalog</title>",
    )
    .unwrap();
    std::fs::write(directory.path().join("app.js"), "console.log('Glassbox');").unwrap();
    let (_host, address) = RunningServer::start(Some(directory.path()));
    assert!(get(address, "/").contains("<title>Glassbox</title>"));
    let catalog_redirect = get(address, "/ux-demo");
    assert!(catalog_redirect.starts_with("HTTP/1.1 307 Temporary Redirect"));
    assert!(catalog_redirect.contains("location: /ux-demo/"));
    assert!(get(address, "/ux-demo/").contains("<title>Catalog</title>"));
    let js = get(address, "/app.js");
    assert!(js.starts_with("HTTP/1.1 200 OK"));
    assert!(js.contains("javascript"));
    assert_eq!(
        request(address, "/api/v1/health", "host.example.test", "")
            .lines()
            .next(),
        Some("HTTP/1.1 403 Forbidden")
    );
    let disallowed = [
        "Origin: https://example.test\r\n",
        "Sec-Fetch-Site: cross-site\r\n",
    ];
    for extra in disallowed {
        assert!(
            request(address, "/api/v1/health", &address.to_string(), extra)
                .starts_with("HTTP/1.1 403 Forbidden")
        );
    }
}

#[test]
fn difftool_input_is_only_published_for_a_difftool_launch() {
    let (_ordinary, ordinary_address) = RunningServer::start(None);
    assert!(get(ordinary_address, "/api/v1/difftool").starts_with("HTTP/1.1 404 Not Found"));

    let before = OsStr::new("before with spaces & punctuation");
    let after = OsStr::new("after with spaces & punctuation");
    let (_server, address) =
        RunningServer::start_with_args(None, &[OsStr::new("--difftool"), before, after]);
    let response = get(address, "/api/v1/difftool");
    let (headers, body) = response.split_once("\r\n\r\n").unwrap();
    assert!(headers.starts_with("HTTP/1.1 200 OK"));
    let input = serde_json::from_str::<DifftoolInput>(body).unwrap();
    assert_eq!(input.before, std::path::absolute(before).unwrap());
    assert_eq!(input.after, std::path::absolute(after).unwrap());
    assert!(
        request(
            address,
            "/api/v1/difftool",
            &address.to_string(),
            "Origin: https://example.test\r\n"
        )
        .starts_with("HTTP/1.1 403 Forbidden")
    );
}

#[test]
fn appearance_round_trips_through_the_host_and_survives_restart() {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("settings.json");
    let (server, address) = RunningServer::start_configured(None, &[], Some(directory.path()));
    let path = "/api/v1/settings";
    let json = "Content-Type: application/json\r\n";
    let put = |body| exchange(address, "PUT", path, &address.to_string(), json, body);

    assert!(get(address, path).ends_with(r#"{"appearance":"system"}"#));
    assert!(put(r#"{"appearance":"light"}"#).ends_with(r#"{"appearance":"light"}"#));
    assert!(put(r#"{"appearance":"dark"}"#).ends_with(r#"{"appearance":"dark"}"#));
    assert!(put("{}").starts_with("HTTP/1.1 422"));
    let foreign = format!("{json}Origin: https://foreign.example\r\n");
    assert!(
        exchange(
            address,
            "PUT",
            path,
            &address.to_string(),
            &foreign,
            r#"{"appearance":"system"}"#
        )
        .starts_with("HTTP/1.1 403")
    );
    assert!(std::fs::read_to_string(&file).unwrap().contains("dark"));
    drop(server);

    let (_server, address) = RunningServer::start_configured(None, &[], Some(directory.path()));
    assert!(get(address, path).ends_with(r#"{"appearance":"dark"}"#));
}

#[test]
fn desktop_file_actions_validate_comparison_path_and_reject_snapshots() {
    let root = tempfile::tempdir().unwrap();
    let before = root.path().join("before.txt");
    let after = root.path().join("after with spaces.txt");
    std::fs::write(&before, "before").unwrap();
    std::fs::write(&after, "after").unwrap();
    let (_server, address) = RunningServer::start_with_args(
        None,
        &[
            OsStr::new("--difftool"),
            before.as_os_str(),
            after.as_os_str(),
        ],
    );
    let request = |source: serde_json::Value, path: &str, action: &str| {
        exchange(
            address,
            "POST",
            "/api/v1/review/file/action",
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &serde_json::json!({"source": source, "index": 0, "path": path, "action": action})
                .to_string(),
        )
    };
    let direct = serde_json::json!({"kind": "paths", "before": before, "after": after});
    let response = request(direct.clone(), "after with spaces.txt", "copy_absolute");
    assert!(response.starts_with("HTTP/1.1 200"), "{response}");
    let (_, body) = response.split_once("\r\n\r\n").unwrap();
    assert_eq!(
        serde_json::from_str::<std::path::PathBuf>(body).unwrap(),
        after
    );
    let stale = request(direct, "other.txt", "open");
    assert!(stale.starts_with("HTTP/1.1 400"), "{stale}");
    assert!(stale.contains("changed-file list has changed"));
    let snapshot = request(
        serde_json::json!({"kind": "difftool"}),
        "after with spaces.txt",
        "reveal",
    );
    assert!(snapshot.starts_with("HTTP/1.1 400"), "{snapshot}");
    assert!(snapshot.contains("without a verified live path"));
}

#[test]
fn discussion_publishes_edits_replies_and_attachments_and_rejects_stale_anchors() {
    use serde_json::{Value, json};

    let directory = tempfile::tempdir().unwrap();
    let before = directory.path().join("before.txt");
    let after = directory.path().join("after.txt");
    std::fs::write(&before, "before\n").unwrap();
    std::fs::write(&after, "after\n").unwrap();
    let (host, address) = RunningServer::start_configured(None, &[], Some(directory.path()));
    let selection = json!({"source":{"kind":"paths","before":before,"after":after},"path":"after.txt","index":0});
    let post = |route: &str, value: Value| {
        let response = exchange(
            address,
            "POST",
            route,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &value.to_string(),
        );
        let (header, body) = response.split_once("\r\n\r\n").unwrap();
        (header[..12].to_string(), body.to_string())
    };
    let (status, file) = post("/api/v1/review/file", selection.clone());
    assert_eq!(status, "HTTP/1.1 200");
    let revision = serde_json::from_str::<Value>(&file).unwrap()["revision"].clone();
    let discuss = |operation: Value| {
        post(
            "/api/v1/review/discussion",
            json!({"selection":selection,"operation":operation}),
        )
    };
    let prepare = || post("/api/v1/review/handoff", selection["source"].clone());
    let (status, first_instruction) = prepare();
    assert_eq!(status, "HTTP/1.1 200");
    let instruction: String = serde_json::from_str(&first_instruction).unwrap();
    assert!(instruction.contains("review.md"));
    let create = |markdown| {
        json!({
            "kind":"create", "author":"Reviewer", "markdown":markdown, "category":"style",
            "anchor":{"path":"after.txt","side":"after","revision":revision,"target":{"kind":"line","start":1,"end":1}},
        })
    };
    let (status, _) = discuss(create("First"));
    assert_eq!(status, "HTTP/1.1 200");
    let (status, list) = discuss(create("Second"));
    assert_eq!(status, "HTTP/1.1 200");
    let list: Value = serde_json::from_str(&list).unwrap();
    assert_eq!(list["threads"].as_array().unwrap().len(), 2);
    let (status, _) = discuss(
        json!({"kind":"apply","id":1,"revision":1,"change":{"kind":"reply","author":"Other reviewer","markdown":"Reply"}}),
    );
    assert_eq!(status, "HTTP/1.1 200");
    let (status, list) = discuss(
        json!({"kind":"attach","id":1,"revision":2,"filename":"evidence.txt","content":"dGVzdA=="}),
    );
    assert_eq!(status, "HTTP/1.1 200");
    let list: Value = serde_json::from_str(&list).unwrap();
    assert_eq!(
        list["threads"][0]["opening"]["attachments"][0]["filename"],
        "evidence.txt"
    );
    assert!(
        list["threads"][0]["opening"]["attachments"][0]
            .get("bytes")
            .is_none()
    );
    assert_eq!(
        list["threads"][0]["replies"][0]["message"]["author"],
        "Other reviewer"
    );
    assert_eq!(list["threads"][1]["replies"].as_array().unwrap().len(), 0);
    let (status, _) =
        discuss(json!({"kind":"apply","id":1,"revision":1,"change":{"kind":"remove_thread"}}));
    assert_eq!(status, "HTTP/1.1 409");

    std::fs::write(&after, "a new revision\n").unwrap();
    assert_eq!(discuss(create("Stale line")).0, "HTTP/1.1 409");
    let (status, updated_instruction) = prepare();
    assert_eq!(status, "HTTP/1.1 200");
    assert_eq!(updated_instruction, first_instruction);
    let bundles: Vec<_> = std::fs::read_dir(directory.path().join("feedback"))
        .unwrap()
        .map(|entry| entry.unwrap())
        .filter(|entry| {
            entry.file_type().unwrap().is_dir()
                && entry.file_name().to_string_lossy().starts_with("review-")
        })
        .collect();
    assert_eq!(bundles.len(), 1);
    let markdown = std::fs::read_to_string(bundles[0].path().join("review.md")).unwrap();
    assert!(
        markdown.contains("First")
            && markdown.contains("Second")
            && markdown.contains("evidence.txt")
    );

    drop(host);
    let (_restarted, address) = RunningServer::start_configured(None, &[], Some(directory.path()));
    let post = |route: &str, value: Value| {
        let response = exchange(
            address,
            "POST",
            route,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &value.to_string(),
        );
        let (header, body) = response.split_once("\r\n\r\n").unwrap();
        (
            header[..12].to_string(),
            serde_json::from_str::<Value>(body).unwrap(),
        )
    };
    let source = &selection["source"];
    let reversed = json!({"kind":"paths","before":after,"after":before});
    let (_, reversed_reviews) = post("/api/v1/review/saved", json!({"source":reversed}));
    assert_eq!(reversed_reviews["reviews"], json!([]));
    let (status, saved_reviews) = post("/api/v1/review/saved", json!({"source":source}));
    assert_eq!(status, "HTTP/1.1 200");
    assert_eq!(saved_reviews["active"], false);
    let id = &saved_reviews["reviews"][0]["id"];
    let (status, restored) = post("/api/v1/review/saved", json!({"source":source,"id":id}));
    assert_eq!(status, "HTTP/1.1 200");
    assert_eq!(restored["active"], true);
    assert_eq!(restored["paths"], json!(["after.txt"]));
    let (_, result) = post("/api/v1/review/discussion", json!({"selection":selection}));
    assert_eq!(result["threads"], list["threads"]);
    assert_eq!(
        post("/api/v1/review/handoff", source.clone()).1,
        Value::String(instruction)
    );

    // HS2-42A696: deleting one saved review is confirmed, owned, and refused while open.
    let text = |address: std::net::SocketAddr, value: Value| {
        let response = exchange(
            address,
            "POST",
            "/api/v1/review/saved/delete",
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &value.to_string(),
        );
        let (header, body) = response.split_once("\r\n\r\n").unwrap();
        (header[..12].to_string(), body.to_string())
    };
    let unconfirmed = json!({"source":source,"id":id,"confirmed":false});
    assert_eq!(text(address, unconfirmed).0, "HTTP/1.1 400");
    let open = json!({"source":source,"id":id,"confirmed":true});
    let (status, body) = text(address, open.clone());
    assert_eq!(status, "HTTP/1.1 409", "{body}");
    assert!(body.contains("open in Glassbox"), "{body}");
    drop(_restarted);
    let (_again, address) = RunningServer::start_configured(None, &[], Some(directory.path()));
    let foreign = json!({"source":reversed,"id":id,"confirmed":true});
    assert_eq!(text(address, foreign).0, "HTTP/1.1 404");
    let invalid = json!({"source":source,"id":"../outside","confirmed":true});
    assert_eq!(text(address, invalid).0, "HTTP/1.1 400");
    let (status, body) = text(address, open.clone());
    assert_eq!(status, "HTTP/1.1 200", "{body}");
    let view: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(view["reviews"], json!([]));
    let bundles = std::fs::read_dir(directory.path().join("feedback"))
        .unwrap()
        .filter(|entry| {
            entry
                .as_ref()
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("review-")
        })
        .count();
    assert_eq!(bundles, 0, "the chosen review's directory was removed");
    assert_eq!(text(address, open).0, "HTTP/1.1 404");
}

#[test]
#[ignore = "requires a current local Hot Sheet CLI"]
fn export_sends_to_a_new_and_an_existing_ticket_without_replaying_delivery() {
    use serde_json::{Value, json};
    let scratch = tempfile::tempdir().unwrap();
    let store = scratch.path().join("export.hs2");
    std::fs::create_dir(&store).unwrap();
    let cli = |args: &[&str]| {
        let output = Command::new("hotsheet-cli")
            .arg("-C")
            .arg(&store)
            .args(args)
            .args(["--actor-role=human", "--actor-id=glassbox-test"])
            .env_remove("HOTSHEET_STORE")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8(output.stdout).unwrap()
    };
    cli(&["init", "--prefix=GBEXP"]);
    let before = scratch.path().join("before.txt");
    let after = scratch.path().join("after.txt");
    std::fs::write(&before, "before\n").unwrap();
    std::fs::write(&after, "after\n").unwrap();
    let (_host, address) = RunningServer::start_configured(None, &[], Some(scratch.path()));
    let source = json!({"kind":"paths","before":before,"after":after});
    let raw_route = |path: &str, input: Value| {
        exchange(
            address,
            "POST",
            path,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &input.to_string(),
        )
    };
    let route = |path: &str, input: Value| {
        let response = raw_route(path, input);
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("HTTP/1.1 200"), "{response}");
        serde_json::from_str::<Value>(body).unwrap()
    };
    let selection = json!({"source":source,"index":0,"path":"after.txt"});
    let content = route("/api/v1/review/file", selection.clone());
    let discuss = |operation: Value| {
        route(
            "/api/v1/review/discussion",
            json!({"selection":selection,"operation":operation}),
        )
    };
    for text in ["Keep this thread", "Exclude this thread"] {
        discuss(
            json!({"kind":"create","anchor":{"path":"after.txt","side":"after","revision":content["revision"],
            "target":{"kind":"line","start":1,"end":1}},"category":"note","author":"Fixture","markdown":text}),
        );
    }
    let preview = route(
        "/api/v1/review/export/preview",
        json!({"source":source,"destination":store}),
    );
    let kept = &preview["feedback"]["entries"][0];
    let excluded = &preview["feedback"]["entries"][1];
    let view = discuss(
        json!({"kind":"attach","id":kept["id"],"revision":kept["revision"],"filename":"keep.txt","content":"a2VlcA=="}),
    );
    discuss(
        json!({"kind":"attach","id":excluded["id"],"revision":excluded["revision"],"filename":"exclude.txt","content":"ZXhjbHVkZQ=="}),
    );
    let kept_revision = &view["threads"][0]["revision"];
    let view = discuss(
        json!({"kind":"apply","id":kept["id"],"revision":kept_revision,"change":{
        "kind":"reply","author":"Fixture","markdown":"Keep this reply"}}),
    );
    let kept_revision = &view["threads"][0]["revision"];
    let created = json!({"id":"00000000-0000-0000-0000-000000000001","source":source,"destination":store,
        "request":{"target":{"kind":"new"},"title":"Fixture review","summary":"First delivery"}});
    let receipt = route("/api/v1/review/export/send", created.clone());
    assert_eq!(route("/api/v1/review/export/send", created), receipt);
    let ticket = receipt["ticket"].as_str().unwrap();
    let preview = route(
        "/api/v1/review/export/preview",
        json!({"source":source,"destination":store,"recent":true}),
    );
    assert_eq!(preview["recent"][0]["slug"], ticket);
    let search = |query: &str| {
        route(
            "/api/v1/review/export/tickets",
            json!({"destination":store,"query":query}),
        )
    };
    assert_eq!(search(ticket)[0]["slug"], ticket);
    assert_eq!(
        search(ticket.rsplit_once('-').unwrap().1)[0]["slug"],
        ticket
    );
    assert_eq!(search("first delivery")[0]["slug"], ticket);
    assert_eq!(search("no such fixture ticket"), json!([]));
    assert!(
        raw_route(
            "/api/v1/review/export/tickets",
            json!({"destination":store.join("missing.hs2"),"query":"fixture"}),
        )
        .starts_with("HTTP/1.1 400")
    );
    let mut selective = json!({"id":"00000000-0000-0000-0000-000000000002","source":source,
        "destination":store,"request":{"target":{"kind":"existing","reference":ticket},"summary":"Second delivery"},
        "selection":[{"id":kept["id"],"revision":kept["revision"]}]});
    let endpoint = "/api/v1/review/export/send";
    assert!(raw_route(endpoint, selective.clone()).starts_with("HTTP/1.1 409"));
    selective["selection"] = json!([]);
    assert!(raw_route(endpoint, selective.clone()).starts_with("HTTP/1.1 400"));
    selective["selection"] = json!([{"id":kept["id"],"revision":kept_revision}]);
    let appended = route(endpoint, selective.clone());
    assert_eq!(route(endpoint, selective), appended);
    assert_eq!(appended["ticket"], ticket);
    assert_ne!(appended["batch_id"], receipt["batch_id"]);
    let written = cli(&["show", ticket]);
    assert_eq!(written.matches("First delivery").count(), 1);
    assert_eq!(written.matches("Second delivery").count(), 1);
    assert!(written.contains("status: not_started"));
    let batch = appended["batch_id"].as_str().unwrap();
    let files: Vec<_> = std::fs::read_dir(store.join("attachments"))
        .unwrap()
        .flat_map(|directory| std::fs::read_dir(directory.unwrap().path()).unwrap())
        .flat_map(|directory| std::fs::read_dir(directory.unwrap().path()).unwrap())
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with(batch)
        })
        .collect();
    assert_eq!(files.len(), 2);
    let document = files
        .iter()
        .find(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .ends_with("-review.md")
        })
        .unwrap();
    let document = std::fs::read_to_string(document).unwrap();
    assert!(document.contains("Keep this thread"));
    assert!(document.contains("Keep this reply"));
    assert!(document.contains("keep.txt"));
    assert!(!document.contains("Exclude this thread"));
    assert!(!document.contains("exclude.txt"));
}

#[test]
fn built_in_mermaid_uses_the_selected_sources_and_respects_explicit_external_configuration() {
    use serde_json::{Value, json};

    let scratch = tempfile::tempdir().unwrap();
    let assets = scratch.path().join("web");
    std::fs::create_dir_all(assets.join("ux-demo")).unwrap();
    std::fs::create_dir_all(assets.join("assets")).unwrap();
    std::fs::write(assets.join("index.html"), "Fixture").unwrap();
    std::fs::write(assets.join("ux-demo/index.html"), "Fixture").unwrap();
    std::fs::write(assets.join("assets/diagram-worker-fixture.js"), "0;").unwrap();

    let before = scratch.path().join("before.mmd");
    let after = scratch.path().join("after.mmd");
    let original = "flowchart LR\n  One --> Two\n";
    let updated = "flowchart LR\n  One --> Three\n";
    std::fs::write(&before, original).unwrap();
    std::fs::write(&after, updated).unwrap();
    let selection = json!({"source":{"kind":"paths","before":before,"after":after},"index":0,"path":"after.mmd"});
    let post = |address: SocketAddr, endpoint: &str, value: &Value| {
        let response = exchange(
            address,
            "POST",
            endpoint,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &value.to_string(),
        );
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        (
            head.lines().next().unwrap().to_owned(),
            serde_json::from_str::<Value>(body).unwrap_or_else(|_| json!(body)),
        )
    };
    let (_host, address) =
        RunningServer::start_configured(Some(&assets), &[], Some(scratch.path()));
    let settings = get(address, "/api/v1/settings/renderers");
    assert!(settings.contains(r#""state":"builtin""#));
    let worker = get(address, "/assets/diagram-worker-fixture.js");
    assert!(worker.contains(&format!("connect-src http://{address}/assets/")));
    let (status, selected) = post(address, "/api/v1/review/file", &selection);
    assert_eq!(status, "HTTP/1.1 200 OK");
    assert_eq!(selected["diagram"], true);
    let mut request = selection.clone();
    request["revision"] = selected["revision"].clone();
    let (_, reply) = post(address, "/api/v1/review/diagram", &request);
    assert_eq!(
        reply,
        json!({"format":"mermaid","sources":{"before":original,"after":updated}})
    );

    let (_, discussion) = post(
        address,
        "/api/v1/review/discussion",
        &json!({"selection":selection,"operation":{
            "kind":"create","anchor":{"path":"after.mmd","side":"after","revision":selected["revision"],"target":{"kind":"line","start":2,"end":2}},
            "category":"note","author":"Fixture","markdown":"Diagram evidence"
        }}),
    );
    let thread = &discussion["threads"][0];
    let (_, attached) = post(
        address,
        "/api/v1/review/discussion",
        &json!({"selection":selection,"operation":{
            "kind":"attach","id":thread["id"],"revision":thread["revision"],"filename":"diagram.mmd","content":"Zmxvd2NoYXJ0IExSCiBBIC0tPiBCCg=="
        }}),
    );
    let attachment = &attached["threads"][0]["opening"]["attachments"][0]["id"];
    let (_, preview) = post(
        address,
        "/api/v1/review/diagram/attachment",
        &json!({
            "selection": selection, "thread": thread["id"], "attachment":attachment
        }),
    );
    assert_eq!(
        preview,
        json!({"source":"flowchart LR\n A --> B\n","svg":null,"builtin":"mermaid"})
    );

    std::fs::write(&after, "flowchart LR\n Changed --> Source").unwrap();
    assert_eq!(
        post(address, "/api/v1/review/diagram", &request).0,
        "HTTP/1.1 409 Conflict"
    );

    for variable in ["GLASSBOX_CONTENT_RENDERER", "GLASSBOX_MERMAID_EXECUTABLE"] {
        let (_override_host, override_address) = RunningServer::start_in_environment(
            Some(&assets),
            &[],
            Some(scratch.path()),
            &[(variable, OsStr::new("explicit-relative"))],
        );
        let (_, selected) = post(override_address, "/api/v1/review/file", &selection);
        assert_eq!(selected["diagram"], false, "{variable}");
    }
}

#[test]
fn built_in_graphviz_routes_authorized_sources_and_keeps_its_own_external_override() {
    use serde_json::{Value, json};

    let scratch = tempfile::tempdir().unwrap();
    let assets = scratch.path().join("web");
    std::fs::create_dir_all(assets.join("ux-demo")).unwrap();
    std::fs::write(assets.join("index.html"), "Fixture").unwrap();
    std::fs::write(assets.join("ux-demo/index.html"), "Fixture").unwrap();
    let before = scratch.path().join("before.gv");
    let after = scratch.path().join("after.gv");
    let old = "digraph { a -> b }";
    let new = "digraph { a -> c }";
    std::fs::write(&before, old).unwrap();
    std::fs::write(&after, new).unwrap();
    let selection = json!({"source":{"kind":"paths","before":before,"after":after},"index":0,"path":"after.gv"});
    let post = |address: SocketAddr, endpoint: &str, value: &Value| {
        exchange(
            address,
            "POST",
            endpoint,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &value.to_string(),
        )
    };
    let (_host, address) =
        RunningServer::start_configured(Some(&assets), &[], Some(scratch.path()));
    let parse = |response: &str| {
        serde_json::from_str::<Value>(response.split_once("\r\n\r\n").unwrap().1).unwrap()
    };
    let file = parse(&post(address, "/api/v1/review/file", &selection));
    assert_eq!(file["diagram"], true);
    let mut diagram = selection;
    diagram["revision"] = file["revision"].clone();
    assert_eq!(
        parse(&post(address, "/api/v1/review/diagram", &diagram)),
        json!({"format":"graphviz","sources":{"before":old,"after":new}})
    );

    let (_external, external_address) = RunningServer::start_in_environment(
        Some(&assets),
        &[],
        Some(scratch.path()),
        &[(
            "GLASSBOX_GRAPHVIZ_EXECUTABLE",
            OsStr::new("explicit-external-dot"),
        )],
    );
    assert_eq!(
        parse(&post(external_address, "/api/v1/review/file", &diagram))["diagram"],
        false
    );
    let read = parse(&get(external_address, "/api/v1/settings/renderers"));
    let formats = read["formats"].as_array().unwrap();
    assert!(
        formats
            .iter()
            .any(|item| item["id"] == "mermaid" && item["state"] == "builtin")
    );
}

#[test]
fn renders_selected_diagrams_and_falls_back_for_attached_sources() {
    use serde_json::{Value, json};

    let scratch = tempfile::tempdir().unwrap();
    let program = scratch
        .path()
        .join(format!("diagram-renderer{}", std::env::consts::EXE_SUFFIX));
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/diagram_renderer.rs");
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let compile = Command::new(compiler)
        .arg(fixture)
        .arg("-o")
        .arg(&program)
        .output()
        .unwrap();
    assert!(
        compile.status.success(),
        "{}",
        String::from_utf8_lossy(&compile.stderr)
    );
    let assets = scratch.path().join("assets");
    std::fs::create_dir_all(assets.join("ux-demo")).unwrap();
    std::fs::write(assets.join("index.html"), "").unwrap();
    std::fs::write(assets.join("ux-demo/index.html"), "").unwrap();
    let (_host, address) = RunningServer::start_in_environment(
        Some(&assets),
        &[],
        Some(scratch.path()),
        &[("GLASSBOX_CONTENT_RENDERER", program.as_os_str())],
    );
    let post = |endpoint: &str, input: Value| {
        let response = exchange(
            address,
            "POST",
            endpoint,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &input.to_string(),
        );
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        (
            head.lines().next().unwrap().to_owned(),
            serde_json::from_str::<Value>(body).unwrap_or_else(|_| json!(body)),
        )
    };
    for extension in ["dot", "mmd", "puml"] {
        let before = scratch.path().join(format!("before.{extension}"));
        let after = scratch.path().join(format!("after.{extension}"));
        std::fs::write(&before, "old diagram\n").unwrap();
        std::fs::write(&after, "new diagram\n").unwrap();
        let path = format!("after.{extension}");
        let selection =
            json!({"source":{"kind":"paths","before":before,"after":after},"index":0,"path":path});
        let (status, file) = post("/api/v1/review/file", selection.clone());
        assert_eq!(status, "HTTP/1.1 200 OK", "{file}");
        assert_eq!(file["diagram"], true, "{file}");
        let mut render = selection.clone();
        render["revision"] = file["revision"].clone();
        let (status, rendered) = post("/api/v1/review/diagram", render.clone());
        assert_eq!(status, "HTTP/1.1 200 OK");
        assert!(
            rendered["before"]
                .as_str()
                .unwrap()
                .contains("Diagram fixture")
        );
        assert!(
            rendered["after"]
                .as_str()
                .unwrap()
                .contains("Diagram fixture")
        );
        if extension != "dot" {
            continue;
        }
        let (_, discussion) = post(
            "/api/v1/review/discussion",
            json!({"selection":selection,"operation":{
                "kind":"create","anchor":{"path":path,"side":"after","revision":file["revision"],"target":{"kind":"line","start":1,"end":1}},
                "category":"note","author":"Fixture","markdown":"See attached diagram"
            }}),
        );
        let thread = &discussion["threads"][0];
        let (_, attached) = post(
            "/api/v1/review/discussion",
            json!({"selection":selection,"operation":{
                "kind":"attach","id":thread["id"],"revision":thread["revision"],"filename":"fallback.mmd","content":"Y2Fubm90LXJlbmRlcg=="
            }}),
        );
        let attachment = &attached["threads"][0]["opening"]["attachments"][0]["id"];
        let request = json!({"selection":selection,"thread":thread["id"],"attachment":attachment});
        let (status, preview) = post("/api/v1/review/diagram/attachment", request.clone());
        assert_eq!(status, "HTTP/1.1 200 OK");
        assert_eq!(preview["source"], "cannot-render");
        assert_eq!(preview["svg"], Value::Null);
        let mut wrong_selection = request;
        wrong_selection["selection"]["path"] = json!("unrelated.dot");
        assert_eq!(
            post("/api/v1/review/diagram/attachment", wrong_selection).0,
            "HTTP/1.1 404 Not Found"
        );
        std::fs::write(after, "cannot-render").unwrap();
        assert_eq!(
            post("/api/v1/review/diagram", render.clone()).0,
            "HTTP/1.1 409 Conflict"
        );
        render["revision"] = post("/api/v1/review/file", selection).1["revision"].clone();
        assert_eq!(
            post("/api/v1/review/diagram", render).0,
            "HTTP/1.1 422 Unprocessable Entity"
        );
    }
}

#[test]
fn gb2_8yy3tm_plugin_paths_saved_in_settings_render_and_environment_variables_win() {
    use serde_json::{Value, json};

    let scratch = tempfile::tempdir().unwrap();
    // Named like the bundled adapter so the report lists each format's tools.
    let program = scratch.path().join(format!(
        "glassbox-render-local{}",
        std::env::consts::EXE_SUFFIX
    ));
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/diagram_renderer.rs");
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let compile = Command::new(compiler)
        .arg(fixture)
        .arg("-o")
        .arg(&program)
        .output()
        .unwrap();
    assert!(
        compile.status.success(),
        "{}",
        String::from_utf8_lossy(&compile.stderr)
    );
    let java = scratch.path().join("saved-java");
    std::fs::write(&java, b"java").unwrap();
    let assets = scratch.path().join("assets");
    std::fs::create_dir_all(assets.join("ux-demo")).unwrap();
    std::fs::write(assets.join("index.html"), "").unwrap();
    std::fs::write(assets.join("ux-demo/index.html"), "").unwrap();
    let settings = scratch.path().join("settings");
    let send = |address: SocketAddr, method: &str, endpoint: &str, input: Value| {
        let response = exchange(
            address,
            method,
            endpoint,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &input.to_string(),
        );
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        (
            head.lines().next().unwrap().to_owned(),
            serde_json::from_str::<Value>(body).unwrap_or_else(|_| json!(body)),
        )
    };
    let readiness = |address: SocketAddr| {
        let response = get(address, "/api/v1/settings/renderers");
        serde_json::from_str::<Value>(response.split_once("\r\n\r\n").unwrap().1).unwrap()
    };
    let format = |report: &Value, id: &str| {
        report["formats"]
            .as_array()
            .unwrap()
            .iter()
            .find(|format| format["id"] == id)
            .unwrap()
            .clone()
    };
    let before = scratch.path().join("before.puml");
    let after = scratch.path().join("after.puml");
    std::fs::write(&before, "old diagram\n").unwrap();
    std::fs::write(&after, "new diagram\n").unwrap();
    let selection = json!({"source":{"kind":"paths","before":before,"after":after},"index":0,"path":"after.puml"});
    let render = |address: SocketAddr| {
        let (status, file) = send(address, "POST", "/api/v1/review/file", selection.clone());
        assert_eq!(status, "HTTP/1.1 200 OK", "{file}");
        let mut input = selection.clone();
        input["revision"] = file["revision"].clone();
        let (status, rendered) = send(address, "POST", "/api/v1/review/diagram", input);
        assert_eq!(status, "HTTP/1.1 200 OK", "{rendered}");
        rendered["after"].as_str().unwrap().to_owned()
    };

    let (_host, address) =
        RunningServer::start_in_environment(Some(&assets), &[], Some(&settings), &[]);
    let report = readiness(address);
    assert_eq!(report["renderer"]["state"], "not_configured");
    assert_eq!(report["renderer"]["source"], "none");
    assert_eq!(report["renderer"]["key"], "renderer");
    assert_eq!(format(&report, "mermaid")["state"], "builtin");
    let route = "/api/v1/settings/plugins/renderer";
    assert_eq!(
        send(address, "PUT", route, json!({"path":"relative/renderer"})),
        (
            "HTTP/1.1 400 Bad Request".to_owned(),
            json!("Enter an absolute path.")
        )
    );
    assert_eq!(
        send(
            address,
            "PUT",
            "/api/v1/settings/plugins/GLASSBOX_CONTENT_RENDERER",
            json!({"path":null})
        )
        .0,
        "HTTP/1.1 400 Bad Request"
    );

    // A saved renderer applies without a restart, and the saved Java path reaches it as its variable.
    assert_eq!(
        send(address, "PUT", route, json!({"path":program})).0,
        "HTTP/1.1 204 No Content"
    );
    assert_eq!(
        send(
            address,
            "PUT",
            "/api/v1/settings/plugins/java",
            json!({"path":java})
        )
        .0,
        "HTTP/1.1 204 No Content"
    );
    let report = readiness(address);
    assert_eq!(report["renderer"]["state"], "local");
    assert_eq!(report["renderer"]["source"], "settings");
    assert_eq!(report["renderer"]["path"], json!(program));
    assert_ne!(format(&report, "mermaid")["state"], "builtin");
    let plantuml = format(&report, "plantuml");
    let saved_java = plantuml["requirements"]
        .as_array()
        .unwrap()
        .iter()
        .find(|requirement| requirement["key"] == "java")
        .unwrap();
    assert_eq!(saved_java["source"], "settings");
    assert_eq!(saved_java["state"], "ok");
    assert_eq!(saved_java["path"], json!(java));
    let java_text = java.to_string_lossy().replace('\\', "/");
    assert!(render(address).contains(&format!("java:{java_text}")));

    // Variables the host started with win over saved paths.
    let variable_java = scratch.path().join("variable-java");
    std::fs::write(&variable_java, b"java").unwrap();
    let (_launched, launched) = RunningServer::start_in_environment(
        Some(&assets),
        &[],
        Some(&settings),
        &[
            ("GLASSBOX_CONTENT_RENDERER", program.as_os_str()),
            ("GLASSBOX_JAVA_EXECUTABLE", variable_java.as_os_str()),
        ],
    );
    let report = readiness(launched);
    assert_eq!(report["renderer"]["source"], "environment");
    let variable = format(&report, "plantuml")["requirements"]
        .as_array()
        .unwrap()
        .iter()
        .find(|requirement| requirement["key"] == "java")
        .unwrap()
        .clone();
    assert_eq!(variable["source"], "environment");
    assert_eq!(variable["variable"], "GLASSBOX_JAVA_EXECUTABLE");
    let variable_text = variable_java.to_string_lossy().replace('\\', "/");
    assert!(render(launched).contains(&format!("java:{variable_text}")));

    // Clearing the saved renderer returns to the built-in previews.
    assert_eq!(
        send(address, "PUT", route, json!({"path":""})).0,
        "HTTP/1.1 204 No Content"
    );
    let report = readiness(address);
    assert_eq!(report["renderer"]["state"], "not_configured");
    assert_eq!(format(&report, "mermaid")["state"], "builtin");
}

#[test]
fn analysis_uses_provider_jobs_with_progress_results_cancellation_stale_and_unavailable_states() {
    use serde_json::{Value, json};

    let root = tempfile::tempdir().unwrap();
    let registry = root.path().join("providers");
    std::fs::create_dir(&registry).unwrap();
    let program = root
        .path()
        .join(format!("fixture-provider{}", std::env::consts::EXE_SUFFIX));
    let source_code =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/analysis_provider.rs");
    let rustc = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let compile = Command::new(rustc)
        .arg("--edition=2024")
        .arg(source_code)
        .arg("-o")
        .arg(&program)
        .output()
        .unwrap();
    assert!(
        compile.status.success(),
        "{}",
        String::from_utf8_lossy(&compile.stderr)
    );
    let manifest = json!({"version":1,"id":"fixture","name":"Fixture","executable":program});
    std::fs::write(registry.join("fixture.json"), manifest.to_string()).unwrap();

    let before = root.path().join("before.txt");
    let after = root.path().join("after.txt");
    std::fs::write(&before, "before\n").unwrap();
    std::fs::write(&after, "after\n").unwrap();
    let source = json!({"kind":"paths","before":before,"after":after});
    let counter = root.path().join("generation-count");
    let cache = root.path().join("analysis-cache");
    let environment = [
        ("GLASSBOX_AI_PROVIDER_DIRECTORY", registry.as_os_str()),
        ("GLASSBOX_AI_PROVIDER", OsStr::new("fixture")),
        ("GLASSBOX_AI_MODEL_REVISION", OsStr::new("fixture-revision")),
        ("GLASSBOX_ANALYSIS_CACHE_DIRECTORY", cache.as_os_str()),
        ("GLASSBOX_TEST_GENERATIONS", counter.as_os_str()),
    ];
    let (_host, address) =
        RunningServer::start_in_environment(None, &[], Some(root.path()), &environment);
    let (_disabled_host, disabled_address) =
        RunningServer::start_configured(None, &[], Some(root.path()));
    let call = |address: SocketAddr, method: &str, path: &str, input: Value| {
        let body = if input.is_null() {
            String::new()
        } else {
            input.to_string()
        };
        let response = exchange(
            address,
            method,
            path,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &body,
        );
        let (head, serialized) = response.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("HTTP/1.1 200"), "{response}");
        serde_json::from_str::<Value>(serialized).unwrap()
    };
    let start = |address, mode| {
        let accepted = call(
            address,
            "POST",
            "/api/v1/review/analysis",
            json!({"source":source,"mode":mode}),
        );
        assert_eq!(accepted["status"], "running");
        format!("/api/v1/review/analysis/{}", accepted["id"])
    };
    let wait_for = |address, endpoint: &str, predicate: fn(&Value) -> bool| {
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        loop {
            let state = call(address, "GET", endpoint, Value::Null);
            if predicate(&state) {
                break state;
            }
            assert!(std::time::Instant::now() < deadline, "{state}");
            std::thread::sleep(Duration::from_millis(15));
        }
    };
    let done = |state: &Value| state["status"] != "running";
    let ready = |state: &Value| state["total"] == 1 || state["status"] != "running";

    let risk = start(address, "risk");
    let simultaneous = start(address, "risk");
    let result = wait_for(address, &risk, done);
    assert_eq!(
        wait_for(address, &simultaneous, done)["result"],
        result["result"]
    );
    assert_eq!(
        std::fs::read_to_string(&counter).unwrap().lines().count(),
        1
    );
    let (_restart, restarted) =
        RunningServer::start_in_environment(None, &[], Some(root.path()), &environment);
    assert_eq!(
        wait_for(restarted, &start(restarted, "risk"), done)["result"],
        result["result"]
    );
    assert_eq!(
        std::fs::read_to_string(&counter).unwrap().lines().count(),
        1
    );
    let mut updated_environment = environment;
    updated_environment[2].1 = OsStr::new("different-model-revision");
    let (_updated, updated) =
        RunningServer::start_in_environment(None, &[], Some(root.path()), &updated_environment);
    assert_eq!(
        wait_for(updated, &start(updated, "risk"), done)["status"],
        "complete"
    );
    assert_eq!(
        std::fs::read_to_string(&counter).unwrap().lines().count(),
        2
    );

    assert_eq!(result["status"], "complete", "{result}");
    let file = &result["result"]["files"][0];
    assert_eq!(file["path"], "after.txt");
    assert!(
        file["analysis"]["aggregate"]
            .as_f64()
            .is_some_and(|score| (score - 0.6).abs() < 0.0001)
    );
    assert_eq!(
        file["analysis"]["observations"].as_array().unwrap().len(),
        1
    );
    let discussion = call(
        address,
        "POST",
        "/api/v1/review/discussion",
        json!({"selection":{"source":source,"index":0,"path":"after.txt"}}),
    );
    assert_eq!(discussion["threads"][0]["origin"]["kind"], "ai");
    assert_eq!(
        discussion["threads"][0]["anchor"]["revision"],
        file["revision"]
    );
    // GB2-JWB3SZ: the host records the analyzed line, so a stale AI note can look for it again.
    assert_eq!(discussion["threads"][0]["anchor"]["quote"], "after");
    let thread = discussion["threads"][0]["id"].clone();
    let relocate = |address| {
        call(
            address,
            "POST",
            "/api/v1/review/discussion/relocate",
            json!({"selection":{"source":source,"index":0,"path":"after.txt"},"thread":thread}),
        )
    };
    assert_eq!(relocate(address)["outcome"], "current");
    std::fs::write(&after, "inserted\nafter\n").unwrap();
    let found = relocate(address);
    assert_eq!(
        (&found["outcome"], &found["line"]),
        (&json!("suggestion"), &json!(2))
    );
    std::fs::write(&after, "after\nafter\n").unwrap();
    assert_eq!(relocate(address)["outcome"], "ambiguous");
    std::fs::write(&after, "after\n").unwrap();

    let guide = start(address, "guidance");
    let result = wait_for(address, &guide, done);
    assert_eq!(
        result["result"]["files"][0]["analysis"]["steps"][0]["text"],
        "Read the new value."
    );
    let narrative = start(address, "narrative");
    let result = wait_for(address, &narrative, done);
    assert_eq!(result["result"]["narrative"][0]["path"], "after.txt");

    std::fs::write(&after, "changed before cancellation\n").unwrap();
    assert_eq!(relocate(address)["outcome"], "missing");
    let cancelled = start(address, "guidance");
    assert_eq!(wait_for(address, &cancelled, ready)["status"], "running");
    assert_eq!(
        call(address, "DELETE", &cancelled, Value::Null)["status"],
        "cancelled"
    );
    let stale = start(address, "risk");
    assert_eq!(wait_for(address, &stale, ready)["status"], "running");
    std::fs::write(&after, "another revision\n").unwrap();
    assert_eq!(wait_for(address, &stale, done)["status"], "stale");
    assert_eq!(
        call(address, "GET", &cancelled, Value::Null)["status"],
        "cancelled"
    );

    std::fs::write(&after, "INVALID_FIXTURE\n").unwrap();
    let malformed = start(address, "risk");
    assert_eq!(wait_for(address, &malformed, done)["status"], "failed");

    let before_folder = root.path().join("before-folder");
    let after_folder = root.path().join("after-folder");
    std::fs::create_dir(&before_folder).unwrap();
    std::fs::create_dir(&after_folder).unwrap();
    for path in ["healthy.ts", "unreliable.ts"] {
        std::fs::write(before_folder.join(path), "old\n").unwrap();
    }
    std::fs::write(after_folder.join("healthy.ts"), "new\n").unwrap();
    std::fs::write(after_folder.join("unreliable.ts"), "INVALID_FIXTURE\n").unwrap();
    let folder = json!({"kind":"paths","before":before_folder,"after":after_folder});
    let start_folder = || {
        let accepted = call(
            address,
            "POST",
            "/api/v1/review/analysis",
            json!({"source":folder,"mode":"guidance"}),
        );
        format!("/api/v1/review/analysis/{}", accepted["id"])
    };
    let partial = wait_for(address, &start_folder(), done);
    assert_eq!(partial["status"], "partial", "{partial}");
    assert_eq!(partial["result"]["files"][0]["path"], "healthy.ts");
    assert_eq!(partial["result"]["failures"][0]["path"], "unreliable.ts");
    std::fs::write(after_folder.join("unreliable.ts"), "INVALID_ONCE\n").unwrap();
    let recovered = wait_for(address, &start_folder(), done);
    assert_eq!(recovered["status"], "complete", "{recovered}");
    assert_eq!(recovered["result"]["files"].as_array().unwrap().len(), 2);

    let unavailable = start(disabled_address, "risk");
    assert_eq!(
        wait_for(disabled_address, &unavailable, done)["status"],
        "unavailable"
    );
    let route = "/api/v1/settings/analysis";
    let view = call(address, "GET", route, Value::Null);
    assert_eq!(view["preferences"]["provider"], "fixture");
    assert_eq!(view["provider_setup"], "available");
    assert_eq!(view["providers"].as_array().unwrap().len(), 1);
    let send = |method, endpoint: &str, input: Value| {
        exchange(
            address,
            method,
            endpoint,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &input.to_string(),
        )
    };
    for (method, path, input) in [
        (
            "POST",
            "/api/v1/settings/analysis/models",
            json!({"provider":"not-installed"}),
        ),
        (
            "PUT",
            route,
            json!({"provider":"not-installed","model":null,"guidance_topics":[]}),
        ),
    ] {
        assert!(send(method, path, input).starts_with("HTTP/1.1 400"));
    }
    assert_eq!(
        call(
            address,
            "POST",
            "/api/v1/settings/analysis/models",
            json!({"provider":"fixture"})
        ),
        json!(["fixture"])
    );
    let preferences = json!({"provider":"fixture","model":"fixture","guidance_topics":["testing"]});
    assert!(send("PUT", route, preferences.clone()).starts_with("HTTP/1.1 204"));
    // GB2-PRF4V6: an older client's top-level model is kept as the default provider's own model.
    let preferences = json!({
        "provider":"fixture",
        "provider_defaults":{"fixture":{"model":"fixture"}},
        "guidance_topics":["testing"]
    });
    std::fs::write(&after, "after\n").unwrap();
    let guided = wait_for(address, &start(address, "guidance"), done);
    assert_eq!(
        guided["result"]["files"][0]["analysis"]["overview"],
        "Guidance emphasized testing."
    );
    assert_eq!(
        call(restarted, "GET", route, Value::Null)["preferences"],
        preferences
    );
    assert!(send("PUT", route, json!({"provider":null,"model":null})).starts_with("HTTP/1.1 204"));
    let disabled = call(address, "GET", route, Value::Null);
    assert!(disabled["preferences"]["provider"].is_null());
    assert_eq!(disabled["provider_setup"], "available");
    assert_eq!(disabled["providers"].as_array().unwrap().len(), 1);
    assert_eq!(
        wait_for(address, &start(address, "risk"), done)["status"],
        "unavailable"
    );

    let fallback_settings = root.path().join("fallback-settings");
    let attempts = root.path().join("attempts");
    for id in [
        "primary-unavailable",
        "primary-rejected",
        "backup-unavailable",
        "backup-ready",
    ] {
        let executable = root
            .path()
            .join(format!("{id}{}", std::env::consts::EXE_SUFFIX));
        std::fs::copy(&program, &executable).unwrap();
        let manifest = json!({"version":1,"id":id,"name":id,"executable":executable});
        std::fs::write(registry.join(format!("{id}.json")), manifest.to_string()).unwrap();
    }
    let fallback_environment = [
        ("GLASSBOX_AI_PROVIDER_DIRECTORY", registry.as_os_str()),
        ("GLASSBOX_FIXTURE_ATTEMPTS", attempts.as_os_str()),
    ];
    let (_fallback_host, fallback_address) = RunningServer::start_in_environment(
        None,
        &[],
        Some(&fallback_settings),
        &fallback_environment,
    );
    let set = |provider: Option<&str>, backups: &[&str]| {
        exchange(
            fallback_address,
            "PUT",
            route,
            &fallback_address.to_string(),
            "Content-Type: application/json\r\n",
            &json!({"provider":provider,"model":null,"backup_providers":backups}).to_string(),
        )
    };
    for (provider, backups) in [
        (Some("primary-unavailable"), vec!["not-installed"]),
        (Some("primary-unavailable"), vec!["primary-unavailable"]),
        (
            Some("primary-unavailable"),
            vec!["backup-ready", "backup-ready"],
        ),
        (None, vec!["backup-ready"]),
    ] {
        assert!(set(provider, &backups).starts_with("HTTP/1.1 400"));
    }

    assert!(
        set(
            Some("primary-unavailable"),
            &["backup-unavailable", "backup-ready"]
        )
        .starts_with("HTTP/1.1 204")
    );
    assert_eq!(
        call(fallback_address, "GET", route, Value::Null)["preferences"]["backup_providers"],
        json!(["backup-unavailable", "backup-ready"])
    );
    assert!(
        !attempts.exists(),
        "saving settings must not call a provider"
    );
    let job = start(fallback_address, "risk");
    assert_eq!(wait_for(fallback_address, &job, done)["status"], "complete");
    assert_eq!(
        std::fs::read_to_string(&attempts)
            .unwrap()
            .lines()
            .collect::<Vec<_>>(),
        ["primary-unavailable", "backup-unavailable", "backup-ready"]
    );

    std::fs::write(&attempts, "").unwrap();
    assert!(set(Some("primary-unavailable"), &["backup-ready"]).starts_with("HTTP/1.1 204"));
    let job = start(fallback_address, "risk");
    assert_eq!(wait_for(fallback_address, &job, done)["status"], "complete");
    assert_eq!(
        std::fs::read_to_string(&attempts)
            .unwrap()
            .lines()
            .collect::<Vec<_>>(),
        ["primary-unavailable"],
        "cached backup results belong to the successful backup"
    );

    for (provider, backups, status, expected) in [
        (
            Some("primary-rejected"),
            vec!["backup-ready"],
            "failed",
            vec!["primary-rejected"],
        ),
        (
            Some("primary-unavailable"),
            vec!["backup-unavailable"],
            "failed",
            vec!["primary-unavailable", "backup-unavailable"],
        ),
        (None, vec![], "unavailable", vec![]),
    ] {
        std::fs::write(&attempts, "").unwrap();
        assert!(set(provider, &backups).starts_with("HTTP/1.1 204"));
        let job = start(fallback_address, "risk");
        assert_eq!(wait_for(fallback_address, &job, done)["status"], status);
        assert_eq!(
            std::fs::read_to_string(&attempts)
                .unwrap()
                .lines()
                .collect::<Vec<_>>(),
            expected
        );
    }
}

#[test]
fn analysis_settings_distinguish_unconfigured_hosts_from_missing_providers_and_registry_errors() {
    let fixture = tempfile::tempdir().unwrap();
    let route = "/api/v1/settings/analysis";
    let missing_registry = fixture.path().join("missing-registry");
    for (environment, expected) in [
        (vec![], Some("unconfigured")),
        (
            vec![("GLASSBOX_AI_PROVIDER", OsStr::new("missing"))],
            Some("not_found"),
        ),
        (
            vec![(
                "GLASSBOX_AI_PROVIDER_DIRECTORY",
                missing_registry.as_os_str(),
            )],
            None,
        ),
    ] {
        let (_host, address) =
            RunningServer::start_in_environment(None, &[], Some(fixture.path()), &environment);
        let response = get(address, route);
        if let Some(expected) = expected {
            assert!(response.starts_with("HTTP/1.1 200"));
            let body: serde_json::Value =
                serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap();
            assert_eq!(body["provider_setup"], expected);
            assert_eq!(body["providers"], serde_json::json!([]));
            assert!(body["preferences"]["provider"].is_null());
        } else {
            assert!(response.starts_with("HTTP/1.1 500"));
            assert!(response.contains("Could not read the provider registry"));
        }
    }
}

/// Compile the structured tool fixture to `path`.
fn compile_tool_fixture(path: &Path) {
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../glassbox-ai/tests/fixtures/structured_tool.rs");
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    let output = Command::new(compiler)
        .arg("--edition=2024")
        .arg(source)
        .arg("-o")
        .arg(path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[test]
fn gb2_nh3mxh_installed_tools_are_listed_and_defaulted_without_launch_configuration() {
    use serde_json::{Value, json};

    let fixture = tempfile::tempdir().unwrap();
    let root = fixture.path();
    let installed = root.join("bin");
    std::fs::create_dir(&installed).unwrap();
    let program = installed.join(format!("fixture-tool{}", std::env::consts::EXE_SUFFIX));
    compile_tool_fixture(&program);
    let tools = root.join("tools");
    std::fs::create_dir_all(tools.join("fixture")).unwrap();
    std::fs::write(
        tools.join("fixture/manifest.toml"),
        r#"
id = "fixture"
display_name = "Fixture Tool"
[detection]
binaries = ["fixture-tool"]
[drive]
program = "fixture-tool"
transport = "claude-channel"
structured_call_args = ["{prompt}", "{schema}", "{system_prompt}"]
models = [{ id = "fixture-default" }]
"#,
    )
    .unwrap();
    let route = "/api/v1/settings/analysis";
    let view = |address| -> Value {
        let response = get(address, route);
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap()
    };
    let ids = |view: &Value| -> Vec<String> {
        view["providers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["id"].as_str().unwrap().to_owned())
            .collect()
    };
    let detected = [
        ("GLASSBOX_AI_TOOL_PATH", installed.as_os_str()),
        ("GLASSBOX_AI_HOTSHEET_PLUGIN_DIRECTORY", tools.as_os_str()),
    ];

    // A detected tool is listed and becomes the default with no approval variable.
    let first = root.join("first-settings");
    let (_host, address) = RunningServer::start_in_environment(None, &[], Some(&first), &detected);
    let shown = view(address);
    assert_eq!(shown["provider_setup"], "available");
    assert_eq!(ids(&shown), ["hotsheet-fixture"]);
    assert_eq!(shown["preferences"]["provider"], "hotsheet-fixture");
    // Unsaved preferences select every Code Guidance topic (GB2-4Y32Y4).
    assert_eq!(
        shown["preferences"]["guidance_topics"],
        json!([
            "architecture",
            "dependencies",
            "error_handling",
            "performance",
            "testing"
        ])
    );

    // Installed Claude Code is preferred over other detected tools.
    std::fs::copy(
        &program,
        installed.join(format!("claude{}", std::env::consts::EXE_SUFFIX)),
    )
    .unwrap();
    let shown = view(address);
    assert_eq!(ids(&shown), ["hotsheet-claude", "hotsheet-fixture"]);
    assert_eq!(shown["preferences"]["provider"], "hotsheet-claude");

    // A saved Disabled stays disabled while the tools remain selectable.
    let disabled = json!({"provider":null,"model":null,"guidance_topics":[]}).to_string();
    let saved = exchange(
        address,
        "PUT",
        route,
        &address.to_string(),
        "Content-Type: application/json\r\n",
        &disabled,
    );
    assert!(saved.starts_with("HTTP/1.1 204"), "{saved}");
    let shown = view(address);
    assert!(shown["preferences"]["provider"].is_null());
    // A saved empty topic list stays empty rather than reverting to all topics.
    assert_eq!(shown["preferences"]["guidance_topics"], json!([]));
    assert_eq!(ids(&shown), ["hotsheet-claude", "hotsheet-fixture"]);

    // A launch provider still wins over detection when nothing is saved.
    let launched = root.join("launched-settings");
    let mut environment = detected.to_vec();
    environment.push(("GLASSBOX_AI_PROVIDER", OsStr::new("hotsheet-fixture")));
    let (_launched_host, launched_address) =
        RunningServer::start_in_environment(None, &[], Some(&launched), &environment);
    assert_eq!(
        view(launched_address)["preferences"]["provider"],
        "hotsheet-fixture"
    );
    // A launch provider that is not installed falls back to the detected tool.
    let fallback = root.join("fallback-settings");
    let mut environment = detected.to_vec();
    environment.push(("GLASSBOX_AI_PROVIDER", OsStr::new("not-installed")));
    let (_fallback_host, fallback_address) =
        RunningServer::start_in_environment(None, &[], Some(&fallback), &environment);
    let shown = view(fallback_address);
    assert_eq!(shown["provider_setup"], "available");
    assert_eq!(shown["preferences"]["provider"], "hotsheet-claude");
}

#[cfg(unix)]
#[test]
fn gb2_nh3mxh_a_minimal_desktop_path_still_finds_claude_code_in_the_home_directory() {
    let fixture = tempfile::tempdir().unwrap();
    let home = fixture.path().join("home");
    let local = home.join(".local/bin");
    std::fs::create_dir_all(&local).unwrap();
    compile_tool_fixture(&local.join("claude"));
    let settings = fixture.path().join("settings");
    // The PATH an app opened from Finder or the Dock inherits.
    let environment = [
        ("PATH", OsStr::new("/usr/bin:/bin:/usr/sbin:/sbin")),
        ("HOME", home.as_os_str()),
    ];
    let (_host, address) = RunningServer::start_without(
        None,
        &[],
        Some(&settings),
        &environment,
        &["GLASSBOX_AI_TOOL_PATH"],
    );
    let response = get(address, "/api/v1/settings/analysis");
    assert!(response.starts_with("HTTP/1.1 200"), "{response}");
    let body: serde_json::Value =
        serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap();
    let claude = body["providers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["id"] == "hotsheet-claude")
        .expect("Claude Code in ~/.local/bin is detected");
    assert_eq!(
        Path::new(claude["executable"].as_str().unwrap()),
        local.join("claude").canonicalize().unwrap()
    );
    assert_eq!(body["preferences"]["provider"], "hotsheet-claude");
}

#[test]
fn hotsheet_tool_provider_uses_the_approved_model_for_an_explicit_review_request() {
    use serde_json::{Value, json};

    let fixture = tempfile::tempdir().unwrap();
    let root = fixture.path();
    let binary = root.join(format!("fixture-tool{}", std::env::consts::EXE_SUFFIX));
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../glassbox-ai/tests/fixtures/structured_tool.rs");
    let compiler = std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into());
    assert!(
        Command::new(compiler)
            .arg("--edition=2024")
            .arg(source)
            .arg("-o")
            .arg(binary)
            .status()
            .unwrap()
            .success()
    );
    // Only the fixture directory, so a developer's real Claude Code is never detected.
    let search_path = root.as_os_str().to_owned();
    let tools = root.join("tools");
    let manifest = r#"
id = "fixture"
display_name = "Fixture Tool"
[detection]
binaries = ["fixture-tool"]
[drive]
program = "fixture-tool"
transport = "claude-channel"
structured_call_args = ["{prompt}", "{schema}", "{system_prompt}"]
models = [{ id = "fixture-default" }, { id = "fixture-chosen", effort_levels = ["low", "high"] }, { id = "fixture-rate-limited" }, { id = "fixture-authentication-required" }]
default_model = "fixture-default"
effort_args = ["--effort", "{effort}"]
"#;
    for (directory, manifest) in [
        ("fixture", manifest.to_owned()),
        (
            "backup",
            manifest
                .replace("id = \"fixture\"", "id = \"backup\"")
                .replace(
                    "default_model = \"fixture-default\"",
                    "default_model = \"fixture-chosen\"",
                ),
        ),
        (
            "not-installed",
            manifest
                .replace("id = \"fixture\"", "id = \"not-installed\"")
                .replace("fixture-tool", "not-installed-tool"),
        ),
    ] {
        let directory = tools.join(directory);
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join("manifest.toml"), manifest).unwrap();
    }
    let before = root.join("before");
    let after = root.join("after");
    std::fs::create_dir(&before).unwrap();
    std::fs::create_dir(&after).unwrap();
    std::fs::write(before.join("review.txt"), "fixture original\n").unwrap();
    std::fs::write(after.join("review.txt"), "fixture replacement\n").unwrap();
    let marker = root.join("invocations");
    let cache = root.join("analysis-cache");
    let environment = [
        ("GLASSBOX_AI_TOOL_PATH", search_path.as_os_str()),
        ("GLASSBOX_AI_HOTSHEET_PLUGIN_DIRECTORY", tools.as_os_str()),
        ("GLASSBOX_TOOL_FIXTURE_INVOCATIONS", marker.as_os_str()),
        ("GLASSBOX_ANALYSIS_CACHE_DIRECTORY", cache.as_os_str()),
    ];
    let (_host, address) = RunningServer::start_in_environment(None, &[], Some(root), &environment);
    let settings = "/api/v1/settings/analysis";
    let models = "/api/v1/settings/analysis/models";
    let call = |method, path, input: Value| {
        exchange(
            address,
            method,
            path,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &input.to_string(),
        )
    };
    let body = |response: String| {
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        serde_json::from_str::<Value>(response.split_once("\r\n\r\n").unwrap().1).unwrap()
    };
    let view = body(get(address, settings));
    let ids: Vec<_> = view["providers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["hotsheet-backup", "hotsheet-fixture"]);
    assert!(
        call("POST", models, json!({"provider":"hotsheet-not-installed"}))
            .starts_with("HTTP/1.1 400")
    );
    assert_eq!(
        body(call("POST", models, json!({"provider":"hotsheet-fixture"}))),
        json!([
            "fixture-default",
            "fixture-chosen",
            "fixture-rate-limited",
            "fixture-authentication-required"
        ])
    );
    assert!(
        call(
            "PUT",
            settings,
            json!({"provider":"hotsheet-fixture","model":"fixture-chosen"})
        )
        .starts_with("HTTP/1.1 204")
    );
    assert!(!marker.exists());

    let analyze = || {
        let result = body(call(
            "POST",
            "/api/v1/review/analysis",
            json!({
                "mode":"risk", "source":{"kind":"paths","before":before,"after":after},
            }),
        ));
        assert_eq!(result["status"], "running");
        let endpoint = format!("/api/v1/review/analysis/{}", result["id"]);
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            let status = body(get(address, &endpoint));
            if status["status"] != "running" {
                break status;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "analysis did not finish"
            );
            std::thread::yield_now();
        }
    };
    let result = analyze();
    assert_eq!(result["status"], "complete", "{result}");
    assert_eq!(
        result["result"]["files"][0]["analysis"]["rationale"],
        "Reviewed the synthetic change."
    );
    assert_eq!(
        std::fs::read_to_string(&marker).unwrap(),
        "fixture-chosen\n"
    );

    for (model, status, expected) in [
        (
            "fixture-rate-limited",
            "complete",
            "fixture-rate-limited\nfixture-chosen\n",
        ),
        (
            "fixture-authentication-required",
            "failed",
            "fixture-authentication-required\n",
        ),
    ] {
        std::fs::write(&marker, "").unwrap();
        assert!(
            call(
                "PUT",
                settings,
                json!({"provider":"hotsheet-fixture","model":model,"backup_providers":["hotsheet-backup"]})
            )
            .starts_with("HTTP/1.1 204")
        );
        assert_eq!(std::fs::read_to_string(&marker).unwrap(), "");
        let result = analyze();
        assert_eq!(result["status"], status, "{result}");
        assert_eq!(std::fs::read_to_string(&marker).unwrap(), expected);
    }

    // GB2-PRF4V6: a backup runs with its own saved model, not its first one (`fixture-chosen`, which would pass), and
    // each provider keeps its model across a reread.
    std::fs::write(&marker, "").unwrap();
    let per_provider = json!({
        "provider":"hotsheet-fixture",
        "provider_defaults":{
            "hotsheet-fixture":{"model":"fixture-rate-limited"},
            "hotsheet-backup":{"model":"fixture-authentication-required"}
        },
        "backup_providers":["hotsheet-backup"],
        "guidance_topics":["testing"]
    });
    assert!(call("PUT", settings, per_provider.clone()).starts_with("HTTP/1.1 204"));
    assert_eq!(body(get(address, settings))["preferences"], per_provider);
    let result = analyze();
    assert_eq!(result["status"], "failed", "{result}");
    assert_eq!(
        std::fs::read_to_string(&marker).unwrap(),
        "fixture-rate-limited\nfixture-authentication-required\n"
    );
    for invalid in [
        json!({"provider":"hotsheet-fixture","provider_defaults":{"hotsheet-backup":{"model":" "}}}),
        json!({"provider":"hotsheet-fixture","provider_defaults":{"":{"model":"fixture-default"}}}),
    ] {
        assert!(call("PUT", settings, invalid).starts_with("HTTP/1.1 400"));
    }

    // GB2-04KFSP: the view lists each model's declared effort levels, and a saved level reaches the tool
    // only when its model declares it.
    let view = body(get(address, settings));
    let fixture = view["providers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["id"] == "hotsheet-fixture")
        .unwrap();
    assert_eq!(
        fixture["model_efforts"],
        json!({"fixture-chosen":["low","high"]})
    );
    for (level, expected) in [
        ("high", "fixture-chosen high\n"),
        // An undeclared level is left out, so the analysis cached earlier without one is reused.
        ("max", ""),
    ] {
        std::fs::write(&marker, "").unwrap();
        let effort = json!({
            "provider":"hotsheet-fixture",
            "provider_defaults":{"hotsheet-fixture":{"model":"fixture-chosen","effort":level}}
        });
        assert!(call("PUT", settings, effort.clone()).starts_with("HTTP/1.1 204"));
        assert_eq!(
            body(get(address, settings))["preferences"]["provider_defaults"],
            effort["provider_defaults"]
        );
        let result = analyze();
        assert_eq!(result["status"], "complete", "{result}");
        assert_eq!(std::fs::read_to_string(&marker).unwrap(), expected);
    }
    assert!(
        call(
            "PUT",
            settings,
            json!({"provider":"hotsheet-fixture","provider_defaults":{"hotsheet-fixture":{"effort":"\u{0007}"}}})
        )
        .starts_with("HTTP/1.1 400")
    );
}

#[test]
fn definition_lookup_preserves_git_sides_and_rejects_ambiguous_or_stale_results() {
    use serde_json::{Value, json};

    let fixture = tempfile::tempdir().unwrap();
    let root = fixture.path();
    let git = |args: &[&str]| {
        let output = Command::new("git")
            .current_dir(root)
            .args(["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    let write = |path, text| std::fs::write(root.join(path), text).unwrap();
    git(&["init", "-q", "--initial-branch=review"]);
    write("current.rs", "fn local() {}\nfn caller() { local(); }\n");
    write("changed.rs", "fn elsewhere() {}\n");
    write(
        "unchanged support.rs",
        "// tracked base\npub fn stable_fn() {}\n",
    );
    write("duplicate-a.rs", "fn duplicate() {}\n");
    write("duplicate-b.rs", "fn duplicate() {}\n");
    git(&["add", "."]);
    let commit = |message| {
        git(&[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "-qm",
            message,
        ])
    };
    commit("base");
    write(
        "current.rs",
        "// staged\n\nfn local() {}\nfn caller() { local(); }\n",
    );
    git(&["add", "current.rs"]);
    write(
        "current.rs",
        "// working copy\nfn local() {}\nfn caller() { local(); }\n",
    );
    write("changed.rs", "// different revision\nfn elsewhere() {}\n");

    let (_host, address) = RunningServer::start(None);
    let post = |route: &str, input: Value| {
        let response = exchange(
            address,
            "POST",
            route,
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &input.to_string(),
        );
        let (headers, body) = response.split_once("\r\n\r\n").unwrap();
        (headers[..12].to_string(), body.to_string())
    };
    let get_selection = |mode: Value| {
        let source = json!({"kind":"git","directory":root,"mode":mode});
        let (status, body) = post("/api/v1/review/files", source.clone());
        assert_eq!(status, "HTTP/1.1 200", "{body}");
        let files: Value = serde_json::from_str(&body).unwrap();
        let index = files["files"]
            .as_array()
            .unwrap()
            .iter()
            .position(|file| file["path"] == "current.rs")
            .unwrap();
        let selection = json!({"source":source,"path":"current.rs","index":index});
        let (status, body) = post("/api/v1/review/file", selection.clone());
        assert_eq!(status, "HTTP/1.1 200", "{body}");
        let diff: Value = serde_json::from_str(&body).unwrap();
        (selection, diff["revision"].clone())
    };
    let lookup = |(selection, revision): &(Value, Value), side, symbol| {
        let (status, result) = post(
            "/api/v1/review/definition",
            json!({"selection":selection,"revision":revision,"side":side,"symbol":symbol}),
        );
        assert_eq!(status, "HTTP/1.1 200", "{result}");
        serde_json::from_str::<Value>(&result).unwrap()
    };
    let working = get_selection(json!({"kind":"working_tree"}));
    let staged = get_selection(json!({"kind":"staged"}));
    assert_eq!(
        lookup(&working, "before", "local")["destination"]["line"],
        1
    );
    assert_eq!(lookup(&working, "after", "local")["destination"]["line"], 2);
    assert_eq!(lookup(&staged, "after", "local")["destination"]["line"], 3);
    let changed = lookup(&working, "after", "elsewhere");
    assert_eq!(changed["destination"]["path"], "changed.rs");
    assert!(changed["destination"]["index"].is_number());
    assert_eq!(changed["destination"]["line"], 2);
    let stable = lookup(&staged, "before", "stable_fn");
    assert_eq!(stable["destination"]["path"], "unchanged support.rs");
    assert_eq!(stable["destination"]["line"], 2);
    assert_eq!(stable["destination"]["side"], "before");
    assert!(stable["destination"]["index"].is_null());
    assert!(
        stable["destination"]["text"]
            .as_str()
            .unwrap()
            .contains("// tracked base")
    );
    assert_eq!(
        lookup(&working, "after", "duplicate")["status"],
        "ambiguous"
    );
    assert_eq!(lookup(&working, "after", "missing")["status"], "not_found");
    assert_eq!(
        post(
            "/api/v1/review/definition",
            json!({
                "selection":working.0,"revision":"old","side":"after","symbol":"local"
            })
        )
        .0,
        "HTTP/1.1 409"
    );

    commit("staged definition");
    let committed = get_selection(json!({"kind":"commit","revision":"HEAD"}));
    let destination = lookup(&committed, "after", "local");
    assert_eq!(destination["destination"]["line"], 3);
    assert!(
        destination["destination"]["text"]
            .as_str()
            .unwrap()
            .starts_with("// staged")
    );
}

#[test]
fn feedback_retention_requires_confirmation_and_survives_a_host_restart() {
    use std::fs;
    use std::time::SystemTime;

    use glassbox_feedback::{BundleContext, BundleStore};
    use glassbox_model::feedback::ReviewFeedback;
    use serde_json::{Value, json};

    let root = tempfile::tempdir().unwrap();
    let store = BundleStore::in_directory(root.path().join("feedback"));
    let make = |days: u64| {
        let bundle = store
            .create(
                BundleContext {
                    project: None,
                    comparison: "Working tree".into(),
                    before: None,
                    after: None,
                },
                &ReviewFeedback::default(),
            )
            .unwrap();
        let path = bundle.path();
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(days * 86_400))
            .unwrap();
        path
    };
    let expired = make(5);
    let current = make(0);
    let (host, address) = RunningServer::start_configured(None, &[], Some(root.path()));
    let save = |policy, confirmed| {
        exchange(
            address,
            "PUT",
            "/api/v1/feedback/storage/retention",
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &json!({"policy":policy,"confirmed":confirmed}).to_string(),
        )
    };
    let parse = |response: &str| {
        serde_json::from_str::<Value>(response.split_once("\r\n\r\n").unwrap().1).unwrap()
    };
    assert_eq!(
        parse(&get(address, "/api/v1/feedback/storage"))["retention"],
        json!({"kind":"count","count":50})
    );
    assert!(save(json!({"kind":"days","days":0}), true).starts_with("HTTP/1.1 422"));
    let days = json!({"kind":"days","days":2});
    assert!(save(days.clone(), false).starts_with("HTTP/1.1 400"));
    assert!(expired.is_file());
    assert_eq!(parse(&save(days.clone(), true))["removed_bundles"], 1);
    assert!(!expired.exists());
    assert!(current.is_file());
    drop(host);

    let between_launches = make(7);
    let (_host, address) = RunningServer::start_configured(None, &[], Some(root.path()));
    let report = parse(&get(address, "/api/v1/feedback/storage"));
    assert_eq!(report["retention"], days);
    assert_eq!(report["bundles"], 1);
    assert!(!between_launches.exists());
    assert!(current.is_file());
}

#[test]
fn feedback_cleanup_requires_confirmation_and_protects_active_bundles() {
    use glassbox_feedback::{BundleContext, BundleStore};
    use glassbox_model::feedback::ReviewFeedback;
    use serde_json::{Value, json};

    let root = tempfile::tempdir().unwrap();
    let first = root.path().join("first");
    let second = root.path().join("second");
    std::fs::create_dir(&first).unwrap();
    std::fs::create_dir(&second).unwrap();
    let storage = BundleStore::in_directory(root.path().join("feedback"));
    let make = |project| {
        storage
            .create(
                BundleContext {
                    project: Some(project),
                    comparison: "Working tree".into(),
                    before: None,
                    after: None,
                },
                &ReviewFeedback::default(),
            )
            .unwrap()
    };
    let old = make(first.clone());
    let old_path = old.path();
    drop(old);
    let active = make(second);
    let (_host, address) = RunningServer::start_configured(None, &[], Some(root.path()));
    let parse = |response: &str| {
        serde_json::from_str::<Value>(response.split_once("\r\n\r\n").unwrap().1).unwrap()
    };
    let usage = || parse(&get(address, "/api/v1/feedback/storage"));
    let cleanup = |scope, confirmed| {
        exchange(
            address,
            "POST",
            "/api/v1/feedback/storage/cleanup",
            &address.to_string(),
            "Content-Type: application/json\r\n",
            &json!({"scope":scope,"confirmed":confirmed}).to_string(),
        )
    };
    assert_eq!(usage()["bundles"], 2);
    assert!(cleanup(json!({"kind":"all"}), false).starts_with("HTTP/1.1 400"));
    assert!(old_path.exists());
    let report = parse(&cleanup(json!({"kind":"project","project":first}), true));
    assert_eq!(report["removed_bundles"], 1);
    assert!(!old_path.exists());
    let report = parse(&cleanup(json!({"kind":"all"}), true));
    assert_eq!(report["active_bundles"], 1);
    assert!(active.path().exists());
    assert_eq!(usage()["bundles"], 1);
    drop(active);
    // Releasing the lease is not instant for another process: while parallel tests spawn child processes
    // (the host, git), a child created at that moment briefly holds a copy of the lease file, and cleanup
    // correctly skips a bundle whose lease is still held. Repeat the request until the host sees the lease
    // as free, instead of assuming it already is (HS2-THM6NH).
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    let mut attempts = 0;
    let report = loop {
        attempts += 1;
        let report = parse(&cleanup(json!({"kind":"all"}), true));
        if report["removed_bundles"] == 1 || std::time::Instant::now() >= deadline {
            break report;
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    assert_eq!(
        report["removed_bundles"], 1,
        "the released bundle was still reported active after {attempts} attempts"
    );
    assert_eq!(usage()["bundles"], 0);
}

#[test]
fn gb2_wj48jj_a_late_earlier_write_of_one_page_never_replaces_its_newer_settings() {
    let fixture = tempfile::tempdir().unwrap();
    let (_host, address) =
        RunningServer::start_in_environment(None, &[], Some(fixture.path()), &[]);
    let route = "/api/v1/settings/analysis";
    let put = |order: &str, topic: &str| {
        let header = if order.is_empty() {
            String::new()
        } else {
            format!("Glassbox-Write-Order: {order}\r\n")
        };
        let response = exchange(
            address,
            "PUT",
            route,
            &address.to_string(),
            &format!("Content-Type: application/json\r\n{header}"),
            &serde_json::json!({ "provider": null, "guidance_topics": [topic] }).to_string(),
        );
        assert!(response.starts_with("HTTP/1.1 204"), "{response}");
    };
    let saved = || {
        let response = get(address, route);
        let body: serde_json::Value =
            serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap();
        body["preferences"]["guidance_topics"][0]
            .as_str()
            .unwrap()
            .to_owned()
    };

    // The page's closing write (3) arrives before its earlier in-flight write (2), which is then ignored.
    put("page-a 3", "testing");
    put("page-a 2", "performance");
    assert_eq!(saved(), "testing");
    put("page-a 4", "architecture");
    assert_eq!(saved(), "architecture");
    // Another page keeps its own order, and a write without a valid order is saved as it arrives.
    put("page-b 1", "dependencies");
    assert_eq!(saved(), "dependencies");
    for header in ["", "page-c", "page-c x", "bad/writer 1"] {
        put(header, "error_handling");
        assert_eq!(saved(), "error_handling", "{header:?}");
        put("page-a 5", "testing");
    }
}
