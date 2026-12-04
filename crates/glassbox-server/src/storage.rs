use std::io;
use std::path::PathBuf;

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use glassbox_feedback::{BundleStore, CleanupScope, RetentionPolicy, StorageUsage};
use serde::{Deserialize, Serialize};

pub(crate) fn feedback_store() -> io::Result<BundleStore> {
    match std::env::var_os("GLASSBOX_FEEDBACK_DIRECTORY") {
        Some(path) => Ok(BundleStore::in_directory(PathBuf::from(path))),
        None => BundleStore::for_current_user(),
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Scope {
    All,
    Project { project: PathBuf },
}

#[derive(Deserialize)]
pub(crate) struct Cleanup {
    scope: Scope,
    confirmed: bool,
}

#[derive(Serialize)]
struct View {
    #[serde(flatten)]
    usage: StorageUsage,
    retention: RetentionPolicy,
}

pub(crate) async fn usage() -> Response {
    operation(|| {
        let store = feedback_store()?;
        Ok(View {
            retention: store.retention_policy()?,
            usage: store.usage()?,
        })
    })
    .await
}

#[derive(Deserialize)]
pub(crate) struct Retention {
    policy: RetentionPolicy,
    confirmed: bool,
}

pub(crate) async fn retention(Json(input): Json<Retention>) -> Response {
    if input.policy != RetentionPolicy::UntilCleared && !input.confirmed {
        return (
            StatusCode::BAD_REQUEST,
            "Confirm automatic removal before applying this retention policy.",
        )
            .into_response();
    }
    operation(move || feedback_store()?.set_retention(input.policy)).await
}

pub(crate) async fn apply_retention() {
    let _ = tokio::task::spawn_blocking(|| {
        let _ = feedback_store().and_then(|store| store.apply_retention());
    })
    .await;
}

pub(crate) async fn cleanup(Json(input): Json<Cleanup>) -> Response {
    if !input.confirmed {
        return (
            StatusCode::BAD_REQUEST,
            "Confirm review cleanup before continuing.",
        )
            .into_response();
    }
    let scope = match input.scope {
        Scope::All => CleanupScope::All,
        Scope::Project { project } if project.is_absolute() => CleanupScope::Project(project),
        Scope::Project { .. } => {
            return (StatusCode::BAD_REQUEST, "Choose an absolute project path.").into_response();
        }
    };
    operation(move || feedback_store()?.cleanup(scope)).await
}

async fn operation<T: Serialize + Send + 'static>(
    run: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> Response {
    match tokio::task::spawn_blocking(run).await {
        Ok(Ok(value)) => Json(value).into_response(),
        Ok(Err(error)) => (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not manage review storage.",
        )
            .into_response(),
    }
}
