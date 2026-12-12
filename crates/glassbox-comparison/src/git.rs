use std::ffi::{OsStr, OsString};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::{fs, io};

use glassbox_model::feedback::AnchorSide;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GitReviewMode<'a> {
    WorkingTree,
    Staged,
    Unstaged,
    Commit(&'a str),
    Range { before: &'a str, after: &'a str },
    Branch(&'a str),
    Paths(&'a [&'a Path]),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GitChange {
    Added,
    Copied,
    Deleted,
    Modified,
    Renamed,
    TypeChanged,
    Unmerged,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitFileChange {
    pub change: GitChange,
    pub before_path: Option<PathBuf>,
    pub after_path: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum GitSource {
    Tree(String),
    Index,
    Worktree,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitReview {
    pub root: PathBuf,
    pub changes: Vec<GitFileChange>,
    pub patch: Vec<u8>,
    pub(crate) program: GitProgram,
    before: GitSource,
    after: GitSource,
}

pub(crate) struct GitFileBytes {
    pub(crate) before: Option<Vec<u8>>,
    pub(crate) after: Option<Vec<u8>>,
}

impl GitReview {
    fn source(&self, side: AnchorSide) -> &GitSource {
        match side {
            AnchorSide::Before => &self.before,
            AnchorSide::After => &self.after,
        }
    }

    pub fn matching_text_paths(
        &self,
        side: AnchorSide,
        needle: &str,
        extensions: &[&str],
    ) -> io::Result<Vec<PathBuf>> {
        let mut arguments = vec![
            "grep",
            "--no-color",
            "--no-textconv",
            "--no-recurse-submodules",
            "--full-name",
            "--files-with-matches",
            "--null",
            "--fixed-strings",
            "-e",
            needle,
        ];
        let source = self.source(side);
        if matches!(source, GitSource::Index) {
            arguments.insert(1, "--cached");
        }
        if let GitSource::Tree(tree) = source {
            arguments.push(tree);
        }
        arguments.push("--");
        arguments.extend_from_slice(extensions);
        let (bytes, status) = self.program.bounded(&self.root, arguments, 64 * 1024)?;
        if status == Some(1) {
            return Ok(Vec::new());
        }
        if status != Some(0) {
            return Err(io::Error::other("Could not search the selected Git side"));
        }
        let prefix = match source {
            GitSource::Tree(tree) => format!("{tree}:"),
            _ => String::new(),
        };
        bytes
            .split(|byte| *byte == 0)
            .filter(|path| !path.is_empty())
            .map(|entry| {
                let path = entry
                    .strip_prefix(prefix.as_bytes())
                    .ok_or_else(|| io::Error::other("Unexpected Git search result"))?;
                git_path(path)
            })
            .collect()
    }

    pub fn read_text_source(
        &self,
        side: AnchorSide,
        path: &Path,
        limit: usize,
    ) -> io::Result<Option<String>> {
        check_source_path(path)?;
        let bytes = match self.source(side) {
            GitSource::Worktree => worktree_source(&self.root.canonicalize()?, path, limit)?,
            source => {
                let revision = source_revision(source, path);
                let arguments = [OsStr::new("cat-file"), OsStr::new("blob"), &revision];
                match self.program.bounded(&self.root, arguments, limit) {
                    Ok((bytes, Some(0))) => Some(bytes),
                    Ok(_) => None,
                    Err(error) if error.kind() == io::ErrorKind::FileTooLarge => None,
                    Err(error) => return Err(error),
                }
            }
        };
        Ok(source_text(bytes, limit))
    }

    /// Reads in input order. Missing, binary and oversized sources leave empty slots.
    /// A Git side uses one child and checks each object's type and size before asking for its bytes.
    pub fn read_text_sources(
        &self,
        side: AnchorSide,
        paths: &[&Path],
        limit: usize,
    ) -> io::Result<Vec<Option<String>>> {
        for path in paths {
            check_source_path(path)?;
        }
        if paths.is_empty() {
            return Ok(Vec::new());
        }
        let source = self.source(side);
        if matches!(source, GitSource::Worktree) {
            let root = self.root.canonicalize()?;
            return paths
                .iter()
                .map(|path| {
                    worktree_source(&root, path, limit).map(|bytes| source_text(bytes, limit))
                })
                .collect();
        }

        let mut child = self
            .program
            .command(&self.root, ["cat-file", "--batch-command", "-z"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let result: io::Result<Vec<_>> = {
            let mut input = child.stdin.take().expect("piped Git input");
            let mut output = BufReader::new(child.stdout.take().expect("piped Git output"));
            paths
                .iter()
                .map(|path| {
                    let revision = source_revision(source, path);
                    batch_source(&mut input, &mut output, revision.as_encoded_bytes(), limit)
                        .map(|bytes| source_text(bytes, limit))
                })
                .collect()
        };
        if result.is_err() {
            let _ = child.kill();
        }
        let status = child.wait()?;
        let sources = result?;
        if !status.success() {
            return Err(io::Error::other("Could not read the selected Git side"));
        }
        Ok(sources)
    }

    pub fn read_tracked_text_source(
        &self,
        side: AnchorSide,
        path: &Path,
        limit: usize,
    ) -> io::Result<Option<String>> {
        if matches!(self.source(side), GitSource::Worktree) {
            let (paths, status) = self.program.bounded(
                &self.root,
                [
                    OsStr::new("--literal-pathspecs"),
                    OsStr::new("ls-files"),
                    OsStr::new("-z"),
                    OsStr::new("--"),
                    path.as_os_str(),
                ],
                64 * 1024,
            )?;
            if status != Some(0)
                || !paths.split(|byte| *byte == 0).any(|entry| {
                    !entry.is_empty() && git_path(entry).is_ok_and(|tracked| tracked == path)
                })
            {
                return Ok(None);
            }
        }
        self.read_text_source(side, path, limit)
    }

    pub fn branch_name(&self) -> io::Result<Option<String>> {
        let output = self
            .program
            .run(&self.root, ["symbolic-ref", "--quiet", "--short", "HEAD"])?;
        Ok(output
            .status
            .success()
            .then(|| String::from_utf8_lossy(strip_line_ending(&output.stdout)).into_owned()))
    }

    pub(crate) fn lfs_objects_directory(&self) -> io::Result<PathBuf> {
        let common = self.program.checked(
            &self.root,
            ["rev-parse", "--path-format=absolute", "--git-common-dir"],
        )?;
        let git_directory = git_path(strip_line_ending(&common.stdout))?;
        let configured = self
            .program
            .run(&self.root, ["config", "--path", "--get", "lfs.storage"])?;
        let storage = match configured.status.code() {
            Some(0) if !strip_line_ending(&configured.stdout).is_empty() => {
                git_path(strip_line_ending(&configured.stdout))?
            }
            Some(0 | 1) => PathBuf::from("lfs"),
            _ => {
                return Err(io::Error::other(
                    String::from_utf8_lossy(&configured.stderr).into_owned(),
                ));
            }
        };
        Ok(git_directory.join(storage).join("objects"))
    }

    pub(crate) fn read_change_side(
        &self,
        index: usize,
        side: AnchorSide,
    ) -> io::Result<Option<Vec<u8>>> {
        self.read_change_side_with_limit(index, side, None)
    }

    pub(crate) fn read_change_side_with_limit(
        &self,
        index: usize,
        side: AnchorSide,
        limit: Option<usize>,
    ) -> io::Result<Option<Vec<u8>>> {
        let change = self
            .changes
            .get(index)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Unknown changed file"))?;
        let path = match side {
            AnchorSide::Before => change.before_path.as_deref(),
            AnchorSide::After => change.after_path.as_deref(),
        };
        path.map(|path| {
            self.source(side)
                .read(&self.program, &self.root, path, limit)
        })
        .transpose()
    }

    pub(crate) fn read_change_sides(&self, index: usize) -> io::Result<GitFileBytes> {
        Ok(GitFileBytes {
            before: self.read_change_side(index, AnchorSide::Before)?,
            after: self.read_change_side(index, AnchorSide::After)?,
        })
    }
}

impl GitSource {
    fn read(
        &self,
        program: &GitProgram,
        root: &Path,
        path: &Path,
        limit: Option<usize>,
    ) -> io::Result<Vec<u8>> {
        let mut revision = match self {
            Self::Tree(tree) => OsString::from(tree),
            Self::Index => OsString::new(),
            Self::Worktree => return read_local_entry_with_limit(&root.join(path), limit),
        };
        revision.push(":");
        revision.push(path.as_os_str());
        let args = [OsStr::new("cat-file"), OsStr::new("blob"), &revision];
        if let Some(limit) = limit {
            let (bytes, code) = program.bounded(root, args, limit)?;
            return if code == Some(0) {
                Ok(bytes)
            } else {
                Err(io::Error::other("Could not read the selected Git blob"))
            };
        }
        Ok(program.checked(root, args)?.stdout)
    }
}

pub(crate) fn read_local_entry(path: &Path) -> io::Result<Vec<u8>> {
    read_local_entry_with_limit(path, None)
}

pub(crate) fn read_local_entry_with_limit(
    path: &Path,
    limit: Option<usize>,
) -> io::Result<Vec<u8>> {
    let kind = fs::symlink_metadata(path)?.file_type();
    if kind.is_symlink() {
        let target = fs::read_link(path)?;
        let bytes = target.as_os_str().as_encoded_bytes();
        if limit.is_some_and(|limit| bytes.len() > limit) {
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                "The file exceeds the preview limit",
            ));
        }
        return Ok(bytes.to_vec());
    }
    if !kind.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Expected a regular file or symbolic link",
        ));
    }
    if let Some(limit) = limit {
        let mut bytes = Vec::new();
        fs::File::open(path)?
            .take((limit as u64).saturating_add(1))
            .read_to_end(&mut bytes)?;
        if bytes.len() > limit {
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                "The file exceeds the preview limit",
            ));
        }
        return Ok(bytes);
    }
    fs::read(path)
}

