use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{SettingsError, SettingsStore};

const REGISTRY: &str = "rendererRegistry";

/// A normalized exact extension (`.psd`) or media type (`image/vnd.adobe.photoshop`).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct RendererFileType(String);

impl RendererFileType {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl FromStr for RendererFileType {
    type Err = SettingsError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        let value = value.trim();
        let valid = if let Some(extension) = value.strip_prefix('.') {
            !extension.is_empty()
                && extension
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_+-".contains(&byte))
        } else {
            let token = |part: &str| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || b"!#$&-^_.+".contains(&byte))
            };
            value
                .split_once('/')
                .is_some_and(|(media_type, subtype)| token(media_type) && token(subtype))
        };
        if !valid {
            return Err(SettingsError::InvalidRendererPreference(
                "Enter an exact file extension or MIME type.",
            ));
        }
        Ok(Self(value.to_ascii_lowercase()))
    }
}

impl TryFrom<String> for RendererFileType {
    type Error = SettingsError;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        value.parse()
    }
}

impl From<RendererFileType> for String {
    fn from(value: RendererFileType) -> Self {
        value.0
    }
}

/// One explicitly registered renderer executable, identified by its registry key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RendererRegistration {
    pub name: String,
    pub executable: PathBuf,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct RendererRegistry {
    registrations: BTreeMap<String, RendererRegistration>,
    associations: BTreeMap<RendererFileType, String>,
}

impl RendererRegistry {
    pub fn registrations(&self) -> &BTreeMap<String, RendererRegistration> {
        &self.registrations
    }

    pub fn associations(&self) -> &BTreeMap<RendererFileType, String> {
        &self.associations
    }

    /// An explicit extension takes precedence over an explicit association for known media metadata.
    pub fn renderer_for(&self, path: &Path, mime: Option<&str>) -> Option<&RendererRegistration> {
        let extension = path
            .extension()
            .and_then(|extension| extension.to_str())
            .and_then(|extension| format!(".{extension}").parse().ok());
        let renderer = extension
            .as_ref()
            .and_then(|extension| self.associations.get(extension))
            .or_else(|| {
                let mime = mime?.trim();
                mime.split_once('/')?;
                let mime = mime.parse().ok()?;
                self.associations.get(&mime)
            })?;
        self.registrations
            .get(renderer)
            .filter(|registration| registration.executable.is_absolute())
    }
}

impl SettingsStore {
    pub fn load_renderer_registry(&self) -> Result<RendererRegistry, SettingsError> {
        decode(self.load_document()?.extra.remove(REGISTRY))
    }

    /// Register or replace an executable. Clearing it also clears every association that points to it.
    pub fn set_renderer_registration(
        &self,
        id: &str,
        registration: Option<RendererRegistration>,
    ) -> Result<(), SettingsError> {
        if id.is_empty()
            || !id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
        {
            return Err(SettingsError::InvalidRendererPreference(
                "The renderer ID must contain only ASCII letters, digits, hyphens or underscores.",
            ));
        }
        if let Some(registration) = &registration
            && (registration.name.trim().is_empty() || !registration.executable.is_absolute())
        {
            return Err(SettingsError::InvalidRendererPreference(
                "Enter a renderer name and an absolute executable path.",
            ));
        }
        self.update_renderer_registry(|registry| {
            if let Some(registration) = registration {
                registry.registrations.insert(id.into(), registration);
            } else {
                registry.registrations.remove(id);
                registry.associations.retain(|_, renderer| renderer != id);
            }
            Ok(())
        })
    }

    /// Replace the selected renderer for a file type, or clear the association with `None`.
    pub fn set_renderer_association(
        &self,
        file_type: RendererFileType,
        renderer: Option<&str>,
    ) -> Result<(), SettingsError> {
        self.update_renderer_registry(|registry| {
            if let Some(renderer) = renderer {
                if !registry.registrations.contains_key(renderer) {
                    return Err(SettingsError::InvalidRendererPreference(
                        "Choose a registered renderer.",
                    ));
                }
                registry.associations.insert(file_type, renderer.into());
            } else {
                registry.associations.remove(&file_type);
            }
            Ok(())
        })
    }

    fn update_renderer_registry(
        &self,
        change: impl FnOnce(&mut RendererRegistry) -> Result<(), SettingsError>,
    ) -> Result<(), SettingsError> {
        self.update(|document| {
            let mut registry = decode(document.extra.remove(REGISTRY))?;
            change(&mut registry)?;
            if !registry.registrations.is_empty() || !registry.associations.is_empty() {
                document
                    .extra
                    .insert(REGISTRY.into(), serde_json::to_value(registry)?);
            }
            Ok(())
        })
    }
}

fn decode(value: Option<Value>) -> Result<RendererRegistry, SettingsError> {
    value
        .map(serde_json::from_value)
        .transpose()
        .map(Option::unwrap_or_default)
        .map_err(Into::into)
}
