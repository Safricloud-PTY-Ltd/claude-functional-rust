//! Contract tests for `check_steps`.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use super::check_steps;
use crate::types::{CommandLine, Expectation, Step};

#[test]
fn returns_nine_steps() {
    assert_eq!(check_steps().len(), 9);
}

#[test]
fn returns_the_nine_gate_names_in_order() {
    let names: Vec<String> = check_steps().into_iter().map(|step| step.name).collect();
    assert_eq!(
        names,
        [
            "fmt",
            "clippy",
            "test",
            "doctest",
            "deny",
            "machete",
            "no-stubs",
            "purity",
            "no-matches-macro",
        ]
        .map(String::from)
        .to_vec()
    );
}

#[test]
fn runs_cargo_for_every_step_except_machete_and_the_two_searches() {
    let programs: Vec<String> = check_steps()
        .into_iter()
        .map(|step| step.command_line.program)
        .collect();
    assert_eq!(
        programs,
        [
            "cargo",
            "cargo",
            "cargo",
            "cargo",
            "cargo",
            "cargo-machete",
            "git",
            "cargo",
            "git",
        ]
        .map(String::from)
        .to_vec()
    );
}

#[test]
fn first_step_checks_formatting_across_the_workspace() {
    assert_eq!(
        check_steps()[0],
        Step {
            name: "fmt".to_owned(),
            command_line: CommandLine {
                program: "cargo".to_owned(),
                args: ["fmt", "--all", "--check"].map(String::from).to_vec(),
            },
            expectation: Expectation::ExitZero,
        }
    );
}

#[test]
fn second_step_runs_clippy_over_all_targets_denying_warnings() {
    assert_eq!(
        check_steps()[1],
        Step {
            name: "clippy".to_owned(),
            command_line: CommandLine {
                program: "cargo".to_owned(),
                args: [
                    "clippy",
                    "--workspace",
                    "--all-targets",
                    "--",
                    "-D",
                    "warnings",
                ]
                .map(String::from)
                .to_vec(),
            },
            expectation: Expectation::ExitZero,
        }
    );
}

#[test]
fn third_step_runs_only_the_normal_suite_with_nextest_whatever_the_config_says() {
    assert_eq!(
        check_steps()[2],
        Step {
            name: "test".to_owned(),
            command_line: CommandLine {
                program: "cargo".to_owned(),
                args: [
                    "nextest",
                    "run",
                    "--workspace",
                    "--no-tests=pass",
                    "--ignore-default-filter",
                    "-E",
                    NORMAL_SUITE,
                ]
                .map(String::from)
                .to_vec(),
            },
            expectation: Expectation::ExitZero,
        }
    );
}

#[test]
fn third_step_filter_equals_the_default_profile_filter_in_the_nextest_config() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.config/nextest.toml");
    let config = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", path.display()));
    let step = &check_steps()[2];

    assert_eq!(
        default_profile_filter(&config).as_deref(),
        step.command_line.args.last().map(String::as_str),
        "step 3's filter and [profile.default] default-filter in {} have drifted apart",
        path.display()
    );
}

#[test]
fn reads_the_default_profile_filter_and_not_another_profiles() {
    let config = concat!(
        "[profile.slow]\n",
        "default-filter = \"test(/slow/)\"\n",
        "\n",
        "[profile.default]\n",
        "fail-fast = false\n",
        "default-filter = \"not test(/slow/)\"\n",
        "\n",
        "[profile.ci]\n",
        "default-filter = \"all()\"\n",
    );
    assert_eq!(
        default_profile_filter(config).as_deref(),
        Some("not test(/slow/)")
    );
    assert_eq!(default_profile_filter("[profile.default]\n"), None);
}

/// The normal suite's filter set, as code-standards' Tests section names the suites.
const NORMAL_SUITE: &str = "not (test(/(^|::)(slow|perf)_tests::/) | (kind(test) & binary(/_(slow|perf)$|^xtask$/) & not binary(=xtask)))";