pub fn review_git(directory: &Path, mode: GitReviewMode<'_>) -> io::Result<GitReview> {
    load_review(directory, mode, true)
}

/// Read the current changes and their source revisions without constructing the full patch.
pub fn review_git_roster(directory: &Path, mode: GitReviewMode<'_>) -> io::Result<GitReview> {
    load_review(directory, mode, false)
}

fn load_review(
    directory: &Path,
    mode: GitReviewMode<'_>,
    include_patch: bool,
) -> io::Result<GitReview> {
    let program = GitProgram::for_review();
    let (root, head) = match mode {
        GitReviewMode::WorkingTree | GitReviewMode::Staged | GitReviewMode::Paths(_) => {
            discover_root_and_head(&program, directory)?
        }
        _ => {
            let output = program.checked(directory, ["rev-parse", "--show-toplevel"])?;
            (git_path(strip_line_ending(&output.stdout))?, None)
        }
    };
    let (mut args, before, after) = diff_sources(&program, &root, mode, head)?;
    if include_patch {
        args.extend(["--patch", "-U3", "--src-prefix=a/", "--dst-prefix=b/"].map(OsString::from));
    }
    args.extend(
        [
            "--raw",
            "-z",
            "--find-renames",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--no-relative",
            "--",
        ]
        .map(OsString::from),
    );
    if let GitReviewMode::Paths(paths) = mode {
        args.extend(paths.iter().map(|path| path.as_os_str().to_owned()));
    }

    let untracked = match mode {
        GitReviewMode::WorkingTree => Some(untracked_command(&program, &root, &[])),
        GitReviewMode::Paths(paths) => Some(untracked_command(&program, &root, paths)),
        _ => None,
    };
    // The tracked and untracked listings are independent. Reap the untracked
    // child even when the tracked command fails.
    let untracked = untracked
        .map(|mut command| {
            command
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
        })
        .transpose()?;
    let output = program.checked(&root, &args);
    let untracked = untracked.map(Child::wait_with_output).transpose();
    let output = output?;
    let (mut changes, mut patch) = if include_patch {
        parse_diff(output.stdout)?
    } else {
        let raw = if output.stdout.is_empty() {
            &[]
        } else {
            output
                .stdout
                .strip_suffix(b"\0")
                .ok_or_else(|| invalid_output("missing Git raw path terminator"))?
        };
        (parse_raw_changes(raw)?, Vec::new())
    };
    if let Some(untracked) = untracked? {
        let untracked = check_git_output(untracked)?;
        append_untracked(
            &program,
            &root,
            &untracked.stdout,
            &mut changes,
            include_patch.then_some(&mut patch),
        )?;
    }
    Ok(GitReview {
        root,
        changes,
        patch,
        program,
        before,
        after,
    })
}

