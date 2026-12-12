//! Shared loopback host for the web and desktop clients.

use std::io;
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};
use std::path::Path;

use axum::extract::{DefaultBodyLimit, Path as RoutePath, Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{Next, from_fn_with_state};
use axum::response::{IntoResponse, Response};
use axum::{
    Json, Router,
    routing::{get, post, put},
};
pub use glassbox_model::DifftoolInput;
use glassbox_model::{Appearance, ApplicationSettings, ServiceHealth};
use glassbox_settings::SettingsStore;
use serde::Deserialize;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tower_http::services::ServeDir;

mod analysis;
mod attachments;
pub mod browser;
mod diagrams;
mod discussion;
mod export;
mod progress;
mod registered_previews;
mod renderer_process;
mod renderers;
mod review_files;
mod static_preview;
mod storage;
mod symbols;

/// Opens a native file dialog with the given title and returns the chosen file, or `None` when the person
/// cancels (GB2-HY9XHM). Only an embedder with a window, such as the desktop shell, supplies one; it is called
/// on a blocking thread.
pub type FileChooser = std::sync::Arc<dyn Fn(&str) -> Option<std::path::PathBuf> + Send + Sync>;

pub struct LocalHost {
    address: SocketAddr,
    shutdown: Option<oneshot::Sender<()>>,
    task: tokio::task::JoinHandle<io::Result<()>>,
}

impl LocalHost {
    pub async fn start(assets: Option<&Path>) -> io::Result<Self> {
        Self::start_with_difftool(assets, None).await
    }

    pub async fn start_with_difftool(
        assets: Option<&Path>,
        difftool: Option<DifftoolInput>,
    ) -> io::Result<Self> {
        Self::start_with_chooser(assets, difftool, None).await
    }

    /// Starts the host with a native file chooser for Settings > Plugins paths (GB2-HY9XHM).
    pub async fn start_with_chooser(
        assets: Option<&Path>,
        difftool: Option<DifftoolInput>,
        chooser: Option<FileChooser>,
    ) -> io::Result<Self> {
        if let Some(path) = assets {
            verify_assets(path)?;
        }
        let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)).await?;
        let address = listener.local_addr()?;
        let (router, analysis) = router(address, assets, difftool, chooser);
        storage::apply_retention().await;
        let (shutdown, closing) = oneshot::channel();
        let task = tokio::spawn(async move {
            let result = axum::serve(listener, router)
                .with_graceful_shutdown(async move {
                    let _ = closing.await;
                    analysis.shutdown();
                })
                .await;
            storage::apply_retention().await;
            result
        });
        Ok(Self {
            address,
            shutdown: Some(shutdown),
            task,
        })
    }

    pub fn address(&self) -> SocketAddr {
        self.address
    }

    pub async fn wait(mut self) -> io::Result<()> {
        (&mut self.task).await.map_err(io::Error::other)?
    }

    pub async fn stop(mut self) -> io::Result<()> {
        self.shutdown.take();
        (&mut self.task).await.map_err(io::Error::other)?
    }
}

impl Drop for LocalHost {
    fn drop(&mut self) {
        self.shutdown.take();
    }
}

fn verify_assets(path: &Path) -> io::Result<()> {
    for page in ["index.html", "ux-demo/index.html"] {
        if !path.join(page).is_file() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!(
                    "Missing built frontend file: {}. Run npm run build.",
                    path.join(page).display()
                ),
            ));
        }
    }
    Ok(())
}

#[derive(Clone)]
struct LocalOrigin {
    host: String,
    origin: String,
}

