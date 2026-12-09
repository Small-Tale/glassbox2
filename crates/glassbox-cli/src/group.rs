//! Group the per-file launches of one plain `git difftool` run into one review (GB2-FXJSSM).
//!
//! Git starts the registered tool once per changed file, waits for it, and deletes its temporary inputs when it
//! returns. Every launch of one run carries `GIT_DIFF_PATH_COUNTER` (1-based) and `GIT_DIFF_PATH_TOTAL`, and the
//! registered command passes the run's process id (`$PPID`, the same `git diff` for every file) and the
//! repository-relative path (`$MERGED`). The first launches copy their pair into a private staging directory and
//! return at once; the last one launches the client once on the two staged directories, which the client already
//! compares as a directory pair. A launch without that information, or with a total of one, is not grouped.

use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

const PREFIX: &str = "glassbox-difftool-";
/// The two paths a `--no-index` run compares, set by the wrapper (GB2-KQ2651). Git passes each file as the path it
/// was given followed by the file's name under it, so the name is the file's path relative to its root.
pub const BEFORE_ROOT: &str = "GLASSBOX_DIFFTOOL_BEFORE_ROOT";
pub const AFTER_ROOT: &str = "GLASSBOX_DIFFTOOL_AFTER_ROOT";
/// A staging directory this old belongs to a run that was interrupted or whose process id has been reused.
const STALE_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, PartialEq, Eq)]
pub struct Group {
    session: String,
    counter: u32,
    total: u32,
    path: PathBuf,
}

/// The creation time of the nearest `git.exe` above this process, in decimal 100 ns ticks. Every file of one run
/// is launched under the same `git diff`, whose creation time no other process shares, so it is a per-run key that
/// survives the emulated process ids of Git for Windows' shell.
#[cfg(windows)]
fn windows_run_key() -> Option<String> {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcessId, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    // SAFETY: plain Win32 calls on a snapshot handle that is closed on every path; the entry structure is
    // zero-initialised with its size set, as the API requires.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut processes: Vec<(u32, u32, String)> = Vec::new();
        let mut entry: PROCESSENTRY32W = zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            let length = entry
                .szExeFile
                .iter()
                .position(|unit| *unit == 0)
                .unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..length]);
            processes.push((entry.th32ProcessID, entry.th32ParentProcessID, name));
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);

        let mut current = GetCurrentProcessId();
        for _ in 0..16 {
            let (_, parent, _) = processes.iter().find(|(pid, _, _)| *pid == current)?;
            let parent = *parent;
            let (_, _, name) = processes.iter().find(|(pid, _, _)| *pid == parent)?;
            if name.eq_ignore_ascii_case("git.exe") {
                let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, parent);
                if handle.is_null() {
                    return None;
                }
                let mut times: [FILETIME; 4] = zeroed();
                let ok = GetProcessTimes(
                    handle,
                    &mut times[0],
                    &mut times[1],
                    &mut times[2],
                    &mut times[3],
                );
                CloseHandle(handle);
                if ok == 0 {
                    return None;
                }
                let created =
                    (u64::from(times[0].dwHighDateTime) << 32) | u64::from(times[0].dwLowDateTime);
                return Some(created.to_string());
            }
            current = parent;
        }
        None
    }
}

/// The staged review a group's last launch opens.
#[derive(Debug)]
pub struct Staged {
    pub before: PathBuf,
    pub after: PathBuf,
    directory: PathBuf,
}

impl Staged {
    /// Removes the staging directory; the client has exited, so nothing reads it any more.
    pub fn finish(self) {
        let _ = fs::remove_dir_all(self.directory);
    }
}

