//! One browser host per installed local build (GB2-EVPW1F).

use std::env;
use std::ffi::OsStr;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::net::{Ipv4Addr, SocketAddrV4};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use fs2::FileExt;
use glassbox_server::{LocalHost, browser};

fn lock_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
}

fn build_directory() -> io::Result<PathBuf> {
    env::current_exe()?
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| io::Error::other("Missing Glassbox build directory"))
}

fn is_current(build: &Path) -> io::Result<bool> {
    let profile = build
        .parent()
        .ok_or_else(|| io::Error::other("Missing local build profile"))?;
    let current = fs::read_to_string(profile.join("current"))?;
    Ok(build.file_name() == Some(OsStr::new(current.trim())))
}

fn address(path: &Path) -> Option<SocketAddrV4> {
    let parsed: SocketAddrV4 = fs::read_to_string(path).ok()?.trim().parse().ok()?;
    (*parsed.ip() == Ipv4Addr::LOCALHOST && parsed.port() != 0).then_some(parsed)
}

fn ensure_host(build: &Path) -> io::Result<SocketAddrV4> {
    let startup = lock_file(&build.join("startup.lock"))?;
    startup.lock_exclusive()?;
    if !is_current(build)? {
        return Err(io::Error::other(
            "Glassbox was rebuilt during launch. Run the command again.",
        ));
    }
    let state = build.join("address");
    let running = lock_file(&build.join("host.lock"))?;
    let mut command = Command::new(env::current_exe()?);
    let mut child = match running.try_lock_exclusive() {
        Ok(()) => {
            match fs::remove_file(&state) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
            drop(running);
            let log = File::create(build.join("server.log"))?;
            command
                .arg("--serve-local-build")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(log);
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                command.process_group(0);
            }
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                const DETACHED_PROCESS: u32 = 0x0000_0008;
                command.creation_flags(DETACHED_PROCESS);
            }
            Some(command.spawn()?)
        }
        Err(error) if error.raw_os_error() == fs2::lock_contended_error().raw_os_error() => None,
        Err(error) => return Err(error),
    };

    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(address) = address(&state) {
            return Ok(address);
        }
        if let Some(process) = &mut child {
            if let Some(status) = process.try_wait()? {
                let log = fs::read_to_string(build.join("server.log")).unwrap_or_default();
                return Err(io::Error::other(format!(
                    "Glassbox host exited ({status}). {}",
                    log.trim()
                )));
            }
        }
        if Instant::now() >= deadline {
            if let Some(mut process) = child {
                let _ = process.kill();
                let _ = process.wait();
            }
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "Glassbox host did not report readiness",
            ));
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

pub async fn serve() -> io::Result<()> {
    let build = build_directory()?;
    let running = lock_file(&build.join("host.lock"))?;
    running.try_lock_exclusive()?;
    if !is_current(&build)? {
        return Err(io::Error::other("Glassbox build is no longer current"));
    }
    let host = LocalHost::start(Some(&build.join("web"))).await?;
    let temporary = build.join("address.new");
    fs::write(&temporary, host.address().to_string())?;
    fs::rename(temporary, build.join("address"))?;
    let mut check = tokio::time::interval(Duration::from_secs(1));
    loop {
        check.tick().await;
        if !is_current(&build).unwrap_or(false) {
            return host.stop().await;
        }
    }
}

pub fn open_workbench() -> io::Result<()> {
    open_path("/")
}

pub fn open_unstaged(directory: &OsStr) -> io::Result<()> {
    let directory = directory
        .to_str()
        .ok_or_else(|| io::Error::other("Git directory is not valid UTF-8"))?;
    let query = form_urlencoded::Serializer::new(String::new())
        .append_pair("open", "unstaged")
        .append_pair("directory", directory)
        .finish();
    open_path(&format!("/?{query}"))
}

pub fn open_range(before: &OsStr, after: &OsStr) -> io::Result<()> {
    let directory = env::current_dir()?;
    let directory = directory
        .to_str()
        .ok_or_else(|| io::Error::other("Git directory is not valid UTF-8"))?;
    let commit = |revision: &OsStr| {
        revision
            .to_str()
            .filter(|sha| {
                matches!(sha.len(), 40 | 64) && sha.bytes().all(|byte| byte.is_ascii_hexdigit())
            })
            .map(str::to_owned)
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "Expected a full Git commit hash",
                )
            })
    };
    let query = form_urlencoded::Serializer::new(String::new())
        .append_pair("open", "range")
        .append_pair("directory", directory)
        .append_pair("before", &commit(before)?)
        .append_pair("after", &commit(after)?)
        .finish();
    open_path(&format!("/?{query}"))
}

fn open_path(path: &str) -> io::Result<()> {
    let address = ensure_host(&build_directory()?)?;
    let url = format!("http://{address}{path}");
    println!("{url}");
    browser::open_in_browser(&url)
}