fn diff_sources(
    program: &GitProgram,
    root: &Path,
    mode: GitReviewMode<'_>,
    head: Option<String>,
) -> io::Result<(Vec<OsString>, GitSource, GitSource)> {
    use GitSource::{Index, Tree, Worktree};
    let args = |values: Vec<String>| values.into_iter().map(OsString::from).collect();
    let (command, before, after) = match mode {
        GitReviewMode::WorkingTree | GitReviewMode::Paths(_) => {
            let head = head.map_or_else(|| empty_tree(program, root), Ok)?;
            (
                args(vec!["diff".into(), head.clone()]),
                Tree(head),
                Worktree,
            )
        }
        GitReviewMode::Staged => {
            let head = head.map_or_else(|| empty_tree(program, root), Ok)?;
            (
                args(vec!["diff".into(), "--cached".into(), head.clone()]),
                Tree(head),
                Index,
            )
        }
        GitReviewMode::Unstaged => (vec!["diff".into()], Index, Worktree),
        GitReviewMode::Commit(revision) => {
            let commit = resolve_commit(program, root, revision)?;
            let parents = program.checked(root, ["rev-list", "--parents", "-n", "1", &commit])?;
            let parents = String::from_utf8_lossy(&parents.stdout);
            let base = match parents.split_whitespace().nth(1) {
                Some(parent) => parent.to_owned(),
                None => empty_tree(program, root)?,
            };
            (
                args(vec!["diff".into(), base.clone(), commit.clone()]),
                Tree(base),
                Tree(commit),
            )
        }
        GitReviewMode::Range { before, after } => {
            let before = resolve_commit(program, root, before)?;
            let after = resolve_commit(program, root, after)?;
            (
                args(vec!["diff".into(), before.clone(), after.clone()]),
                Tree(before),
                Tree(after),
            )
        }
        GitReviewMode::Branch(branch) => {
            let branch = resolve_commit(program, root, branch)?;
            let head = resolve_commit(program, root, "HEAD")?;
            let base = object_name(
                &program
                    .checked(root, ["merge-base", &branch, &head])?
                    .stdout,
            )?;
            (
                args(vec!["diff".into(), base.clone(), head.clone()]),
                Tree(base),
                Tree(head),
            )
        }
    };
    Ok((command, before, after))
}