impl Group {
    pub fn from_environment(before: &Path, after: &Path) -> Option<Self> {
        let var = |name: &str| std::env::var_os(name);
        // `$PPID` in Git for Windows' shell is not a per-run key: two concurrent runs shared one value in CI, so
        // their files landed in one review. Windows therefore keys a run by the native `git diff` process that
        // started this tool instead (GB2-3VR7XA), and opens one review per file when it cannot find one.
        #[cfg(windows)]
        let session = windows_run_key().map(std::ffi::OsString::from);
        #[cfg(not(windows))]
        let session = var("GLASSBOX_DIFFTOOL_SESSION");
        Self::parse(
            session.as_deref(),
            var("GIT_DIFF_PATH_COUNTER").as_deref(),
            var("GIT_DIFF_PATH_TOTAL").as_deref(),
            no_index_path(
                var(BEFORE_ROOT).as_deref(),
                var(AFTER_ROOT).as_deref(),
                before,
                after,
            )
            .as_deref()
            .or(var("GLASSBOX_DIFFTOOL_PATH").as_deref()),
        )
    }

    pub fn parse(
        session: Option<&OsStr>,
        counter: Option<&OsStr>,
        total: Option<&OsStr>,
        path: Option<&OsStr>,
    ) -> Option<Self> {
        let number = |value: Option<&OsStr>| value?.to_str()?.parse::<u32>().ok();
        let (counter, total) = (number(counter)?, number(total)?);
        if total < 2 || !(1..=total).contains(&counter) {
            return None;
        }
        let session = session?.to_str()?;
        if session.is_empty()
            || session.len() > 20
            || !session.bytes().all(|byte| byte.is_ascii_digit())
        {
            return None;
        }
        let path = PathBuf::from(path?);
        let relative = !path.as_os_str().is_empty()
            && path
                .components()
                .all(|part| matches!(part, Component::Normal(_)));
        relative.then(|| Self {
            session: session.to_owned(),
            counter,
            total,
            path,
        })
    }

    pub fn is_last(&self) -> bool {
        self.counter == self.total
    }

    /// Copies this launch's pair into the run's staging directory under `root`. The last launch of the run also
    /// gets the staged review to open.
    pub fn stage(&self, root: &Path, before: &Path, after: &Path) -> io::Result<Option<Staged>> {
        let directory = root.join(format!("{PREFIX}{}", self.session));
        if self.counter == 1 {
            // The first file of a run starts from nothing, whatever an earlier run with this id left behind.
            prune_stale(root, SystemTime::now());
            match fs::remove_dir_all(&directory) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
        }
        let (staged_before, staged_after) = (directory.join("before"), directory.join("after"));
        fs::create_dir_all(&staged_before)?;
        fs::create_dir_all(&staged_after)?;
        copy_side(before, &staged_before.join(&self.path))?;
        copy_side(after, &staged_after.join(&self.path))?;
        Ok(self.is_last().then_some(Staged {
            before: staged_before,
            after: staged_after,
            directory,
        }))
    }
}

/// A `--no-index` file's path under its root, from whichever side is a file: the other side of an added or deleted
/// file is the null device (GB2-KQ2651).
fn no_index_path(
    before_root: Option<&OsStr>,
    after_root: Option<&OsStr>,
    before: &Path,
    after: &Path,
) -> Option<std::ffi::OsString> {
    [(before_root?, before), (after_root?, after)]
        .into_iter()
        .filter(|(_, path)| path.is_file())
        .find_map(|(root, path)| path.strip_prefix(root).ok())
        .map(|relative| relative.as_os_str().to_owned())
}

