//! Launch the installed web build at its root or for a plain pair of Git revisions.

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
use std::path::PathBuf;
use std::process::{Command, ExitStatus};

pub fn open(args: &[OsString]) -> io::Result<Option<ExitStatus>> {
    if env::var_os("GLASSBOX_DIFFTOOL_CLIENT").is_some() {
        return Ok(None);
    }
    let Some(profile) = env::var_os("GLASSBOX_LOCAL_PROFILE")
        .or_else(|| option_env!("GLASSBOX_LOCAL_PROFILE").map(OsString::from))
        .map(PathBuf::from)
    else {
        return Ok(None);
    };
    let launch = match args {
        [] => match worktree_root()? {
            Some(root) => vec![OsString::from("--open-local-unstaged"), root.into()],
            None => vec![OsString::from("--open-local")],
        },
        [before, after]
            if ![before, after]
                .iter()
                .any(|arg| arg.as_encoded_bytes().starts_with(b"-")) =>
        {
            let Some(before) = resolve_commit(before)? else {
                return Ok(None);
            };
            let Some(after) = resolve_commit(after)? else {
                return Ok(None);
            };
            vec![
                OsString::from("--open-local-range"),
                before.into(),
                after.into(),
            ]
        }
        _ => return Ok(None),
    };
    let generation = fs::read_to_string(profile.join("current")).map_err(|error| {
        io::Error::new(error.kind(), format!("could not read the local Glassbox build: {error}. Run npm run dev:rebuild or npm run prod:rebuild from Glassbox's clients/web directory"))
    })?;
    let generation = generation.trim();
    if !generation.strip_prefix("build-").is_some_and(|suffix| {
        suffix.len() == 6 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric())
    }) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid local Glassbox build marker",
        ));
    }
    let server = profile
        .join(generation)
        .join(format!("glassbox-server{}", env::consts::EXE_SUFFIX));
    Command::new(&server)
        .args(launch)
        .status()
        .map(Some)
        .map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("launch {}: {error}", server.display()),
            )
        })
}

fn worktree_root() -> io::Result<Option<String>> {
    let output = match Command::new("git")
        .args(["rev-parse", "--show-toplevel"])
        .output()
    {
        Ok(output) if output.status.success() => output,
        Ok(_) => return Ok(None),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let path = String::from_utf8(output.stdout).map_err(io::Error::other)?;
    let path = path
        .strip_suffix("\r\n")
        .or_else(|| path.strip_suffix('\n'));
    Ok(path.filter(|path| !path.is_empty()).map(str::to_owned))
}

fn resolve_commit(revision: &OsStr) -> io::Result<Option<String>> {
    let mut input = revision.to_os_string();
    input.push("^{commit}");
    let output = Command::new("git")
        .args([
            OsStr::new("rev-parse"),
            OsStr::new("--verify"),
            OsStr::new("--end-of-options"),
            &input,
        ])
        .output()?;
    if !output.status.success() {
        return Ok(None);
    }
    let sha = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    Ok(Some(sha))
}
