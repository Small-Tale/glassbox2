//! Launch the installed web build for a plain pair of Git revisions (GB2-EVPW1F).

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
use std::path::PathBuf;
use std::process::{Command, ExitStatus};

pub fn open(args: &[OsString]) -> io::Result<Option<ExitStatus>> {
    let [before, after] = args else {
        return Ok(None);
    };
    if [before, after]
        .iter()
        .any(|arg| arg.as_encoded_bytes().starts_with(b"-"))
        || env::var_os("GLASSBOX_DIFFTOOL_CLIENT").is_some()
    {
        return Ok(None);
    }
    let Some(profile) = env::var_os("GLASSBOX_LOCAL_PROFILE")
        .or_else(|| option_env!("GLASSBOX_LOCAL_PROFILE").map(OsString::from))
        .map(PathBuf::from)
    else {
        return Ok(None);
    };
    let Some(before) = resolve_commit(before)? else {
        return Ok(None);
    };
    let Some(after) = resolve_commit(after)? else {
        return Ok(None);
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
        .arg("--open-local-range")
        .args([before, after])
        .status()
        .map(Some)
        .map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("launch {}: {error}", server.display()),
            )
        })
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