fn check_source_path(path: &Path) -> io::Result<()> {
    if path.as_os_str().is_empty()
        || path.as_os_str().as_encoded_bytes().contains(&0)
        || !path
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Expected a repository-relative path",
        ));
    }
    Ok(())
}

fn source_revision(source: &GitSource, path: &Path) -> OsString {
    let mut revision = match source {
        GitSource::Tree(tree) => OsString::from(tree),
        _ => OsString::new(),
    };
    revision.push(":");
    revision.push(path);
    revision
}

fn worktree_source(root: &Path, path: &Path, limit: usize) -> io::Result<Option<Vec<u8>>> {
    let worktree = root.join(path);
    let Ok(metadata) = fs::symlink_metadata(&worktree) else {
        return Ok(None);
    };
    if !metadata.is_file() || metadata.len() > limit as u64 {
        return Ok(None);
    }
    let resolved = worktree.canonicalize()?;
    if resolved.strip_prefix(root).ok() != Some(path) {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    fs::File::open(resolved)?
        .take((limit as u64).saturating_add(1))
        .read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

fn source_text(bytes: Option<Vec<u8>>, limit: usize) -> Option<String> {
    let bytes = bytes?;
    if bytes.len() > limit || bytes.contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn batch_source(
    input: &mut impl Write,
    output: &mut impl BufRead,
    revision: &[u8],
    limit: usize,
) -> io::Result<Option<Vec<u8>>> {
    input.write_all(b"info ")?;
    input.write_all(revision)?;
    input.write_all(b"\0")?;
    input.flush()?;
    let mut header = Vec::new();
    // A missing or ambiguous lookup echoes the revision, including any newline in its path.
    output
        .take(revision.len().saturating_add(128) as u64)
        .read_until(b'\n', &mut header)?;
    for suffix in [b" missing\n".as_slice(), b" ambiguous\n".as_slice()] {
        let missing = [revision, suffix].concat();
        if !header.is_empty() && missing.starts_with(&header) {
            let mut remaining = vec![0; missing.len() - header.len()];
            output.read_exact(&mut remaining)?;
            if remaining == missing[header.len()..] {
                return Ok(None);
            }
            return Err(io::Error::other("Unexpected Git batch response"));
        }
    }
    let metadata = std::str::from_utf8(&header).map_err(io::Error::other)?;
    let mut fields = metadata.strip_suffix('\n').unwrap_or("").split(' ');
    let (Some(object), Some(kind), Some(size), None) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return Err(io::Error::other("Unexpected Git batch metadata"));
    };
    if !matches!(object.len(), 40 | 64) || !object.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(io::Error::other("Invalid Git batch object ID"));
    }
    let size: usize = size.parse().map_err(io::Error::other)?;
    if kind != "blob" || size > limit {
        return Ok(None);
    }

    // Read the immutable object named by the size check, even if the index moves meanwhile.
    input.write_all(b"contents ")?;
    input.write_all(object.as_bytes())?;
    input.write_all(b"\0")?;
    input.flush()?;
    let mut echoed = vec![0; header.len()];
    output.read_exact(&mut echoed)?;
    if echoed != header {
        return Err(io::Error::other("Git batch object changed"));
    }
    let mut bytes = vec![0; size];
    output.read_exact(&mut bytes)?;
    let mut end = [0];
    output.read_exact(&mut end)?;
    if end != [b'\n'] {
        return Err(io::Error::other("Invalid Git batch object terminator"));
    }
    Ok(Some(bytes))
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) enum GitProgram {
    #[default]
    Path,
    #[cfg(target_os = "macos")]
    AppleTool(PathBuf),
}

impl GitProgram {
    fn for_review() -> Self {
        #[cfg(target_os = "macos")]
        if let Some(path) = std::env::var_os("PATH") {
            return select_apple_git(&path, find_apple_git);
        }
        Self::default()
    }

    pub(crate) fn run(
        &self,
        directory: &Path,
        args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    ) -> io::Result<Output> {
        self.command(directory, args).output()
    }

    fn command(
        &self,
        directory: &Path,
        args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    ) -> Command {
        let executable = match self {
            Self::Path => OsStr::new("git"),
            #[cfg(target_os = "macos")]
            Self::AppleTool(path) => path.as_os_str(),
        };
        let mut command = Command::new(executable);
        command
            .current_dir(directory)
            .args(args)
            .stdin(Stdio::null());
        for (name, _) in std::env::vars_os() {
            let key = name.to_string_lossy();
            if key.starts_with("GIT_")
                && !matches!(key.as_ref(), "GIT_EXEC_PATH" | "GIT_CONFIG_NOSYSTEM")
            {
                command.env_remove(name);
            }
        }
        command
    }

    fn bounded(
        &self,
        directory: &Path,
        args: impl IntoIterator<Item = impl AsRef<OsStr>>,
        limit: usize,
    ) -> io::Result<(Vec<u8>, Option<i32>)> {
        let mut child = self
            .command(directory, args)
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let mut bytes = Vec::new();
        let read = child
            .stdout
            .take()
            .expect("piped Git output")
            .take((limit as u64).saturating_add(1))
            .read_to_end(&mut bytes);
        if read.is_err() || bytes.len() > limit {
            let _ = child.kill();
        }
        let status = child.wait()?;
        read?;
        if bytes.len() > limit {
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                "Git lookup exceeded its output limit",
            ));
        }
        Ok((bytes, status.code()))
    }

    fn checked(
        &self,
        directory: &Path,
        args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    ) -> io::Result<Output> {
        check_git_output(self.run(directory, args)?)
    }
}