/// Copies one side when it is a file; an added or deleted file has `/dev/null` (or `nul`) on its other side.
fn copy_side(source: &Path, target: &Path) -> io::Result<()> {
    if !source.is_file() {
        return Ok(());
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(source, target).map(|_| ())
}

/// Removes staging directories older than a day; best effort, since a failure only leaves a temporary folder.
pub fn prune_stale(root: &Path, now: SystemTime) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let stale = entry.file_name().to_string_lossy().starts_with(PREFIX)
            && entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .ok()
                .and_then(|modified| now.duration_since(modified).ok())
                .is_some_and(|age| age >= STALE_AFTER);
        if stale {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn group(session: &str, counter: &str, total: &str, path: &str) -> Option<Group> {
        Group::parse(
            Some(session.as_ref()),
            Some(counter.as_ref()),
            Some(total.as_ref()),
            Some(path.as_ref()),
        )
    }

    #[test]
    fn a_launch_is_grouped_only_with_a_consistent_counter_and_a_safe_path() {
        let grouped = group("4242", "2", "3", "sub folder/a & b.txt").unwrap();
        assert_eq!(grouped.counter, 2);
        assert!(!grouped.is_last());
        assert!(group("4242", "3", "3", "a.txt").unwrap().is_last());
        for (session, counter, total, path) in [
            ("4242", "1", "1", "a.txt"),
            ("4242", "0", "3", "a.txt"),
            ("4242", "4", "3", "a.txt"),
            ("4242", "x", "3", "a.txt"),
            ("4242", "1", "", "a.txt"),
            ("", "1", "3", "a.txt"),
            ("42x", "1", "3", "a.txt"),
            ("-1", "1", "3", "a.txt"),
            ("123456789012345678901", "1", "3", "a.txt"),
            ("4242", "1", "3", ""),
            ("4242", "1", "3", "/etc/passwd"),
            ("4242", "1", "3", "../outside.txt"),
            ("4242", "1", "3", "a/../../b.txt"),
            ("4242", "1", "3", "./a.txt"),
        ] {
            assert_eq!(
                group(session, counter, total, path),
                None,
                "{session} {counter}/{total} {path}"
            );
        }
        assert_eq!(
            Group::parse(
                None,
                Some("1".as_ref()),
                Some("3".as_ref()),
                Some("a".as_ref())
            ),
            None
        );
        assert_eq!(
            Group::parse(
                Some("1".as_ref()),
                None,
                Some("3".as_ref()),
                Some("a".as_ref())
            ),
            None
        );
        assert_eq!(
            Group::parse(
                Some("1".as_ref()),
                Some("1".as_ref()),
                Some("3".as_ref()),
                None
            ),
            None
        );
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn launches_stage_into_two_trees_and_the_last_one_returns_the_review() {
        let scratch = tempfile::tempdir().unwrap();
        let (root, inputs) = (scratch.path().join("temp"), scratch.path().join("git"));
        fs::create_dir_all(&root).unwrap();
        write(&inputs.join("1/a.txt"), "old a");
        write(&inputs.join("2/new.txt"), "added");
        write(&inputs.join("3/gone.txt"), "removed");
        let none = inputs.join("missing");
        let steps = [
            (
                "1",
                "sub folder/a.txt",
                inputs.join("1/a.txt"),
                inputs.join("1/a.txt"),
            ),
            ("2", "new.txt", none.clone(), inputs.join("2/new.txt")),
            ("3", "gone.txt", inputs.join("3/gone.txt"), none.clone()),
        ];
        let mut staged = None;
        for (counter, path, before, after) in steps {
            let launch = group("77", counter, "3", path).unwrap();
            staged = launch.stage(&root, &before, &after).unwrap();
            assert_eq!(staged.is_some(), counter == "3");
            // Git deletes its inputs when each launch returns.
            let _ = fs::remove_dir_all(inputs.join(counter));
        }
        let staged = staged.unwrap();
        let read = |directory: &Path, name: &str| fs::read_to_string(directory.join(name)).ok();
        assert_eq!(
            read(&staged.before, "sub folder/a.txt").as_deref(),
            Some("old a")
        );
        assert_eq!(
            read(&staged.after, "sub folder/a.txt").as_deref(),
            Some("old a")
        );
        assert_eq!(
            read(&staged.before, "new.txt"),
            None,
            "an added file has no before side"
        );
        assert_eq!(read(&staged.after, "new.txt").as_deref(), Some("added"));
        assert_eq!(read(&staged.before, "gone.txt").as_deref(), Some("removed"));
        assert_eq!(
            read(&staged.after, "gone.txt"),
            None,
            "a deleted file has no after side"
        );
        let directory = staged.before.parent().unwrap().to_owned();
        assert!(directory.starts_with(&root));
        staged.finish();
        assert!(
            !directory.exists(),
            "the staging directory is removed once the client exits"
        );
    }

    #[test]
    fn the_first_launch_starts_clean_and_other_runs_stay_apart() {
        let scratch = tempfile::tempdir().unwrap();
        let root = scratch.path();
        let input = root.join("input.txt");
        fs::write(&input, "text").unwrap();
        let first = |session: &str, path: &str| group(session, "1", "2", path).unwrap();
        first("10", "left.txt").stage(root, &input, &input).unwrap();
        first("11", "right.txt")
            .stage(root, &input, &input)
            .unwrap();
        // A crashed run left a file under the same process id; the next run's first launch drops it.
        first("10", "fresh.txt")
            .stage(root, &input, &input)
            .unwrap();
        let staged = |session: &str, name: &str| {
            root.join(format!("{PREFIX}{session}/after/{name}"))
                .exists()
        };
        assert!(!staged("10", "left.txt"));
        assert!(staged("10", "fresh.txt"));
        assert!(staged("11", "right.txt"));
        assert!(!staged("11", "fresh.txt"));
        // The last launch of a run that lost its first still opens what it has.
        let last = group("12", "2", "2", "only.txt").unwrap();
        assert!(last.stage(root, &input, &input).unwrap().is_some());
    }

    #[test]
    fn a_no_index_file_is_named_by_its_path_under_its_root() {
        // GB2-KQ2651
        let scratch = tempfile::tempdir().unwrap();
        let root = scratch.path();
        write(&root.join("a/sub/mod.txt"), "old");
        write(&root.join("b/sub/mod.txt"), "new");
        write(&root.join("b/add.txt"), "added");
        write(&root.join("a/del.txt"), "removed");
        let null = root.join("null device");
        let named = |before_root: &Path, after_root: &Path, before: &Path, after: &Path| {
            no_index_path(
                Some(before_root.as_os_str()),
                Some(after_root.as_os_str()),
                before,
                after,
            )
            .map(PathBuf::from)
        };
        let (a, b) = (root.join("a"), root.join("b"));
        assert_eq!(
            named(&a, &b, &a.join("sub/mod.txt"), &b.join("sub/mod.txt")),
            Some(PathBuf::from("sub/mod.txt"))
        );
        assert_eq!(
            named(&a, &b, &null, &b.join("add.txt")),
            Some(PathBuf::from("add.txt"))
        );
        assert_eq!(
            named(&a, &b, &a.join("del.txt"), &null),
            Some(PathBuf::from("del.txt"))
        );
        // Git keeps the root as typed: a trailing separator or a doubled one still names the same file.
        let typed = PathBuf::from(format!("{}/", a.display()));
        let doubled = PathBuf::from(format!("{}//sub/mod.txt", a.display()));
        assert_eq!(
            named(&typed, &b, &doubled, &null),
            Some(PathBuf::from("sub/mod.txt"))
        );
        // A file outside its root, or a root that is only a name prefix, is not named.
        write(&root.join("ab.txt"), "outside");
        assert_eq!(named(&a, &b, &root.join("ab.txt"), &null), None);
        assert_eq!(
            named(&root.join("a/su"), &b, &a.join("sub/mod.txt"), &null),
            None
        );
        assert_eq!(no_index_path(None, None, &a.join("del.txt"), &null), None);
    }

    #[test]
    fn only_old_staging_directories_are_pruned() {
        let scratch = tempfile::tempdir().unwrap();
        let root = scratch.path();
        for name in ["glassbox-difftool-1", "glassbox-difftool-2", "unrelated"] {
            fs::create_dir(root.join(name)).unwrap();
        }
        prune_stale(root, SystemTime::now());
        assert!(
            root.join("glassbox-difftool-1").exists(),
            "a fresh directory stays"
        );
        prune_stale(
            root,
            SystemTime::now() + STALE_AFTER + Duration::from_secs(60),
        );
        assert!(!root.join("glassbox-difftool-1").exists());
        assert!(!root.join("glassbox-difftool-2").exists());
        assert!(
            root.join("unrelated").exists(),
            "only Glassbox staging directories are touched"
        );
        prune_stale(&root.join("absent"), SystemTime::now());
    }
}
