use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use axum::{
    Json,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use glassbox_ai::{Outcome, Provider, Request, discover_providers};
use glassbox_settings::{AnalysisPreferences, GuidanceTopic, SettingsStore};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub(super) const PROVIDER_TIMEOUT: Duration = Duration::from_secs(90);

/// The bundled Claude Code profile, preferred when nothing is saved (GB2-NH3MXH).
const PREFERRED_PROVIDER: &str = "hotsheet-claude";

#[derive(Serialize)]
struct PreferencesView {
    preferences: AnalysisPreferences,
    provider_setup: ProviderSetup,
    providers: Vec<Choice>,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum ProviderSetup {
    Unconfigured,
    NotFound,
    Available,
}

#[derive(Serialize)]
struct Choice {
    id: String,
    name: String,
    executable: PathBuf,
    /// Each model's declared effort levels; absent when the provider declares none (GB2-04KFSP).
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    model_efforts: BTreeMap<String, Vec<String>>,
}

#[derive(Deserialize)]
pub(crate) struct ModelRequest {
    provider: String,
}

pub(crate) async fn get() -> Response {
    match tokio::task::spawn_blocking(view).await {
        Ok(Ok(view)) => Json(view).into_response(),
        Ok(Err(error)) => storage_error(error),
        Err(_) => storage_error("Could not read analysis preferences"),
    }
}

/// GB2-WJ48JJ: `Glassbox-Write-Order: <writer> <order>` names the page that wrote and its write's place. A page
/// that is closing sends its newest change at once, so an earlier write of that page can arrive after it.
const WRITE_ORDER: &str = "glassbox-write-order";
/// Writers remembered before the oldest memory is dropped; a page lives as long as the app is open.
const MAX_WRITERS: usize = 64;

/// The newest write order saved for each writer, in the order writers first appeared.
static WRITE_ORDERS: LazyLock<Mutex<Vec<(String, u64)>>> = LazyLock::new(|| Mutex::new(Vec::new()));

/// The writer and order a request names, when it names a valid one.
fn write_order(headers: &HeaderMap) -> Option<(String, u64)> {
    let value = headers.get(WRITE_ORDER)?.to_str().ok()?;
    let (writer, order) = value.split_once(' ')?;
    let valid = !writer.is_empty()
        && writer.len() <= 64
        && writer
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    valid.then_some(())?;
    Some((writer.to_owned(), order.parse().ok()?))
}

/// Saves `input` unless the same writer already saved a later write. Holding the lock across the save keeps
/// the check and the write together, so two writes of one page cannot pass each other.
fn save_in_order(
    input: AnalysisPreferences,
    order: Option<(String, u64)>,
) -> Result<(), (StatusCode, String)> {
    let mut orders = WRITE_ORDERS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let Some((writer, order)) = order else {
        return save_preferences(input);
    };
    if orders
        .iter()
        .any(|(seen, newest)| *seen == writer && *newest >= order)
    {
        // A newer write of this page is already saved; this one is stale.
        return Ok(());
    }
    save_preferences(input)?;
    orders.retain(|(seen, _)| *seen != writer);
    orders.push((writer, order));
    if orders.len() > MAX_WRITERS {
        orders.remove(0);
    }
    Ok(())
}

pub(crate) async fn save(headers: HeaderMap, Json(input): Json<AnalysisPreferences>) -> Response {
    let order = write_order(&headers);
    match tokio::task::spawn_blocking(move || save_in_order(input, order)).await {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        Ok(Err(error)) => error.into_response(),
        Err(_) => storage_error("Could not save analysis preferences"),
    }
}

pub(crate) async fn models(Json(input): Json<ModelRequest>) -> Response {
    let result = registry().and_then(|mut providers| {
        providers
            .remove(&input.provider)
            .ok_or_else(|| "The provider is not installed on this computer.".into())
    });
    let provider = match result {
        Ok(provider) => provider,
        Err(error) => return (StatusCode::BAD_REQUEST, error).into_response(),
    };
    match async {
        let settings = adapter_settings(&provider.id)?;
        list_models(&provider, settings).await
    }
    .await
    {
        Ok(models) => Json(models).into_response(),
        Err(error) => (StatusCode::BAD_GATEWAY, error).into_response(),
    }
}

fn storage_error(error: impl std::fmt::Display) -> Response {
    (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()).into_response()
}

fn view() -> Result<PreferencesView, String> {
    let registry = registry()?;
    let preferences = active_in(&registry)?;
    let provider_setup = if !registry.is_empty() {
        ProviderSetup::Available
    } else if launch_provider().is_some() {
        ProviderSetup::NotFound
    } else {
        ProviderSetup::Unconfigured
    };
    let providers = registry
        .into_values()
        .map(|provider| Choice {
            model_efforts: provider.effort_levels(),
            id: provider.id,
            name: provider.name,
            executable: provider.executable,
        })
        .collect();
    Ok(PreferencesView {
        preferences,
        provider_setup,
        providers,
    })
}

/// Most providers a request may keep a model for; far above any real installation.
const MAX_PROVIDER_DEFAULTS: usize = 64;

fn save_preferences(preferences: AnalysisPreferences) -> Result<(), (StatusCode, String)> {
    let invalid = |message: &str| (StatusCode::BAD_REQUEST, message.to_owned());
    // An older client still sends the default provider's model at the top level.
    let preferences = preferences.normalized();
    if let Some(id) = &preferences.provider {
        let registry = registry().map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error))?;
        if !registry.contains_key(id) {
            return Err(invalid("The provider is not installed on this computer."));
        }
        let mut seen = BTreeSet::from([id]);
        for backup in &preferences.backup_providers {
            if !registry.contains_key(backup) || !seen.insert(backup) {
                return Err(invalid(
                    "Choose distinct backup providers installed on this computer.",
                ));
            }
        }
    } else if !preferences.backup_providers.is_empty() {
        return Err(invalid(
            "Choose a default provider before selecting backups.",
        ));
    }
    // GB2-PRF4V6: every provider keeps its own model, including providers that are not installed right now.
    if preferences.provider_defaults.len() > MAX_PROVIDER_DEFAULTS
        || preferences.provider_defaults.iter().any(|(id, defaults)| {
            id.is_empty()
                || id.len() > 256
                || id.contains(char::is_control)
                || defaults.model.as_ref().is_some_and(|model| {
                    model.trim().is_empty() || model.len() > 256 || model.contains(char::is_control)
                })
                || defaults.effort.as_ref().is_some_and(|effort| {
                    effort.trim().is_empty()
                        || effort.len() > 64
                        || effort.contains(char::is_control)
                })
        })
    {
        return Err(invalid("Choose an available model for each provider."));
    }
    SettingsStore::for_current_user()
        .and_then(|store| store.save_analysis(preferences))
        .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))
}