fn router(
    address: SocketAddr,
    assets: Option<&Path>,
    difftool: Option<DifftoolInput>,
    chooser: Option<FileChooser>,
) -> (Router, analysis::Analysis) {
    let choosable = chooser.is_some();
    let registration_chooser = chooser.clone();
    let source_launch = difftool.clone();
    let selected_launch = difftool.clone();
    let media_launch = difftool.clone();
    let context_launch = difftool.clone();
    let progress_launch = difftool.clone();
    let mark_launch = difftool.clone();
    let batch_mark_launch = difftool.clone();
    let diagram_launch = difftool.clone();
    let registered_preview_launch = difftool.clone();
    let renderer = diagrams::Renderers::from_environment(assets.is_some());
    let report_renderer = renderer.clone();
    let selected_renderer = renderer.clone();
    let artifact_renderer = renderer.clone();
    let discussion_launch = difftool.clone();
    let handoff_launch = difftool.clone();
    let discussion = discussion::Discussion::default();
    let source_link_discussion = discussion.clone();
    let relocate_discussion = discussion.clone();
    let relocate_launch = difftool.clone();
    let artifact_discussion = discussion.clone();
    let registered_preview_discussion = discussion.clone();
    let attachment_preview_discussion = discussion.clone();
    let attachment_open_discussion = discussion.clone();
    let handoff = discussion.clone();
    let saved_discussion = discussion.clone();
    let saved_launch = difftool.clone();
    let delete_discussion = discussion.clone();
    let delete_launch = difftool.clone();
    let delivery = export::Delivery::new(discussion.clone(), difftool.clone());
    let preview_delivery = delivery.clone();
    let analysis = analysis::Analysis::new(discussion.clone(), difftool.clone());
    let analysis_start = analysis.clone();
    let analysis_status = analysis.clone();
    let analysis_cancel = analysis.clone();
    let mut router = Router::new()
        .route(
            "/api/v1/health",
            get(|| async { Json(ServiceHealth::ready()) }),
        )
        .route("/api/v1/settings", get(settings).put(save_appearance))
        .route(
            "/api/v1/settings/analysis",
            get(analysis::preferences::get).put(analysis::preferences::save),
        )
        .route(
            "/api/v1/settings/analysis/models",
            post(analysis::preferences::models),
        )
        .route(
            "/api/v1/settings/renderers",
            get(move || renderers::report(report_renderer, choosable)),
        )
        .route("/api/v1/settings/plugins/{key}", put(renderers::save_path))
        .route(
            "/api/v1/settings/renderer-registry",
            get(move || registered_previews::registry(choosable)),
        )
        .route(
            "/api/v1/settings/renderer-registry/choose",
            post(move || renderers::choose_registry_path(registration_chooser.clone())),
        )
        .route(
            "/api/v1/settings/renderer-registration/{id}",
            put(registered_previews::set_registration),
        )
        .route(
            "/api/v1/settings/renderer-association",
            put(registered_previews::set_association),
        )
        .route(
            "/api/v1/settings/plugins/{key}/choose",
            post(move |RoutePath(key): RoutePath<String>| {
                renderers::choose_path(key, chooser.clone())
            }),
        )
        .route("/api/v1/feedback/storage", get(storage::usage))
        .route("/api/v1/feedback/storage/cleanup", post(storage::cleanup))
        .route(
            "/api/v1/feedback/storage/retention",
            put(storage::retention),
        )
        .route(
            "/api/v1/review/definition",
            post(|Json(input)| symbols::lookup(input)),
        )
        .route(
            "/api/v1/review/outline",
            post(|Json(input)| symbols::outline(input)),
        )
        .route(
            "/api/v1/review/outline-batch",
            post(|Json(input)| symbols::outline_batch(input)),
        )
        .route(
            "/api/v1/review/discussion/source-link",
            post(move |Json(input)| discussion::follow_source_link(source_link_discussion, input)),
        )
        .route(
            "/api/v1/review/discussion/relocate",
            post(move |Json(input)| {
                discussion::relocate(relocate_discussion, input, relocate_launch)
            }),
        )
        .route(
            "/api/v1/review/files",
            post(move |Json(source)| review_files::list(source, source_launch)),
        )
        .route(
            "/api/v1/review/file",
            post(move |Json(file)| {
                review_files::selected(file, selected_launch, selected_renderer)
            }),
        )
        .route(
            "/api/v1/review/context",
            post(move |Json(input)| review_files::context(input, context_launch)),
        )
        .route(
            "/api/v1/review/progress",
            post(move |Json(input)| progress::list(input, progress_launch)),
        )
        .route(
            "/api/v1/review/progress/mark",
            post(move |Json(input)| progress::mark(input, mark_launch)),
        )
        .route(
            "/api/v1/review/progress/mark-batch",
            post(move |Json(input)| progress::mark_batch(input, batch_mark_launch)),
        )
        .route(
            "/api/v1/review/media",
            post(move |Json(media)| review_files::media(media, media_launch)),
        )
        .route(
            "/api/v1/review/diagram",
            post(move |Json(file)| diagrams::comparison(renderer, file, diagram_launch)),
        )
        .route(
            "/api/v1/review/renderer-preview",
            post(move |Json(input)| {
                registered_previews::preview(
                    input,
                    registered_preview_launch,
                    registered_preview_discussion,
                )
            }),
        )
        .route(
            "/api/v1/review/diagram/attachment",
            post(move |Json(input)| {
                diagrams::artifact(artifact_renderer, artifact_discussion, input)
            }),
        )
        .route(
            "/api/v1/review/commit-location",
            post(move |Json(input)| symbols::commit_location(input)),
        )
        .route(
            "/api/v1/review/discussion/attachment",
            post(move |Json(input)| attachments::preview(attachment_preview_discussion, input)),
        )
        .route(
            "/api/v1/review/discussion/attachment/open",
            post(move |Json(input)| attachments::open(attachment_open_discussion, input)),
        )
        .route(
            "/api/v1/review/saved",
            post(move |Json(input)| {
                discussion::saved_reviews(saved_discussion, input, saved_launch)
            }),
        )
        .route(
            "/api/v1/review/saved/delete",
            post(move |Json(input)| {
                discussion::delete_saved_review(delete_discussion, input, delete_launch)
            }),
        )
        .route(
            "/api/v1/review/discussion",
            post(move |Json(input)| discussion::handle(discussion, input, discussion_launch))
                .layer(DefaultBodyLimit::max(68_000_000)),
        )
        .route(
            "/api/v1/review/handoff",
            post(move |Json(source)| discussion::handoff(handoff, source, handoff_launch)),
        )
        .route(
            "/api/v1/review/export/preview",
            post(move |Json(input)| export::preview(preview_delivery, input)),
        )
        .route(
            "/api/v1/review/export/tickets",
            post(|Json(input)| export::search_tickets(input)),
        )
        .route(
            "/api/v1/review/export/send",
            post(move |Json(input)| export::send(delivery, input)),
        )
        .route(
            "/api/v1/review/analysis",
            post(move |Json(input)| async move { analysis_start.start(input) }),
        )
        .route(
            "/api/v1/review/analysis/{id}",
            get(move |RoutePath(id)| async move { analysis_status.status(id, false) })
                .delete(move |RoutePath(id)| async move { analysis_cancel.status(id, true) }),
        )
        .route(
            "/api/v1/review/file/action",
            post(move |Json(input)| review_files::file_action(input, None)),
        )
        .route(
            "/api/v1/review/file/paths",
            post(move |Json(input)| review_files::file_paths(input, None)),
        );
    if let Some(difftool) = difftool {
        router = router.route("/api/v1/difftool", get(move || async { Json(difftool) }));
    }
    if let Some(assets) = assets {
        router = router.fallback_service(ServeDir::new(assets));
    }
    let local = LocalOrigin {
        host: address.to_string(),
        origin: format!("http://{address}"),
    };
    (
        router.layer(from_fn_with_state(local, guard_local_origin)),
        analysis,
    )
}