#[cfg(target_os = "macos")]
fn select_apple_git(path: &OsStr, lookup: impl FnOnce() -> Option<PathBuf>) -> GitProgram {
    use std::os::unix::fs::PermissionsExt;

    const APPLE_GIT: &str = "/usr/bin/git";
    for directory in std::env::split_paths(path) {
        if !directory.is_absolute() {
            break;
        }
        let candidate = directory.join("git");
        if candidate == Path::new(APPLE_GIT) {
            if let Some(tool) = lookup()
                && tool.is_absolute()
                && tool != candidate
                && tool.metadata().is_ok_and(|metadata| {
                    metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
                })
            {
                return GitProgram::AppleTool(tool);
            }
            break;
        }
        // Leave paths with a possible custom executable or a lookup error to the OS.
        if !candidate
            .symlink_metadata()
            .is_err_and(|error| error.kind() == io::ErrorKind::NotFound)
        {
            break;
        }
    }
    GitProgram::Path
}

#[cfg(target_os = "macos")]
fn find_apple_git() -> Option<PathBuf> {
    if std::env::var_os("DEVELOPER_DIR")
        .is_some_and(|directory| !Path::new(&directory).is_absolute())
    {
        return None;
    }
    let output = Command::new("/usr/bin/xcrun")
        .args(["--find", "git"])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    git_path(strip_line_ending(&output.stdout)).ok()
}