pub(super) fn active() -> Result<AnalysisPreferences, String> {
    active_in(&registry()?)
}

/// Saved preferences win, including a saved Disabled. Otherwise a detected launch provider,
/// then an installed tool, is the default so analysis works without setup (GB2-NH3MXH).
/// A launch provider that was not found never becomes the default: it could not run.
/// Unsaved preferences select every Code Guidance topic (GB2-4Y32Y4).
fn active_in(registry: &BTreeMap<String, Provider>) -> Result<AnalysisPreferences, String> {
    let saved = SettingsStore::for_current_user()
        .and_then(|store| store.load_analysis())
        .map_err(|error| error.to_string())?;
    Ok(saved.unwrap_or_else(
        || match launch_provider().filter(|id| registry.contains_key(id)) {
            Some(provider) => AnalysisPreferences {
                provider: Some(provider),
                model: std::env::var("GLASSBOX_AI_MODEL").ok(),
                guidance_topics: GuidanceTopic::ALL.into(),
                ..AnalysisPreferences::default()
            }
            .normalized(),
            None => AnalysisPreferences {
                provider: detected_default(registry),
                guidance_topics: GuidanceTopic::ALL.into(),
                ..AnalysisPreferences::default()
            },
        },
    ))
}

fn detected_default<T>(registry: &BTreeMap<String, T>) -> Option<String> {
    if registry.contains_key(PREFERRED_PROVIDER) {
        return Some(PREFERRED_PROVIDER.to_owned());
    }
    registry.keys().next().cloned()
}

pub(super) fn model_revision(id: &str, model: Option<&str>) -> Option<String> {
    if launch_provider().as_deref() != Some(id)
        || std::env::var("GLASSBOX_AI_MODEL").ok().as_deref() != model
    {
        return None;
    }
    std::env::var("GLASSBOX_AI_MODEL_REVISION")
        .ok()
        .filter(|revision| !revision.trim().is_empty())
}

fn launch_provider() -> Option<String> {
    std::env::var("GLASSBOX_AI_PROVIDER")
        .ok()
        .filter(|id| !id.trim().is_empty())
}

