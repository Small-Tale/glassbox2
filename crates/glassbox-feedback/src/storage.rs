use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read};
use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use fs2::FileExt;
use serde::{Deserialize, Serialize};

use super::{
    BUNDLE_HEADER, BUNDLE_PREFIX, BundleContext, BundleStore, CONTEXT, HANDOFF, write_replace,
};

const LEASE: &str = ".active.lock";
const CLEANUP_LOCK: &str = ".cleanup.lock";
const RETENTION: &str = ".retention.json";
const RETIRING: &str = ".deleting-review.md";

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct StorageUsage {
    pub bytes: u64,
    pub bundles: usize,
    pub projects: Vec<ProjectStorage>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ProjectStorage {
    pub project: Option<PathBuf>,
    pub bytes: u64,
    pub bundles: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CleanupScope {
    All,
    Project(PathBuf),
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct CleanupReport {
    pub removed_bundles: usize,
    pub reclaimed_bytes: u64,
    pub active_bundles: usize,
    pub problems: Vec<CleanupProblem>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct CleanupProblem {
    pub bundle: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RetentionPolicy {
    UntilCleared,
    Days { days: NonZeroU32 },
    Count { count: NonZeroU32 },
}

const NEW_STORE_POLICY: RetentionPolicy = RetentionPolicy::Count {
    count: NonZeroU32::new(50).unwrap(),
};

struct BundleDirectory {
    path: PathBuf,
    project: Option<PathBuf>,
}

impl BundleStore {
    pub fn usage(&self) -> io::Result<StorageUsage> {
        let mut report = StorageUsage::default();
        let mut projects = BTreeMap::new();
        for bundle in bundle_directories(&self.root)? {
            let bytes = directory_size(&bundle.path)?;
            report.bytes = report.bytes.saturating_add(bytes);
            report.bundles += 1;
            let project = projects
                .entry(bundle.project.clone())
                .or_insert(ProjectStorage {
                    project: bundle.project,
                    bytes: 0,
                    bundles: 0,
                });
            project.bytes = project.bytes.saturating_add(bytes);
            project.bundles += 1;
        }
        report.projects = projects.into_values().collect();
        Ok(report)
    }

    pub fn cleanup(&self, scope: CleanupScope) -> io::Result<CleanupReport> {
        let project = match scope {
            CleanupScope::All => None,
            CleanupScope::Project(path) => Some(project_identity(&path)?),
        };
        let mut report = CleanupReport::default();
        let _cleanup_lock = match lock_cleanup(&self.root) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(report),
            Err(error) => return Err(error),
        };
        for bundle in bundle_directories(&self.root)? {
            if project.is_some() && project != bundle.project {
                continue;
            }
            report.remove(&bundle.path);
        }
        Ok(report)
    }

    pub fn retention_policy(&self) -> io::Result<RetentionPolicy> {
        let _lock = match lock_cleanup(&self.root) {
            Ok(lock) => lock,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(NEW_STORE_POLICY),
            Err(error) => return Err(error),
        };
        self.initialize_retention()
    }

    pub fn set_retention(&self, policy: RetentionPolicy) -> io::Result<CleanupReport> {
        let root = &self.root;
        fs::create_dir_all(root)?;
        let _lock = lock_cleanup(root)?;
        write_replace(root, RETENTION, &serde_json::to_vec(&policy)?)?;
        self.apply_policy(policy)
    }

    pub fn apply_retention(&self) -> io::Result<CleanupReport> {
        let _lock = match lock_cleanup(&self.root) {
            Ok(lock) => lock,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(CleanupReport::default());
            }
            Err(error) => return Err(error),
        };
        self.apply_policy(self.initialize_retention()?)
    }

    /// The caller holds the store lock. Record the migration before the first new review exists.
    pub(super) fn initialize_retention(&self) -> io::Result<RetentionPolicy> {
        let root = &self.root;
        match fs::read(root.join(RETENTION)) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                let policy = if bundle_directories(root)?.is_empty() {
                    NEW_STORE_POLICY
                } else {
                    RetentionPolicy::UntilCleared
                };
                write_replace(root, RETENTION, &serde_json::to_vec(&policy)?)?;
                Ok(policy)
            }
            Err(error) => Err(error),
        }
    }

    fn apply_policy(&self, policy: RetentionPolicy) -> io::Result<CleanupReport> {
        let mut report = CleanupReport::default();
        if policy == RetentionPolicy::UntilCleared {
            return Ok(report);
        }

        let mut published = Vec::new();
        for bundle in bundle_directories(&self.root)? {
            let path = bundle.path;
            if has_header(&path.join(RETIRING))? {
                report.remove(&path);
                continue;
            }
            match fs::metadata(path.join(HANDOFF)).and_then(|metadata| metadata.modified()) {
                Ok(modified) => published.push((modified, path)),
                Err(error) => report.problem(&path, error),
            }
        }
        let now = SystemTime::now();
        published.sort_unstable_by(|a, b| b.cmp(a));
        for (rank, (modified, path)) in published.into_iter().enumerate() {
            let expired = match policy {
                RetentionPolicy::UntilCleared => false,
                RetentionPolicy::Count { count } => rank >= count.get() as usize,
                RetentionPolicy::Days { days } => now
                    .duration_since(modified)
                    .is_ok_and(|age| age >= Duration::from_secs(u64::from(days.get()) * 86_400)),
            };
            if expired {
                report.remove(&path);
            }
        }
        Ok(report)
    }
}

impl CleanupReport {
    fn remove(&mut self, path: &Path) {
        match remove_idle_bundle(path) {
            Ok(Some(bytes)) => {
                self.removed_bundles += 1;
                self.reclaimed_bytes = self.reclaimed_bytes.saturating_add(bytes);
            }
            Ok(None) => self.active_bundles += 1,
            Err(error) => self.problem(path, error),
        }
    }

    fn problem(&mut self, path: &Path, error: io::Error) {
        self.problems.push(CleanupProblem {
            bundle: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            message: error.to_string(),
        });
    }
}

pub(super) fn open_bundle_lease(path: &Path) -> io::Result<File> {
    let file = lock_file(&path.join(LEASE))?;
    FileExt::lock_exclusive(&file)?;
    Ok(file)
}

pub(super) fn lock_cleanup(root: &Path) -> io::Result<File> {
    let file = lock_file(&root.join(CLEANUP_LOCK))?;
    FileExt::lock_exclusive(&file)?;
    Ok(file)
}

pub(super) fn try_open_bundle_lease(path: &Path) -> io::Result<File> {
    let file = lock_file(&path.join(LEASE))?;
    FileExt::try_lock_exclusive(&file).map_err(|error| {
        if error.raw_os_error() == fs2::lock_contended_error().raw_os_error() {
            io::Error::new(io::ErrorKind::WouldBlock, "The review is already open")
        } else {
            error
        }
    })?;
    Ok(file)
}

fn lock_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
}