#[cfg(all(test, target_os = "macos"))]
mod apple_git_tests {
    use super::{GitProgram, select_apple_git};
    use std::env;
    use std::ffi::OsStr;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    #[test]
    fn gb2_wqa9p2_defers_to_path_for_custom_and_relative_resolution() {
        let fixture = tempfile::tempdir().unwrap();
        fs::write(fixture.path().join("git"), b"fixture").unwrap();
        let path = env::join_paths([fixture.path(), Path::new("/usr/bin")]).unwrap();
        for path in [
            &*path,
            OsStr::new("../tools:/usr/bin"),
            OsStr::new(":/usr/bin"),
        ] {
            let lookup = || panic!("Xcode lookup would bypass normal path selection");
            assert_eq!(select_apple_git(path, lookup), GitProgram::Path);
        }
    }

    #[test]
    fn gb2_wqa9p2_uses_only_a_distinct_available_tool_for_stock_git() {
        let fixture = tempfile::tempdir().unwrap();
        let tool = fixture.path().join("git tool");
        let path = env::join_paths([fixture.path(), Path::new("/usr/bin")]).unwrap();
        fs::write(&tool, b"fixture").unwrap();

        let stock = select_apple_git(&path, || Some(tool.clone()));
        assert_eq!(stock, GitProgram::Path);
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(
            select_apple_git(&path, || Some(tool.clone())),
            GitProgram::AppleTool(tool)
        );
        for unavailable in [
            None,
            Some(PathBuf::from("/usr/bin/git")),
            Some(PathBuf::from("bin/git")),
        ] {
            assert_eq!(select_apple_git(&path, || unavailable), GitProgram::Path);
        }
    }
}

fn check_git_output(output: Output) -> io::Result<Output> {
    if output.status.success() {
        Ok(output)
    } else {
        Err(git_error(&output))
    }
}

fn git_error(output: &Output) -> io::Error {
    let stderr = String::from_utf8_lossy(&output.stderr);
    io::Error::other(format!(
        "Git exited with {}: {}",
        output.status,
        stderr.trim()
    ))
}

