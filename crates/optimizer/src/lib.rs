//! Clearing optimizer: exact lexicographic optimisation of discharge over an eligible
//! snapshot, via an exact integer min-cost circulation with independent certificates.
//!
//! Normative format: `docs/spec/CERTIFICATE_FORMAT.md`. All money is integers; there is no
//! floating point anywhere in this crate.

pub mod canon;
pub mod certificate;
pub mod ffi;
pub mod mcf;
pub mod model;
pub mod network;
pub mod solve;

pub use model::{Edge, Party, Snapshot, SolveError};
pub use solve::{solve, SolveLimits, SolveResult};