/// Remove one bundle the caller has chosen. The caller holds the store cleanup lock, so
/// reopen and other removals are excluded; a bundle whose lease is held is left alone.
pub(super) fn remove_chosen_bundle(path: &Path) -> io::Result<u64> {
    let lease = try_open_bundle_lease(path)?;
    let bytes = directory_size(path)?;
    drop(lease);
    retire_bundle(path)?;
    Ok(bytes)
}

fn remove_idle_bundle(path: &Path) -> io::Result<Option<u64>> {
    let lease = match try_open_bundle_lease(path) {
        Ok(lease) => lease,
        Err(error) if error.kind() == io::ErrorKind::WouldBlock => return Ok(None),
        Err(error) => return Err(error),
    };
    let bytes = directory_size(path)?;
    // The store lock excludes reopen and other removals while we retire the directory.
    drop(lease);
    retire_bundle(path)?;
    Ok(Some(bytes))
}

fn retire_bundle(path: &Path) -> io::Result<()> {
    let marker = path.join(RETIRING);
    if !has_header(&marker)? {
        fs::rename(path.join(HANDOFF), &marker)?;
    }
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        if entry.file_name() == RETIRING || entry.file_name() == CONTEXT {
            continue;
        }
        if entry.file_type()?.is_dir() {
            fs::remove_dir_all(entry.path())?;
        } else {
            fs::remove_file(entry.path())?;
        }
    }
    match fs::remove_file(path.join(CONTEXT)) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    fs::remove_file(marker)?;
    fs::remove_dir(path)
}