/// The value of `default-filter` in the `[profile.default]` table of a nextest config, or
/// `None` when that table has no such key. Reads a one-line basic string with no escapes,
/// which is how the scaffold writes it; anything else is `None`, so the drift test fails
/// rather than compares a half-read value.
fn default_profile_filter(config: &str) -> Option<String> {
    let mut in_default = false;
    config.lines().map(str::trim).find_map(|line| {
        if line.starts_with('[') {
            in_default = line == "[profile.default]";
            return None;
        }
        let value = line.strip_prefix("default-filter")?.trim_start();
        let quoted = value.strip_prefix('=')?.trim();
        let inner = quoted.strip_prefix('"')?.strip_suffix('"')?;
        (in_default && !inner.contains(['"', '\\'])).then(|| inner.to_owned())
    })
}

#[test]
fn fourth_step_runs_the_workspace_doctests() {
    assert_eq!(
        check_steps()[3],
        Step {
            name: "doctest".to_owned(),
            command_line: CommandLine {
                program: "cargo".to_owned(),
                args: ["test", "--workspace", "--doc"].map(String::from).to_vec(),
            },
            expectation: Expectation::ExitZero,
        }
    );
}

#[test]
fn fifth_step_checks_licences_and_advisories_with_deny() {
    assert_eq!(
        check_steps()[4],
        Step {
            name: "deny".to_owned(),
            command_line: CommandLine {
                program: "cargo".to_owned(),
                args: ["deny", "check"].map(String::from).to_vec(),
            },
            expectation: Expectation::ExitZero,
        }
    );
}

#[test]
fn sixth_step_starts_the_cargo_machete_binary_with_no_arguments() {
    assert_eq!(
        check_steps()[5],
        Step {
            name: "machete".to_owned(),
            command_line: CommandLine {
                program: "cargo-machete".to_owned(),
                args: Vec::new(),
            },
            expectation: Expectation::ExitZero,
        }
    );
}

#[test]
fn seventh_step_greps_tracked_and_untracked_rust_files_outside_shared_for_a_stub_body() {
    let pattern = "^[[:space:]]*stub!\\(";
    assert_eq!(pattern.chars().count(), 20);
    assert_eq!(
        check_steps()[6],
        Step {
            name: "no-stubs".to_owned(),
            command_line: CommandLine {
                program: "git".to_owned(),
                args: [
                    "grep",
                    "--untracked",
                    "--no-recurse-submodules",
                    "-n",
                    "-E",
                    pattern,
                    "--",
                    "*.rs",
                    ":!crates/shared",
                    ":!.claude",
                ]
                .map(String::from)
                .to_vec(),
            },
            expectation: Expectation::NoMatches,
        }
    );
}

#[test]
fn eighth_step_reads_workspace_metadata_to_judge_core_purity() {
    assert_eq!(
        check_steps()[7],
        Step {
            name: "purity".to_owned(),
            command_line: CommandLine {
                program: "cargo".to_owned(),
                args: ["metadata", "--format-version", "1", "--no-deps"]
                    .map(String::from)
                    .to_vec(),
            },
            expectation: Expectation::PureCoreCrates,
        }
    );
}

#[test]
fn ninth_step_greps_non_test_rust_files_for_a_matches_macro_call_outside_a_comment() {
    let call = "(^|[^[:alnum:]_])matches[[:space:]]*!";
    let comment = "^[[:space:]]*//";
    assert_eq!(
        check_steps()[8],
        Step {
            name: "no-matches-macro".to_owned(),
            command_line: CommandLine {
                program: "git".to_owned(),
                args: [
                    "grep",
                    "--untracked",
                    "--no-recurse-submodules",
                    "-n",
                    "-E",
                    "-e",
                    call,
                    "--and",
                    "--not",
                    "-e",
                    comment,
                    "--",
                    "*.rs",
                    ":!*_tests.rs",
                    ":!*/tests/*",
                    ":!tests/*",
                    ":!.claude",
                ]
                .map(String::from)
                .to_vec(),
            },
            expectation: Expectation::NoMatches,
        }
    );
}

#[test]
fn step_names_are_unique() {
    let steps = check_steps();
    let names: BTreeSet<String> = steps.iter().map(|step| step.name.clone()).collect();
    assert_eq!(names.len(), steps.len());
}

#[test]
fn returns_an_equal_value_on_two_calls() {
    assert_eq!(check_steps(), check_steps());
}
