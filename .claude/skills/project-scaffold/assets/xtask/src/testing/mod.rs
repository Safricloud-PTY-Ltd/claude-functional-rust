//! Test helpers this crate's tests need in more than one file. Compiled only for tests.
//!
//! One helper per file. `tests/api.rs` mounts the file it needs with `#[path]`, so a helper
//! file names this crate's items only as `crate::<name>` for a name `lib.rs` re-exports: in
//! the unit tests that resolves to the re-export, in `tests/api.rs` to its own `use xtask::`
//! line, and anything else fails to compile there.

mod favourable_answer;
mod metadata_json;

pub(crate) use favourable_answer::favourable_answer;
pub(crate) use metadata_json::metadata_json;
