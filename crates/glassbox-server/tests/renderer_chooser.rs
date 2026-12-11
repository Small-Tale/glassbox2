use std::sync::Arc;

use glassbox_server::LocalHost;
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const REGISTRY: &str = "/api/v1/settings/renderer-registry";

async fn request(host: &LocalHost, method: &str, path: &str) -> Value {
    let address = host.address();
    let mut stream = TcpStream::connect(address).await.unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    assert!(response.starts_with("HTTP/1.1 200 OK"), "{response}");
    serde_json::from_str(response.split_once("\r\n\r\n").unwrap().1).unwrap()
}

#[tokio::test]
async fn desktop_host_chooses_a_draft_without_changing_the_renderer_registry() {
    let scratch = tempfile::tempdir().unwrap();
    let expected = scratch.path().join("synthetic-renderer");
    std::fs::write(&expected, b"synthetic chooser fixture").unwrap();
    let picked = expected.clone();
    let chooser = Arc::new(move |_: &str| Some(picked.clone()));
    let host = LocalHost::start_with_chooser(None, None, Some(chooser))
        .await
        .unwrap();
    let original = request(&host, "GET", REGISTRY).await;
    assert_eq!(original["choose"], true);
    let chosen = request(&host, "POST", "/api/v1/settings/renderer-registry/choose").await;
    assert_eq!(chosen["path"], expected.to_str().unwrap());
    assert_eq!(request(&host, "GET", REGISTRY).await, original);
    host.stop().await.unwrap();
}
