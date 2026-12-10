use std::env;
use std::ffi::{OsStr, OsString};
use std::io;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, ExitStatus};

mod group;
mod local_review;
mod register;

const TOOL_COMMAND: &str = r#"if [ -n "$GLASSBOX_DIFFTOOL_SELF" ]; then "$GLASSBOX_DIFFTOOL_SELF" --git-difftool "$LOCAL" "$REMOTE"; else glassbox-cli --git-difftool "$LOCAL" "$REMOTE"; fi"#;
/// GB2-KQ2651: Git refuses `--dir-diff` with `--no-index`, so a `--no-index` run launches the tool once per file. The
/// run's process id keys those launches into one review, as the registered entry does (GB2-FXJSSM).
const NO_INDEX_TOOL_COMMAND: &str = r#"GLASSBOX_DIFFTOOL_SESSION="$PPID"; export GLASSBOX_DIFFTOOL_SESSION; if [ -n "$GLASSBOX_DIFFTOOL_SELF" ]; then "$GLASSBOX_DIFFTOOL_SELF" --git-difftool "$LOCAL" "$REMOTE"; else glassbox-cli --git-difftool "$LOCAL" "$REMOTE"; fi"#;

fn main() -> std::process::ExitCode {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    // HS2-HVP8Q1: registering or unregistering the default Git difftool never reaches `git difftool`.
    if let Some(request) = register::parse(&args) {
        return match request.and_then(|request| register::execute(&request)) {
            Ok(report) => {
                for line in report {
                    println!("{line}");
                }
                std::process::ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("glassbox-cli: {error}");
                std::process::ExitCode::FAILURE
            }
        };
    }
    match run(args) {
        Ok(code) => std::process::exit(code),
        Err(error) => {
            eprintln!("glassbox-cli: {error}");
            std::process::ExitCode::FAILURE
        }
    }
}

fn exit_code(status: ExitStatus) -> i32 {
    status.code().unwrap_or(1)
}

fn launch_client(before: &OsStr, after: &OsStr) -> io::Result<i32> {
    let client = env::var_os("GLASSBOX_DIFFTOOL_CLIENT")
        .unwrap_or_else(|| OsString::from("glassbox-desktop"));
    Command::new(&client)
        .args([OsStr::new("--difftool"), before, after])
        .status()
        .map(exit_code)
        .map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("launch {}: {error}", client.to_string_lossy()),
            )
        })
}

/// One launch of the registered tool. A launch that Git numbered as part of a multi-file run is staged and, for
/// the last file, opened once for the whole run (GB2-FXJSSM); any other launch opens its own pair.
fn git_difftool(before: &OsStr, after: &OsStr) -> io::Result<i32> {
    let Some(group) = group::Group::from_environment(Path::new(before), Path::new(after)) else {
        return launch_client(before, after);
    };
    match group.stage(&env::temp_dir(), Path::new(before), Path::new(after))? {
        None => Ok(0),
        Some(staged) => {
            let opened = launch_client(staged.before.as_os_str(), staged.after.as_os_str());
            staged.finish();
            opened
        }
    }
}