fn resolve_commit(program: &GitProgram, root: &Path, revision: &str) -> io::Result<String> {
    let expression = format!("{revision}^{{commit}}");
    let output = program.checked(
        root,
        ["rev-parse", "--verify", "--end-of-options", &expression],
    )?;
    object_name(&output.stdout)
}

fn discover_root_and_head(
    program: &GitProgram,
    directory: &Path,
) -> io::Result<(PathBuf, Option<String>)> {
    let output = program.run(
        directory,
        [
            "rev-parse",
            "--show-toplevel",
            "--verify",
            "--quiet",
            "HEAD",
        ],
    )?;
    let bytes = strip_line_ending(&output.stdout);
    match output.status.code() {
        Some(0) => {
            // The root can contain newlines. The final line is the verified object name.
            let separator = bytes
                .iter()
                .rposition(|byte| *byte == b'\n')
                .ok_or_else(|| invalid_output("missing Git root and HEAD separator"))?;
            let root = git_path(&bytes[..separator])?;
            let head = object_name(&bytes[separator + 1..])?;
            Ok((root, Some(head)))
        }
        // rev-parse still prints the worktree root when its HEAD is unborn.
        Some(1) if !bytes.is_empty() => Ok((git_path(bytes)?, None)),
        _ => Err(git_error(&output)),
    }
}

fn empty_tree(program: &GitProgram, root: &Path) -> io::Result<String> {
    object_name(
        &program
            .checked(root, ["hash-object", "-t", "tree", "--stdin"])?
            .stdout,
    )
}

fn object_name(bytes: &[u8]) -> io::Result<String> {
    let name = strip_line_ending(bytes);
    if matches!(name.len(), 40 | 64) && name.iter().all(u8::is_ascii_hexdigit) {
        Ok(String::from_utf8_lossy(name).into_owned())
    } else {
        Err(invalid_output("invalid Git object name"))
    }
}

fn strip_line_ending(bytes: &[u8]) -> &[u8] {
    bytes.strip_suffix(b"\n").unwrap_or(bytes)
}

fn parse_diff(mut output: Vec<u8>) -> io::Result<(Vec<GitFileChange>, Vec<u8>)> {
    if output.is_empty() {
        return Ok((Vec::new(), output));
    }
    let boundary = output
        .windows(2)
        .position(|pair| pair == b"\0\0")
        .filter(|boundary| *boundary > 0)
        .ok_or_else(|| invalid_output("missing Git raw/patch separator"))?;
    let patch = output.split_off(boundary + 2);
    Ok((parse_raw_changes(&output[..boundary])?, patch))
}

fn parse_raw_changes(raw: &[u8]) -> io::Result<Vec<GitFileChange>> {
    if raw.is_empty() {
        return Ok(Vec::new());
    }
    let mut fields = raw.split(|byte| *byte == 0);
    let mut changes = Vec::new();
    while let Some(header) = fields.next() {
        let status = header
            .strip_prefix(b":")
            .and_then(|header| header.rsplit(|byte| *byte == b' ').next())
            .and_then(|status| status.first())
            .ok_or_else(|| invalid_output("invalid Git raw status header"))?;
        let first = git_path(
            fields
                .next()
                .ok_or_else(|| invalid_output("missing Git path"))?,
        )?;
        let (change, before, after) = match status {
            b'A' => (GitChange::Added, None, Some(first)),
            b'D' => (GitChange::Deleted, Some(first), None),
            b'M' => (GitChange::Modified, Some(first.clone()), Some(first)),
            b'T' => (GitChange::TypeChanged, Some(first.clone()), Some(first)),
            b'U' => (GitChange::Unmerged, Some(first.clone()), Some(first)),
            b'R' | b'C' => {
                let second = git_path(
                    fields
                        .next()
                        .ok_or_else(|| invalid_output("missing Git renamed or copied path"))?,
                )?;
                let change = if *status == b'R' {
                    GitChange::Renamed
                } else {
                    GitChange::Copied
                };
                (change, Some(first), Some(second))
            }
            _ => return Err(invalid_output("unknown Git file status")),
        };
        changes.push(GitFileChange {
            change,
            before_path: before,
            after_path: after,
        });
    }
    Ok(changes)
}