fn bundle_directories(root: &Path) -> io::Result<Vec<BundleDirectory>> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut bundles = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_dir()
            || !entry
                .file_name()
                .to_string_lossy()
                .starts_with(BUNDLE_PREFIX)
        {
            continue;
        }
        let path = entry.path();
        if !has_header(&path.join(HANDOFF))? && !has_header(&path.join(RETIRING))? {
            continue;
        }
        let context = path.join(CONTEXT);
        let project = match fs::symlink_metadata(&context) {
            Ok(meta) if meta.is_file() => fs::read(context)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<BundleContext>(&bytes).ok())
                .and_then(|context| context.project)
                .map(|project| project_identity(&project))
                .transpose()?,
            _ => None,
        };
        bundles.push(BundleDirectory { path, project });
    }
    Ok(bundles)
}

fn has_header(path: &Path) -> io::Result<bool> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    if !metadata.is_file() {
        return Ok(false);
    }
    let mut file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    let mut prefix = vec![0; BUNDLE_HEADER.len()];
    match file.read_exact(&mut prefix) {
        Ok(()) => Ok(prefix == BUNDLE_HEADER.as_bytes()),
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => Ok(false),
        Err(error) => Err(error),
    }
}

/// The project path used to group, compare and show saved bundles. It is never written to disk or opened.
fn project_identity(project: &Path) -> io::Result<PathBuf> {
    let resolved = fs::canonicalize(project).or_else(|_| std::path::absolute(project))?;
    Ok(simplify_verbatim(&resolved))
}

/// `canonicalize` returns `\\?\C:\dir` on Windows. Use the ordinary `C:\dir` (and `\\server\share\dir`) form so the
/// path reads normally and old and new records agree (HS2-SX3Q6R). A path with no ordinary form, such as
/// `\\?\Volume{id}\dir`, is returned unchanged.
fn simplify_verbatim(path: &Path) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path.to_owned();
    };
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{share}"));
    }
    if let Some(drive_path) = text.strip_prefix(r"\\?\") {
        let bytes = drive_path.as_bytes();
        if bytes.len() >= 2
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && bytes.get(2).is_none_or(|&b| b == b'\\')
        {
            return PathBuf::from(drive_path);
        }
    }
    path.to_owned()
}

fn directory_size(path: &Path) -> io::Result<u64> {
    let mut directories = vec![path.to_owned()];
    let mut bytes = 0u64;
    while let Some(directory) = directories.pop() {
        let entries = match fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        for entry in entries {
            let entry = entry?;
            let metadata = match fs::symlink_metadata(entry.path()) {
                Ok(metadata) => metadata,
                Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                Err(error) => return Err(error),
            };
            if metadata.is_dir() {
                directories.push(entry.path());
            } else if metadata.is_file() {
                bytes = bytes.saturating_add(metadata.len());
            }
        }
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn simplified(text: &str) -> String {
        simplify_verbatim(Path::new(text))
            .to_str()
            .unwrap()
            .to_owned()
    }

    #[test]
    fn verbatim_drive_and_unc_paths_become_ordinary_paths() {
        assert_eq!(
            simplified(r"\\?\C:\Users\me\project"),
            r"C:\Users\me\project"
        );
        assert_eq!(
            simplified(r"\\?\c:\Users\native ev\Field Notes repo"),
            r"c:\Users\native ev\Field Notes repo"
        );
        assert_eq!(simplified(r"\\?\D:\"), r"D:\");
        assert_eq!(simplified(r"\\?\D:"), "D:");
        assert_eq!(
            simplified(r"\\?\UNC\server\share\dir"),
            r"\\server\share\dir"
        );
    }

    #[test]
    fn paths_without_an_ordinary_form_are_left_alone() {
        for path in [
            r"C:\Users\me\project",
            r"\\server\share\dir",
            r"\\?\Volume{0123}\dir",
            r"\\?\GLOBALROOT\Device\x",
            r"\\.\C:\dir",
            r"\\?\",
            r"\\?\1:\dir",
            r"\\?\CD:\dir",
            "/home/me/project",
            "relative/path",
            "",
        ] {
            assert_eq!(simplified(path), path, "{path}");
        }
    }
}
