---
title: Optimizer integration
group: Optimizer and proofs
order: 30
summary: Native Rust, WASM, HTTP and the TypeScript verifier.
---
## HTTP

`POST /v1/solve` and `POST /v1/verify` are public and stateless. Limits: ≤ 64 parties and ≤ 256 edges per snapshot.

## Native Rust

The solver lives in the `crates/` workspace. Build and run tests with `cargo test`. The CLI wraps it for local use: `clearing solve snapshot.json`.

## WASM

The same solver is compiled to WebAssembly for in-browser solving in the Judge Lab. The compiled artifact is built from the Rust crate in CI; there is no separately versioned npm package for it yet.

> **Limitation:** No standalone npm WASM package or C ABI is published. Use the HTTP API, CLI, or build from source.

## Verifier

`@clearing-confidential/verifier` exports `verifyResult` (and certificate helpers) in pure TypeScript with no Rust dependency. See [SDK](/developers/sdk) for the exact exports.