fn untracked_command(program: &GitProgram, root: &Path, filters: &[&Path]) -> Command {
    let mut args = vec!["ls-files", "--others", "--exclude-standard", "-z", "--"]
        .into_iter()
        .map(OsString::from)
        .collect::<Vec<_>>();
    args.extend(filters.iter().map(|path| path.as_os_str().to_owned()));
    program.command(root, &args)
}

fn append_untracked(
    program: &GitProgram,
    root: &Path,
    untracked: &[u8],
    changes: &mut Vec<GitFileChange>,
    mut patch: Option<&mut Vec<u8>>,
) -> io::Result<()> {
    for path in untracked
        .split(|byte| *byte == 0)
        .filter(|name| !name.is_empty())
    {
        let relative = git_path(path)?;
        if changes
            .iter()
            .any(|change| change.after_path.as_ref() == Some(&relative))
        {
            continue;
        }
        if let Some(patch) = patch.as_mut() {
            let args = [
                OsStr::new("diff"),
                OsStr::new("--no-index"),
                OsStr::new("--no-ext-diff"),
                OsStr::new("--no-textconv"),
                OsStr::new("--no-color"),
                OsStr::new("-U3"),
                OsStr::new("--"),
                OsStr::new("/dev/null"),
                relative.as_os_str(),
            ];
            let output = program.run(root, args)?;
            if !matches!(output.status.code(), Some(0 | 1)) {
                return Err(git_error(&output));
            }
            patch.extend_from_slice(&output.stdout);
        }
        changes.push(GitFileChange {
            change: GitChange::Added,
            before_path: None,
            after_path: Some(relative),
        });
    }
    Ok(())
}

fn git_path(bytes: &[u8]) -> io::Result<PathBuf> {
    if bytes.is_empty() {
        return Err(invalid_output("empty Git path"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStringExt;
        Ok(OsString::from_vec(bytes.to_vec()).into())
    }
    #[cfg(not(unix))]
    {
        let path =
            std::str::from_utf8(bytes).map_err(|_| invalid_output("invalid Git path encoding"))?;
        Ok(path.into())
    }
}

fn invalid_output(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(unix)]
    fn batch_blob_reads_keep_newline_paths_and_skip_oversized_objects() -> io::Result<()> {
        let repo = tempfile::tempdir()?;
        let git = GitProgram::default();
        git.checked(repo.path(), ["init", "-q"])?;
        fs::write(repo.path().join("in\nput.ts"), "one")?;
        fs::write(repo.path().join("large.ts"), "too large")?;
        fs::write(repo.path().join("next.ts"), "two")?;
        git.checked(repo.path(), ["add", "."])?;
        let review = review_git_roster(repo.path(), GitReviewMode::Staged)?;
        let paths = ["not\nfound.ts", "in\nput.ts", "large.ts", "next.ts"].map(Path::new);
        assert_eq!(
            review.read_text_sources(AnchorSide::After, &paths, 3)?,
            [None, Some("one".into()), None, Some("two".into())]
        );
        assert_eq!(
            review
                .read_text_sources(AnchorSide::After, &[Path::new("bad\0path")], 3)
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidInput
        );
        Ok(())
    }

    #[test]
    fn raw_parser_preserves_rename_sides_and_patch_bytes() {
        let source = b":100644 100644 abc def R100\0old name\0new name\0\0patch\xff";
        let (changes, patch) = parse_diff(source.to_vec()).unwrap();
        assert_eq!(patch, b"patch\xff");
        assert_eq!(changes[0].change, GitChange::Renamed);
        assert_eq!(
            changes[0].before_path.as_deref(),
            Some(Path::new("old name"))
        );
        assert_eq!(
            changes[0].after_path.as_deref(),
            Some(Path::new("new name"))
        );
    }

    #[test]
    fn raw_parser_rejects_an_incomplete_rename() {
        assert_eq!(
            parse_diff(b":100644 100644 abc def R100\0old name\0\0".to_vec())
                .unwrap_err()
                .kind(),
            io::ErrorKind::InvalidData
        );
    }
}
