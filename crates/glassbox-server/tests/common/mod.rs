//! GB2-NCTNQJ: in-process host tests keep every store out of the developer's home.
//!
//! The host reads its store locations from the environment on each request, so the in-process suites
//! point them at one temporary folder for the whole test binary. Cargo `[env]` cannot do this: it would
//! also redirect the documented `cargo run -p glassbox-server` away from the person's real settings.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// The variables naming each store the host writes to.
pub const STORE_VARIABLES: [&str; 3] = [
    "GLASSBOX_SETTINGS_DIRECTORY",
    "GLASSBOX_FEEDBACK_DIRECTORY",
    "GLASSBOX_ANALYSIS_CACHE_DIRECTORY",
];

/// Points every store at this binary's temporary home and returns it. Call before starting a host.
pub fn isolated_home() -> &'static Path {
    static HOME: OnceLock<PathBuf> = OnceLock::new();
    HOME.get_or_init(|| {
        let home = tempfile::Builder::new()
            .prefix("glassbox-test-home-")
            .tempdir()
            .expect("create the isolated test home")
            .keep();
        for variable in STORE_VARIABLES {
            // SAFETY: this runs once, inside `OnceLock` initialization, before any test in this binary
            // starts a host or reads these variables; every caller blocks until it finishes.
            unsafe { std::env::set_var(variable, home.join(variable.to_ascii_lowercase())) };
        }
        home
    })
}
