//! A step's answer from a clean workspace. Mounted by `tests/api.rs` too, so it names only
//! what `lib.rs` re-exports, as `crate::<name>`.

use crate::{Captured, Expectation, Step};

/// Answers one step the way a clean workspace would.
///
/// # Parameters
/// - `step`: the step to answer. Only its `expectation` is read.
/// - `metadata`: what the purity step prints on standard output. May be anything; the other
///   steps ignore it.
///
/// # Returns
/// The exit code the step's expectation calls a pass (1 for `NoMatches`, 0 otherwise),
/// `metadata` on standard output for `PureCoreCrates` and nothing for the others, and nothing
/// on standard error.
#[must_use]
pub(crate) fn favourable_answer(step: &Step, metadata: &str) -> Captured {
    let (exit_code, stdout) = match step.expectation {
        Expectation::ExitZero => (0, ""),
        Expectation::NoMatches => (1, ""),
        Expectation::PureCoreCrates => (0, metadata),
    };
    Captured {
        exit_code: Some(exit_code),
        stdout: stdout.to_owned(),
        stderr: String::new(),
    }
}
