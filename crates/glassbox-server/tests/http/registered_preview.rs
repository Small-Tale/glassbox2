use super::{RunningServer, exchange};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{fs, net::SocketAddr, path::Path, process::Command};

const PREVIEW: &str = "/api/v1/review/renderer-preview";

fn call(address: SocketAddr, method: &str, endpoint: &str, input: Value) -> (u16, Value) {
    let response = exchange(
        address,
        method,
        endpoint,
        &address.to_string(),
        "Content-Type: application/json\r\n",
        &input.to_string(),
    );
    let (head, body) = response.split_once("\r\n\r\n").unwrap();
    let status = head.split_whitespace().nth(1).unwrap().parse().unwrap();
    (
        status,
        serde_json::from_str(body).unwrap_or_else(|_| json!(body)),
    )
}

fn backed_preview(address: SocketAddr, target: &Value) -> Value {
    let (status, info) = call(address, "POST", PREVIEW, json!({"target": target}));
    assert_eq!(status, 200, "{info}");
    assert_eq!(info["renderer"], "Synthetic Image Renderer");
    json!({"target": target, "revision": info["revision"]})
}

fn assert_static_document(address: SocketAddr, mut request: Value) {
    request["accept_html"] = json!(true);
    let (status, document) = call(address, "POST", PREVIEW, request);
    assert_eq!(status, 200, "{document}");
    assert_eq!(document["content_type"], "text/html");
    let html = STANDARD
        .decode(document["data_base64"].as_str().unwrap())
        .unwrap();
    let html = std::str::from_utf8(&html).unwrap();
    assert!(html.contains("<h1>Static report</h1>"));
    assert!(html.contains("Details"));
    assert!(html.contains("default-src 'none'; img-src data:"));
    assert!(!html.contains("active content"));
    assert!(!html.contains("example.invalid"));
}

