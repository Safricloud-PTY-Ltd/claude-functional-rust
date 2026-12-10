//! A proptest strategy for text shaped like `cargo metadata` output, wrong types mixed in.

use proptest::collection::{btree_map, vec};
use proptest::prelude::*;
use serde_json::Value;

/// Draws JSON text shaped like `cargo metadata --format-version 1 --no-deps` output, with
/// fields missing or of the wrong type often enough that every branch of a reader is reached.
///
/// # Returns
/// The text of an object whose `packages` is absent, an array of up to three package objects,
/// or any JSON value. A package object's `name`, `metadata` and `dependencies` are each
/// absent, of the shape `parse_metadata` reads, or any JSON value; `metadata` when shaped is
/// `{"standards": {"kind": ..}}`, each level varying the same way, `kind` being a recognised
/// kind or another string. `dependencies` when shaped is an array of up to three dependency
/// objects, whose `name` and `kind` vary the same way, `kind` shaped as `null`, `"dev"` or
/// `"build"`. Arrays may be empty. Every draw is valid JSON.
///
/// # Remarks
/// Any JSON value nests at most three levels deep, so a draw stays small.
pub(crate) fn metadata_json() -> BoxedStrategy<String> {
    let packages = vec(package(), 0..4).prop_map(Value::Array).boxed();
    object(vec![("packages", field(packages))])
        .prop_map(|root| root.to_string())
        .boxed()
}

/// A package object as `metadata_json` describes it.
fn package() -> BoxedStrategy<Value> {
    let kind = prop_oneof![
        prop::sample::select(vec!["core", "adapter", "app", "tool"]).prop_map(Value::from),
        ".{0,6}".prop_map(Value::String),
    ]
    .boxed();
    let standards = object(vec![("kind", field(kind))]);
    let metadata = object(vec![("standards", field(standards))]);
    let dependencies = vec(dependency(), 0..4).prop_map(Value::Array).boxed();
    object(vec![
        ("name", field(".{0,8}".prop_map(Value::String).boxed())),
        ("metadata", field(metadata)),
        ("dependencies", field(dependencies)),
    ])
}

/// A dependency object as `metadata_json` describes it.
fn dependency() -> BoxedStrategy<Value> {
    let kind = prop::sample::select(vec![Value::Null, Value::from("dev"), Value::from("build")]);
    object(vec![
        ("name", field(".{0,8}".prop_map(Value::String).boxed())),
        ("kind", field(kind.boxed())),
    ])
}

/// A field's value: absent (`None`), drawn from `shaped`, or any JSON value, `shaped` being
/// drawn most often.
fn field(shaped: BoxedStrategy<Value>) -> BoxedStrategy<Option<Value>> {
    prop_oneof![
        1 => Just(None),
        4 => shaped.prop_map(Some),
        1 => any_json().prop_map(Some),
    ]
    .boxed()
}

/// A JSON object holding each named field whose drawn value is present, in the order given.
fn object(fields: Vec<(&'static str, BoxedStrategy<Option<Value>>)>) -> BoxedStrategy<Value> {
    fields
        .into_iter()
        .map(|(name, value)| value.prop_map(move |drawn| (name, drawn)).boxed())
        .collect::<Vec<_>>()
        .prop_map(|drawn| {
            Value::Object(
                drawn
                    .into_iter()
                    .filter_map(|(name, value)| value.map(|value| (name.to_owned(), value)))
                    .collect(),
            )
        })
        .boxed()
}

/// Any JSON value without floating-point numbers, nested at most three levels deep.
fn any_json() -> BoxedStrategy<Value> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::Bool),
        any::<i64>().prop_map(Value::from),
        ".{0,6}".prop_map(Value::String),
    ];
    leaf.prop_recursive(3, 16, 4, |inner| {
        prop_oneof![
            vec(inner.clone(), 0..4).prop_map(Value::Array),
            btree_map(".{0,4}", inner, 0..4)
                .prop_map(|entries| Value::Object(entries.into_iter().collect())),
        ]
    })
    .boxed()
}