fn run(args: Vec<OsString>) -> io::Result<i32> {
    if let [mode, before, after] = args.as_slice() {
        if mode == "--git-difftool" {
            return git_difftool(before, after);
        }
    }
    if args.first().is_some_and(|arg| arg == "--git-difftool") {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Git must pass two comparison paths",
        ));
    }

    reject_tool_overrides(&args)?;
    if let Some(status) = local_review::open(&args)? {
        return Ok(exit_code(status));
    }
    let executable = env::current_exe()?;
    #[cfg(windows)]
    let executable = executable.to_string_lossy().replace('\\', "/");
    let mut git = Command::new("git");
    git.env("GLASSBOX_DIFFTOOL_SELF", executable)
        .env_remove(group::BEFORE_ROOT)
        .env_remove(group::AFTER_ROOT);
    if uses_no_index(&args) || implicitly_no_index(&args) {
        git.args([
            "-c",
            &format!("difftool.glassbox.cmd={NO_INDEX_TOOL_COMMAND}"),
        ])
        // Per-file mode would otherwise ask before every file.
        .args([
            "difftool",
            "--tool=glassbox",
            "--trust-exit-code",
            "--no-prompt",
        ]);
        if let Some([before, after]) = path_operands(&args) {
            git.env(group::BEFORE_ROOT, before)
                .env(group::AFTER_ROOT, after);
        }
    } else {
        git.args(["-c", &format!("difftool.glassbox.cmd={TOOL_COMMAND}")])
            .args([
                "difftool",
                "--tool=glassbox",
                "--no-symlinks",
                "--trust-exit-code",
                // HS2-559FEK: one invocation is one review. Directory mode makes Git launch the client
                // once for every changed file, with all inputs kept until it exits.
                "--dir-diff",
            ]);
    }
    git.args(args).status().map(exit_code)
}

/// Whether Git compares two paths outside the index (GB2-KQ2651). Git accepts no abbreviation of `--no-index`,
/// and everything after `--` is a path.
fn uses_no_index(args: &[OsString]) -> bool {
    args.iter()
        .take_while(|arg| *arg != "--")
        .any(|arg| arg == "--no-index")
}

/// GB2-AK3EMN: inside a repository Git compares two paths without the index on its own when at least one of them is
/// outside the worktree, and `--dir-diff` then crashes Git. Mirror Git's rule: option parsing stops at `--` or the
/// first argument that is not an option, exactly two arguments remain, and one of them names a path outside.
fn implicitly_no_index(args: &[OsString]) -> bool {
    let Some([first, second]) = implicit_operands(args) else {
        return false;
    };
    let Ok(current) = env::current_dir() else {
        return false;
    };
    let Some(worktree) = worktree_root(&current) else {
        return false;
    };
    !inside(&current, &worktree, first) || !inside(&current, &worktree, second)
}

/// The two arguments left after Git's option parsing, when exactly two are left and neither is `--`.
fn implicit_operands(args: &[OsString]) -> Option<[&OsString; 2]> {
    let start = args
        .iter()
        .position(|arg| arg == "--" || !arg.as_encoded_bytes().starts_with(b"-"))?;
    match &args[start..] {
        [first, second] if first != "--" && second != "--" => Some([first, second]),
        _ => None,
    }
}

/// The worktree root of the repository holding `current`, or `None` outside any worktree.
fn worktree_root(current: &Path) -> Option<PathBuf> {
    let output = Command::new("git")
        .args(["rev-parse", "--show-toplevel"])
        .current_dir(current)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let root = String::from_utf8(output.stdout).ok()?;
    let root = root.trim_end_matches(['\n', '\r']);
    (!root.is_empty()).then(|| PathBuf::from(root))
}

/// Whether `path`, relative to `current`, lies in `worktree`: spelled inside it, or resolving inside it, as Git
/// also accepts a path through a symbolic link to the worktree.
fn inside(current: &Path, worktree: &Path, path: &OsStr) -> bool {
    let joined = current.join(path);
    if normalized(&joined).starts_with(worktree) {
        return true;
    }
    let real_worktree = worktree
        .canonicalize()
        .unwrap_or_else(|_| worktree.to_path_buf());
    joined
        .canonicalize()
        .is_ok_and(|real| real.starts_with(&real_worktree))
}

/// `path` with `.` removed and each `..` taking away the component before it, without touching the file system.
fn normalized(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                result.pop();
            }
            other => result.push(other),
        }
    }
    result
}

/// The two compared paths of a `--no-index` run: every argument that is not an option, and everything after `--`.
/// `None` unless there are exactly two, in which case each file of the run opens its own review.
fn path_operands(args: &[OsString]) -> Option<[&OsString; 2]> {
    let mut operands = Vec::new();
    let mut options = true;
    for arg in args {
        if options && arg == "--" {
            options = false;
        } else if !options || !arg.as_encoded_bytes().starts_with(b"-") {
            operands.push(arg);
        }
    }
    match operands.as_slice() {
        [before, after] => Some([*before, *after]),
        _ => None,
    }
}