#[test]
fn registered_image_preview_renders_binary_comparisons_and_text_attachments() {
    let scratch = tempfile::tempdir().unwrap();
    let root = scratch.path();
    let executable = root.join(format!("image-renderer{}", std::env::consts::EXE_SUFFIX));
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/image_renderer.rs");
    let output = Command::new(std::env::var_os("RUSTC").unwrap_or_else(|| "rustc".into()))
        .arg(fixture)
        .arg("-o")
        .arg(&executable)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let (_host, address) = RunningServer::start_configured(None, &[], Some(root));
    let put = |endpoint, input| call(address, "PUT", endpoint, input);
    let post = |endpoint, input| call(address, "POST", endpoint, input);
    let registration = "/api/v1/settings/renderer-registration/synthetic";
    let association = "/api/v1/settings/renderer-association";
    assert_eq!(
        post("/api/v1/settings/renderer-registry/choose", Value::Null).0,
        404
    );
    assert_eq!(
        put(
            registration,
            json!({"name":"Synthetic Image Renderer","executable":executable})
        )
        .0,
        204
    );
    assert_eq!(
        put(
            association,
            json!({"file_type":".PSD","renderer":"synthetic"})
        )
        .0,
        204
    );
    assert_eq!(
        put(
            association,
            json!({"file_type":"text/plain","renderer":"synthetic"})
        )
        .0,
        204
    );
    assert_eq!(
        put(
            association,
            json!({"file_type":".psd","renderer":"missing"})
        )
        .0,
        422
    );
    let registry = super::get(address, "/api/v1/settings/renderer-registry")
        .split_once("\r\n\r\n")
        .and_then(|(_, body)| serde_json::from_str::<Value>(body).ok())
        .unwrap();
    assert_eq!(registry["associations"][".psd"], "synthetic");
    assert_eq!(registry["choose"], false);

    let before = root.join("before.PSD");
    let after = root.join("render.PSD");
    fs::write(&before, [0, 1, 0]).unwrap();
    fs::write(&after, [0, 255, 16]).unwrap();
    let file = json!({"source":{"kind":"paths","before":before,"after":after},"index":0,"path":"render.PSD"});
    let target = json!({"kind":"comparison","file":file,"side":"after"});
    let request = backed_preview(address, &target);
    let (status, image) = post(PREVIEW, request.clone());
    assert_eq!(status, 200, "{image}");
    assert_eq!(image["content_type"], "image/svg+xml");
    assert_static_document(address, request.clone());
    let original = post("/api/v1/review/file", file.clone()).1;
    assert_eq!(original["kind"], "binary");
    assert_eq!(original["plugin_preview"], json!(["before", "after"]));
    assert_eq!(
        post(
            PREVIEW,
            json!({"target":{"kind":"comparison","file":file,"side":"before"}})
        )
        .0,
        200
    );
    assert_eq!(
        post(
            PREVIEW,
            backed_preview(
                address,
                &json!({"kind":"comparison","file":file,"side":"before"})
            )
        )
        .0,
        422
    );

    let replacement = root.join(format!("replacement{}", std::env::consts::EXE_SUFFIX));
    fs::copy(&executable, &replacement).unwrap();
    let second = "/api/v1/settings/renderer-registration/replacement";
    assert_eq!(
        put(
            second,
            json!({"name":"Synthetic Image Renderer","executable":replacement})
        )
        .0,
        204
    );
    assert_eq!(
        put(
            association,
            json!({"file_type":".psd","renderer":"replacement"})
        )
        .0,
        204
    );
    assert_eq!(post(PREVIEW, request.clone()).0, 409);
    assert_eq!(post(PREVIEW, backed_preview(address, &target)).0, 200);
    assert_eq!(
        put(
            association,
            json!({"file_type":".psd","renderer":"synthetic"})
        )
        .0,
        204
    );
    assert_eq!(put(second, Value::Null).0, 204);

    fs::write(&after, "static-report").unwrap();
    let document = backed_preview(address, &target);
    assert_eq!(post(PREVIEW, document.clone()).0, 422);
    assert_static_document(address, document);

    for contents in ["bad-preview", "oversized"] {
        fs::write(&after, contents).unwrap();
        assert_eq!(post(PREVIEW, request.clone()).0, 409);
        assert_eq!(post(PREVIEW, backed_preview(address, &target)).0, 422);
    }
    fs::OpenOptions::new()
        .write(true)
        .open(&after)
        .unwrap()
        .set_len(20 * 1024 * 1024 + 1)
        .unwrap();
    assert_eq!(post(PREVIEW, json!({"target":target})).0, 413);

    let after = root.join("note.txt");
    let before = root.join("old.txt");
    fs::write(&before, "before\n").unwrap();
    fs::write(&after, "after\n").unwrap();
    let selection = json!({"source":{"kind":"paths","before":before,"after":after},"index":0,"path":"note.txt"});
    let (_, source) = post("/api/v1/review/file", selection.clone());
    assert_eq!(source["plugin_preview"], json!(["before", "after"]));
    let (status, discussion) = post(
        "/api/v1/review/discussion",
        json!({"selection":selection,"operation":{
            "kind":"create","anchor":{"path":"note.txt","side":"after","revision":source["revision"],"target":{"kind":"line","start":1,"end":1}},
            "category":"note","author":"Fixture","markdown":"Synthetic test note"
        }}),
    );
    assert_eq!(status, 200, "{discussion}");
    let thread = &discussion["threads"][0];
    let (status, attached) = post(
        "/api/v1/review/discussion",
        json!({"selection":selection,"operation":{
            "kind":"attach","id":thread["id"],"revision":thread["revision"],"filename":"sample.txt","content":"YXR0YWNobWVudC1ub3Rl"
        }}),
    );
    assert_eq!(status, 200, "{attached}");
    let attachment = &attached["threads"][0]["opening"]["attachments"][0];
    assert_eq!(attachment["plugin_preview"], true);
    let attachment = &attachment["id"];
    let target = json!({"kind":"attachment","attachment":{"selection":selection,"thread":thread["id"],"attachment":attachment}});
    let reply = post(PREVIEW, backed_preview(address, &target));
    assert_eq!(reply.0, 200, "{}", reply.1);
    assert_static_document(address, backed_preview(address, &target));
    let mut wrong = target.clone();
    wrong["attachment"]["selection"]["path"] = json!("unrelated.txt");
    assert_eq!(post(PREVIEW, json!({"target":wrong})).0, 404);
    assert_eq!(put(registration, Value::Null).0, 204);
    assert_eq!(post(PREVIEW, json!({"target":target})).0, 404);
}
