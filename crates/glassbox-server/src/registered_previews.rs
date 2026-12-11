//! Registered renderers receive selected file bytes through a bounded stdin/stdout exchange.

use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::Json;
use axum::extract::Path as RoutePath;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use base64::{Engine, engine::general_purpose::STANDARD};
use glassbox_model::{DifftoolInput, feedback::AnchorSide};
use glassbox_settings::{
    RendererFileType, RendererRegistration, RendererRegistry, SettingsError, SettingsStore,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::process::Command;

use crate::attachments::{self, AttachmentInput, Kind};
use crate::discussion::{ApiError, Discussion};
use crate::review_files::{self, SelectedFile};

const VERSION: u32 = 2;
const MAX_INPUT: usize = 20 * 1024 * 1024;
const MAX_IMAGE: usize = 4 * 1024 * 1024;
const MAX_RESPONSE: usize = 6 * 1024 * 1024;
const TIME_LIMIT: Duration = Duration::from_secs(10);

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Target {
    Comparison {
        file: SelectedFile,
        side: AnchorSide,
    },
    Attachment {
        attachment: AttachmentInput,
    },
}

#[derive(Deserialize)]
pub(crate) struct PreviewInput {
    target: Target,
    revision: Option<String>,
    #[serde(default)]
    accept_html: bool,
}

#[derive(Serialize)]
struct Metadata {
    renderer: String,
    revision: String,
}

#[derive(Serialize)]
struct Request {
    version: u32,
    extension: Option<String>,
    content_type: Option<&'static str>,
    source_base64: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    accept_html: Option<bool>,
}

#[derive(Deserialize)]
struct Reply {
    version: u32,
    outcome: Outcome,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Outcome {
    Rendered { image: Image },
    RenderedHtml { document: HtmlDocument },
    Unavailable,
}

#[derive(Deserialize, Serialize)]
struct HtmlDocument {
    content_type: HtmlType,
    data_base64: String,
}

#[derive(Deserialize, Serialize)]
enum HtmlType {
    #[serde(rename = "text/html")]
    Html,
}

#[derive(Serialize)]
#[serde(untagged)]
enum PreviewResult {
    Image(Image),
    Document(HtmlDocument),
}

#[derive(Deserialize, Serialize)]
struct Image {
    content_type: ImageType,
    data_base64: String,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
enum ImageType {
    #[serde(rename = "image/svg+xml")]
    Svg,
    #[serde(rename = "image/png")]
    Png,
    #[serde(rename = "image/webp")]
    Webp,
}

impl Image {
    fn is_valid(&self) -> bool {
        let Ok(bytes) = STANDARD.decode(&self.data_base64) else {
            return false;
        };
        if bytes.is_empty() || bytes.len() > MAX_IMAGE {
            return false;
        }
        match self.content_type {
            ImageType::Png => attachments::sniff(&bytes) == Some(Kind::Png),
            ImageType::Webp => attachments::sniff(&bytes) == Some(Kind::Webp),
            ImageType::Svg => std::str::from_utf8(&bytes).is_ok_and(|text| {
                let text = text.trim_start_matches('\u{feff}').trim_start();
                let root = if text.starts_with("<?xml") {
                    text.split_once("?>")
                        .map_or("", |(_, body)| body.trim_start())
                } else {
                    text
                };
                root.strip_prefix("<svg")
                    .and_then(|rest| rest.as_bytes().first())
                    .is_some_and(|byte| byte.is_ascii_whitespace() || matches!(byte, b'>' | b'/'))
            }),
        }
    }
}

struct Prepared {
    registration: RendererRegistration,
    path: PathBuf,
    content_type: Option<&'static str>,
    bytes: Vec<u8>,
}

impl Prepared {
    fn revision(&self) -> String {
        let mut digest = Sha256::new();
        digest.update(Sha256::digest(self.path.as_os_str().as_encoded_bytes()));
        digest.update(Sha256::digest(
            self.registration.executable.as_os_str().as_encoded_bytes(),
        ));
        digest.update(&self.bytes);
        format!("{:x}", digest.finalize())
    }

    async fn render(self, accept_html: bool) -> Option<PreviewResult> {
        let request = serde_json::to_vec(&Request {
            version: VERSION,
            extension: self
                .path
                .extension()
                .and_then(|value| value.to_str())
                .map(str::to_ascii_lowercase),
            content_type: self.content_type,
            source_base64: STANDARD.encode(self.bytes),
            accept_html: accept_html.then_some(true),
        })
        .ok()?;
        let scratch = tempfile::tempdir().ok()?;
        let mut command = Command::new(&self.registration.executable);
        command.current_dir(scratch.path());
        let output = tokio::time::timeout(
            TIME_LIMIT,
            crate::renderer_process::exchange(command, &request, MAX_RESPONSE),
        )
        .await
        .ok()?
        .ok()?;
        let reply: Reply = serde_json::from_slice(&output).ok()?;
        match (reply.version, reply.outcome) {
            (VERSION, Outcome::Rendered { image }) if image.is_valid() => {
                Some(PreviewResult::Image(image))
            }
            (VERSION, Outcome::RenderedHtml { mut document }) if accept_html => {
                document.data_base64 = tokio::task::spawn_blocking(move || {
                    let bytes = STANDARD.decode(document.data_base64).ok()?;
                    crate::static_preview::sanitize(&bytes).map(|html| STANDARD.encode(html))
                })
                .await
                .ok()??;
                Some(PreviewResult::Document(document))
            }
            _ => None,
        }
    }
}

pub(crate) async fn preview(
    input: PreviewInput,
    difftool: Option<DifftoolInput>,
    discussion: Discussion,
) -> Response {
    let result =
        tokio::task::spawn_blocking(move || prepare(input.target, difftool, discussion)).await;
    let prepared = match result {
        Ok(Ok(prepared)) => prepared,
        Ok(Err(error)) => return error.into_response(),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    let revision = prepared.revision();
    match input.revision {
        None => Json(Metadata {
            renderer: prepared.registration.name,
            revision,
        })
        .into_response(),
        Some(expected) if expected == revision => match prepared.render(input.accept_html).await {
            Some(preview) => Json(preview).into_response(),
            None => (
                StatusCode::UNPROCESSABLE_ENTITY,
                "The renderer could not preview this file.",
            )
                .into_response(),
        },
        Some(_) => (
            StatusCode::CONFLICT,
            "The file or renderer association changed. Reopen the preview.",
        )
            .into_response(),
    }
}

fn prepare(
    target: Target,
    difftool: Option<DifftoolInput>,
    discussion: Discussion,
) -> Result<Prepared, ApiError> {
    let registry = SettingsStore::for_current_user()
        .and_then(|store| store.load_renderer_registry())
        .map_err(settings_error)?;
    if registry.associations().is_empty() {
        return Err(not_found());
    }
    let (path, bytes) = match target {
        Target::Comparison { file, side } => {
            let comparison = review_files::load(file.source, difftool).map_err(input_error)?;
            review_files::validate_selection(&comparison, file.index, &file.path)
                .map_err(input_error)?;
            let (path, bytes) = comparison
                .preview_side(file.index, side, MAX_INPUT)
                .map_err(input_error)?
                .ok_or_else(not_found)?;
            (path.to_owned(), bytes)
        }
        Target::Attachment { attachment } => {
            let (name, bytes) = discussion
                .attachment_with_limit(
                    &attachment.selection,
                    attachment.thread,
                    attachment.attachment,
                    MAX_INPUT,
                )?
                .ok_or_else(not_found)?;
            (PathBuf::from(name), bytes)
        }
    };
    let content_type = content_type(&path, &bytes);
    let registration = renderer(&registry, &path, content_type)
        .cloned()
        .ok_or_else(not_found)?;
    Ok(Prepared {
        registration,
        path,
        content_type,
        bytes,
    })
}

fn content_type(path: &Path, bytes: &[u8]) -> Option<&'static str> {
    glassbox_comparison::asset_type(path)
        .or_else(|| attachments::sniff(bytes).map(Kind::media_type))
        .or_else(|| {
            (!bytes.contains(&0) && std::str::from_utf8(bytes).is_ok()).then_some("text/plain")
        })
}

fn renderer<'a>(
    registry: &'a RendererRegistry,
    path: &Path,
    content_type: Option<&str>,
) -> Option<&'a RendererRegistration> {
    registry
        .renderer_for(path, content_type)
        .filter(|registration| registration.executable.is_file())
}

pub(crate) fn active_registry() -> Option<RendererRegistry> {
    SettingsStore::for_current_user()
        .and_then(|store| store.load_renderer_registry())
        .ok()
        .filter(|registry| !registry.associations().is_empty())
}

pub(crate) fn preview_available(
    registry: Option<&RendererRegistry>,
    path: &Path,
    bytes: &[u8],
) -> bool {
    bytes.len() <= MAX_INPUT
        && registry
            .is_some_and(|registry| renderer(registry, path, content_type(path, bytes)).is_some())
}

fn not_found() -> ApiError {
    (
        StatusCode::NOT_FOUND,
        "No registered renderer preview is available.".into(),
    )
}

fn input_error(error: io::Error) -> ApiError {
    match error.kind() {
        io::ErrorKind::FileTooLarge => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "The file exceeds the preview limit.".into(),
        ),
        io::ErrorKind::NotFound => not_found(),
        _ => (
            StatusCode::BAD_REQUEST,
            "Could not read the selected preview source.".into(),
        ),
    }
}