/// Git difftool long options that choose a tool other than the one Glassbox selects, or that
/// stop it from launching one (HS2-40BYH7). Git accepts any unambiguous abbreviation of a long
/// option, so a name that is a prefix of one of these is rejected too.
const TOOL_LONG_OPTIONS: [&str; 5] = ["tool", "tool-help", "extcmd", "gui", "no-gui"];
/// Short options that choose a tool (`-t`, `-x`, `-g`).
const TOOL_SHORT_OPTIONS: &[u8] = b"txg";
/// Short options whose attached text is a value, not further options (`-Ofile`, `-U5`).
const VALUE_SHORT_OPTIONS: &[u8] = b"UOSGMCBlI";

/// Refuse arguments that would replace the Glassbox tool. Everything after `--` is a pathspec.
fn reject_tool_overrides(args: &[OsString]) -> io::Result<()> {
    for arg in args {
        let bytes = arg.as_encoded_bytes();
        if bytes == b"--" {
            break;
        }
        let overrides = if let Some(name) = bytes.strip_prefix(b"--") {
            let name = name.split(|byte| *byte == b'=').next().unwrap_or_default();
            !name.is_empty()
                && TOOL_LONG_OPTIONS
                    .iter()
                    .any(|option| option.as_bytes().starts_with(name))
        } else if let Some(cluster) = bytes.strip_prefix(b"-") {
            cluster
                .iter()
                .take_while(|byte| !VALUE_SHORT_OPTIONS.contains(byte))
                .any(|byte| TOOL_SHORT_OPTIONS.contains(byte))
        } else {
            false
        };
        if overrides {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!(
                    "{} would replace the Glassbox tool; -t/--tool, -x/--extcmd, -g/--gui and \
                     --tool-help are not accepted",
                    arg.to_string_lossy()
                ),
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(args: &[&str]) -> io::Result<()> {
        reject_tool_overrides(&args.iter().map(OsString::from).collect::<Vec<_>>())
    }

    #[test]
    fn options_that_choose_another_tool_are_rejected_in_every_spelling() {
        for args in [
            &["--tool=vimdiff"][..],
            &["--tool", "vimdiff"],
            &["--to=vimdiff"],
            &["--t=vimdiff"],
            &["-t", "vimdiff"],
            &["-tvimdiff"],
            &["-dt", "vimdiff"],
            &["--extcmd=true"],
            &["--ext", "true"],
            &["-x", "true"],
            &["-xtrue"],
            &["--gui"],
            &["-g"],
            &["--no-gui"],
            &["--tool-help"],
            &["--dir-diff", "-y", "--tool=other"],
            &["HEAD~1..HEAD", "--extcmd=sh"],
        ] {
            let error = check(args).unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::InvalidInput, "{args:?}");
            assert!(error.to_string().contains("replace the Glassbox tool"));
        }
    }

    #[test]
    fn ordinary_difftool_and_diff_arguments_pass_through() {
        for args in [
            &[][..],
            &["--no-prompt", "HEAD", "--", "src/"],
            &["--dir-diff", "main", "HEAD"],
            &["-d", "-y", "main...HEAD"],
            &["--no-prompt", "--no-symlinks", "--trust-exit-code"],
            &[
                "--diff-filter=AM",
                "--stat",
                "-U5",
                "-Ox.txt",
                "-Sfoo",
                "-Gtext",
            ],
            &["--no-p", "HEAD"],
            &["--name-only", "--cached"],
            &["-"],
            &["spaced name.txt"],
        ] {
            check(args).unwrap_or_else(|error| panic!("{args:?}: {error}"));
        }
    }

    fn strings(args: &[&str]) -> Vec<OsString> {
        args.iter().map(OsString::from).collect()
    }

    #[test]
    fn gb2_ak3emn_git_s_implicit_no_index_needs_exactly_two_arguments_after_its_options() {
        let operands = |args: &[&str]| {
            implicit_operands(&strings(args))
                .map(|pair| pair.map(|arg| arg.to_string_lossy().into_owned()))
        };
        let pair = |a: &str, b: &str| Some([a.to_owned(), b.to_owned()]);
        assert_eq!(operands(&["../a", "../b"]), pair("../a", "../b"));
        assert_eq!(operands(&["-U5", "../a", "b"]), pair("../a", "b"));
        assert_eq!(operands(&["HEAD"]), None);
        assert_eq!(operands(&["HEAD", "main", "src"]), None);
        assert_eq!(
            operands(&["--", "../a", "../b"]),
            None,
            "Git counts the separator"
        );
        assert_eq!(operands(&["-U5"]), None);
        assert_eq!(operands(&["a", "--"]), None);
    }

    #[test]
    fn gb2_ak3emn_a_path_is_inside_the_worktree_when_spelled_or_resolved_inside_it() {
        let scratch = tempfile::tempdir().unwrap();
        let worktree = scratch.path().join("repo");
        std::fs::create_dir_all(worktree.join("src")).unwrap();
        let current = worktree.join("src");
        assert!(inside(&current, &worktree, OsStr::new(".")));
        assert!(inside(&current, &worktree, OsStr::new("../README.md")));
        assert!(inside(&current, &worktree, OsStr::new("./missing/../file")));
        assert!(!inside(&current, &worktree, OsStr::new("../../other")));
        assert!(!inside(&current, &worktree, scratch.path().as_os_str()));
        assert_eq!(normalized(Path::new("/a/./b/../c")), PathBuf::from("/a/c"));
    }

    #[test]
    fn no_index_is_recognized_only_as_an_option_before_the_separator() {
        // GB2-KQ2651
        assert!(uses_no_index(&strings(&["--no-index", "a", "b"])));
        assert!(uses_no_index(&strings(&["a", "b", "--no-index"])));
        assert!(uses_no_index(&strings(&[
            "--stat",
            "--no-index",
            "--",
            "a",
            "b"
        ])));
        assert!(!uses_no_index(&strings(&["--", "--no-index", "b"])));
        assert!(!uses_no_index(&strings(&["--no-ind", "a", "b"])));
        assert!(!uses_no_index(&strings(&["HEAD", "--", "src"])));
    }

    #[test]
    fn the_two_compared_paths_are_the_arguments_that_are_not_options() {
        let operands = |args: &[&str]| {
            path_operands(&strings(args))
                .map(|pair| pair.map(|arg| arg.to_string_lossy().into_owned()))
        };
        let pair = |before: &str, after: &str| Some([before.to_owned(), after.to_owned()]);
        assert_eq!(
            operands(&["--no-index", "empty", "src"]),
            pair("empty", "src")
        );
        assert_eq!(
            operands(&["-U5", "a dir", "--no-index", "./b/"]),
            pair("a dir", "./b/")
        );
        assert_eq!(operands(&["--no-index", "--", "-a", "b"]), pair("-a", "b"));
        assert_eq!(operands(&["--no-index", "a", "--", "b"]), pair("a", "b"));
        assert_eq!(operands(&["--no-index", "only"]), None);
        assert_eq!(operands(&["--no-index", "a", "b", "c"]), None);
    }

    #[test]
    fn pathspecs_after_the_separator_are_never_options() {
        for args in [
            &["--", "--tool=vimdiff"][..],
            &["HEAD", "--", "-t", "-x", "--gui", "--extcmd=sh"],
            &["--dir-diff", "--", "-tfile"],
        ] {
            check(args).unwrap_or_else(|error| panic!("{args:?}: {error}"));
        }
        assert!(check(&["--tool=vimdiff", "--", "src"]).is_err());
    }
}