/// Every provider Glassbox can find is selectable. Choosing one in AI Tools is the
/// user's approval; discovery never starts a process (GB2-NH3MXH).
pub(super) fn registry() -> Result<BTreeMap<String, Provider>, String> {
    let manifest_directory = std::env::var_os("GLASSBOX_AI_PROVIDER_DIRECTORY")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let tool_directory = std::env::var_os("GLASSBOX_AI_HOTSHEET_PLUGIN_DIRECTORY")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let search_path = std::env::var_os("GLASSBOX_AI_TOOL_PATH").unwrap_or_else(|| {
        tool_search_path(std::env::var_os("PATH"), std::env::home_dir().as_deref())
    });
    Ok(discover_providers(
        manifest_directory.as_deref(),
        tool_directory.as_deref(),
        Some(&search_path),
    )
    .map_err(|error| format!("Could not read the provider registry: {error:?}"))?
    .providers)
}

/// The inherited `PATH` plus common install directories. An app opened from Finder or
/// the Dock inherits a minimal `PATH` that omits where CLI tools usually live.
fn tool_search_path(path: Option<OsString>, home: Option<&Path>) -> OsString {
    let mut directories: Vec<PathBuf> = path
        .as_deref()
        .map(|path| std::env::split_paths(path).collect())
        .unwrap_or_default();
    if cfg!(unix) {
        let common = home
            .map(|home| home.join(".local/bin"))
            .into_iter()
            .chain(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
        for directory in common {
            if !directories.contains(&directory) {
                directories.push(directory);
            }
        }
    }
    std::env::join_paths(directories).unwrap_or_default()
}

pub(super) fn adapter_settings(id: &str) -> Result<BTreeMap<String, Value>, String> {
    if launch_provider().as_deref() != Some(id) {
        return Ok(BTreeMap::new());
    }
    std::env::var("GLASSBOX_AI_PROVIDER_SETTINGS")
        .ok()
        .map(|value| serde_json::from_str(&value))
        .transpose()
        .map(|value| value.unwrap_or_default())
        .map_err(|_| "The AI provider settings must be a JSON object.".into())
}

pub(super) async fn list_models(
    provider: &Provider,
    settings: BTreeMap<String, Value>,
) -> Result<Vec<String>, String> {
    let outcome = provider
        .invoke(Request::ListModels, settings, PROVIDER_TIMEOUT)
        .await
        .map_err(|error| format!("The AI provider could not list models: {error:?}"))?;
    match outcome {
        Outcome::Models { models } => Ok(models),
        _ => Err("The AI provider returned an unexpected reply.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn directories(path: &OsString) -> Vec<PathBuf> {
        std::env::split_paths(path).collect()
    }

    #[test]
    fn gb2_nh3mxh_tool_search_adds_common_install_directories_after_path() {
        let path = std::env::join_paths(["/custom/bin", "/usr/local/bin"]).unwrap();
        let found = directories(&tool_search_path(
            Some(path),
            Some(Path::new("/home/reviewer")),
        ));
        if cfg!(unix) {
            assert_eq!(
                found,
                [
                    "/custom/bin",
                    "/usr/local/bin",
                    "/home/reviewer/.local/bin",
                    "/opt/homebrew/bin",
                ]
                .map(PathBuf::from)
            );
        } else {
            assert_eq!(found, ["/custom/bin", "/usr/local/bin"].map(PathBuf::from));
        }
    }

    #[test]
    fn gb2_nh3mxh_tool_search_works_without_path_or_home() {
        let found = directories(&tool_search_path(None, None));
        if cfg!(unix) {
            assert_eq!(
                found,
                ["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from)
            );
        } else {
            assert!(
                found
                    .iter()
                    .all(|directory| directory.as_os_str().is_empty())
            );
        }
    }

    #[test]
    fn gb2_nh3mxh_default_prefers_claude_code_then_the_first_provider() {
        let mut registry = BTreeMap::new();
        assert_eq!(detected_default(&registry), None);
        registry.insert("alpha".to_owned(), ());
        registry.insert("zeta".to_owned(), ());
        assert_eq!(detected_default(&registry).as_deref(), Some("alpha"));
        registry.insert(PREFERRED_PROVIDER.to_owned(), ());
        assert_eq!(
            detected_default(&registry).as_deref(),
            Some(PREFERRED_PROVIDER)
        );
    }
}