fn settings_error(error: SettingsError) -> ApiError {
    match error {
        SettingsError::InvalidRendererPreference(message) => {
            (StatusCode::UNPROCESSABLE_ENTITY, message.into())
        }
        _ => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not access renderer settings.".into(),
        ),
    }
}

#[derive(Serialize)]
struct RegistryReport {
    #[serde(flatten)]
    registry: RendererRegistry,
    choose: bool,
}

pub(crate) async fn registry(choose: bool) -> Response {
    settings(move |store| {
        Ok(Json(RegistryReport {
            registry: store.load_renderer_registry()?,
            choose,
        })
        .into_response())
    })
    .await
}

pub(crate) async fn set_registration(
    RoutePath(id): RoutePath<String>,
    Json(registration): Json<Option<RendererRegistration>>,
) -> Response {
    settings(move |store| {
        store.set_renderer_registration(&id, registration)?;
        Ok(StatusCode::NO_CONTENT.into_response())
    })
    .await
}

#[derive(Deserialize)]
pub(crate) struct AssociationInput {
    file_type: RendererFileType,
    renderer: Option<String>,
}

pub(crate) async fn set_association(Json(input): Json<AssociationInput>) -> Response {
    settings(move |store| {
        store.set_renderer_association(input.file_type, input.renderer.as_deref())?;
        Ok(StatusCode::NO_CONTENT.into_response())
    })
    .await
}

