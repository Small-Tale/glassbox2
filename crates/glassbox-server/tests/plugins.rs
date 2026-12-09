//! GB2-HY9XHM: a host with a native file chooser saves the chosen plugin path; a host without one says so.

mod common;

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::{fs, io};

use glassbox_server::{FileChooser, LocalHost};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

async fn request(host: &LocalHost, method: &str, path: &str) -> (u16, Value) {
    let mut stream = tokio::net::TcpStream::connect(host.address())
        .await
        .unwrap();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        host.address()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    let (headers, body) = response.split_once("\r\n\r\n").unwrap();
    let status = headers.split(' ').nth(1).unwrap().parse().unwrap();
    (
        status,
        serde_json::from_str(body).unwrap_or_else(|_| Value::String(body.into())),
    )
}

fn saved_plugins() -> Value {
    let settings = common::isolated_home().join("glassbox_settings_directory/settings.json");
    fs::read_to_string(settings)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .map_or(Value::Null, |settings| settings["plugins"].clone())
}

#[tokio::test]
async fn gb2_hy9xhm_a_plain_host_has_no_file_chooser() -> io::Result<()> {
    common::isolated_home();
    let host = LocalHost::start(None).await?;
    let (status, report) = request(&host, "GET", "/api/v1/settings/renderers").await;
    assert_eq!(status, 200);
    assert_eq!(report["choose"], false);
    let (status, body) = request(&host, "POST", "/api/v1/settings/plugins/java/choose").await;
    assert_eq!(status, 404);
    assert_eq!(body, "Choosing a file needs the Glassbox desktop app.");
    host.stop().await
}

#[tokio::test]
async fn gb2_hy9xhm_the_chosen_path_is_saved_and_a_cancel_or_bad_choice_is_not() -> io::Result<()> {
    let home = common::isolated_home();
    let jar = home.join("tools").join("plantuml.jar");
    let answers = Arc::new(Mutex::new(vec![
        Some(PathBuf::from("relative.jar")),
        None,
        Some(jar.clone()),
    ]));
    let titles = Arc::new(Mutex::new(Vec::new()));
    let chooser: FileChooser = {
        let (answers, titles) = (answers.clone(), titles.clone());
        Arc::new(move |title: &str| {
            titles.lock().unwrap().push(title.to_owned());
            answers.lock().unwrap().pop().flatten()
        })
    };
    let host = LocalHost::start_with_chooser(None, None, Some(chooser)).await?;
    let (status, report) = request(&host, "GET", "/api/v1/settings/renderers").await;
    assert_eq!(status, 200);
    assert_eq!(report["choose"], true);

    let choose = "/api/v1/settings/plugins/plantuml_jar/choose";
    let (status, body) = request(&host, "POST", choose).await;
    assert_eq!(status, 200);
    assert_eq!(body["path"], jar.to_string_lossy().as_ref());
    assert_eq!(
        saved_plugins()["plantuml_jar"],
        jar.to_string_lossy().as_ref()
    );

    let (status, _) = request(&host, "POST", choose).await;
    assert_eq!(status, 204, "a cancelled dialog changes nothing");
    let (status, body) = request(&host, "POST", choose).await;
    assert_eq!(status, 400);
    assert_eq!(body, "Enter an absolute path.");
    assert_eq!(
        saved_plugins()["plantuml_jar"],
        jar.to_string_lossy().as_ref()
    );

    let (status, _) = request(&host, "POST", "/api/v1/settings/plugins/unknown/choose").await;
    assert_eq!(status, 400);
    assert_eq!(
        *titles.lock().unwrap(),
        ["Choose the PlantUML Jar"; 3],
        "an unknown path opens no dialog"
    );
    host.stop().await
}