async fn settings() -> Response {
    match tokio::task::spawn_blocking(|| SettingsStore::for_current_user()?.load()).await {
        Ok(Ok(settings)) => Json(settings).into_response(),
        _ => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not read Glassbox settings",
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
struct AppearanceUpdate {
    appearance: Appearance,
}

async fn save_appearance(Json(update): Json<AppearanceUpdate>) -> Response {
    let settings = ApplicationSettings {
        appearance: update.appearance,
    };
    match tokio::task::spawn_blocking(move || SettingsStore::for_current_user()?.save(settings))
        .await
    {
        Ok(Ok(())) => Json(settings).into_response(),
        _ => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not save Glassbox appearance",
        )
            .into_response(),
    }
}

async fn guard_local_origin(
    State(local): State<LocalOrigin>,
    request: Request,
    next: Next,
) -> Response {
    let headers = request.headers();
    let host = headers.get(header::HOST);
    let origin = headers.get(header::ORIGIN);
    let fetch_site = headers.get("sec-fetch-site");
    if host.is_none_or(|value| value.as_bytes() != local.host.as_bytes())
        || origin.is_some_and(|value| value.as_bytes() != local.origin.as_bytes())
        || (request.uri().path().starts_with("/api/")
            && fetch_site.is_some_and(|value| value.as_bytes() == b"cross-site"))
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let diagram_worker = request
        .uri()
        .path()
        .strip_prefix("/assets/diagram-worker-")
        .is_some_and(|asset| asset.ends_with(".js") && !asset.contains('/'));
    let mut response = next.run(request).await;
    if diagram_worker {
        let policy = format!(
            "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src {}/assets/",
            local.origin
        );
        response.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_str(&policy).expect("loopback origin is a valid header value"),
        );
    }
    response
}