async fn settings(
    work: impl FnOnce(SettingsStore) -> Result<Response, SettingsError> + Send + 'static,
) -> Response {
    match tokio::task::spawn_blocking(move || SettingsStore::for_current_user().and_then(work))
        .await
    {
        Ok(Ok(response)) => response,
        Ok(Err(error)) => settings_error(error).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::{Image, ImageType, MAX_IMAGE, STANDARD};
    use base64::Engine;

    #[test]
    fn registered_images_require_the_declared_type_and_obey_the_decoded_limit() {
        for (kind, signature) in [
            (ImageType::Svg, &b"<?xml version=\"1.0\"?><svg/>"[..]),
            (ImageType::Png, &b"\x89PNG\r\n\x1a\n"[..]),
            (ImageType::Webp, &b"RIFF\x04\x00\x00\x00WEBP"[..]),
        ] {
            assert!(
                Image {
                    content_type: kind,
                    data_base64: STANDARD.encode(signature)
                }
                .is_valid()
            );
            assert!(
                !Image {
                    content_type: kind,
                    data_base64: STANDARD.encode(b"<html><svg/></html>")
                }
                .is_valid()
            );
            let mut oversized = signature.to_vec();
            oversized.resize(MAX_IMAGE + 1, b' ');
            assert!(
                !Image {
                    content_type: kind,
                    data_base64: STANDARD.encode(oversized)
                }
                .is_valid()
            );
        }
        assert!(
            !Image {
                content_type: ImageType::Png,
                data_base64: "%".into()
            }
            .is_valid()
        );
    }
}
