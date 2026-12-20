//! JSON-in/JSON-out entry points: used by the CLI binary and by a dependency-free WASM ABI.
use crate::model::Snapshot;
use crate::solve::{solve, SolveLimits};

pub fn solve_json(input: &str) -> String {
    let out = match serde_json::from_str::<Snapshot>(input) {
        Err(e) => {
            serde_json::json!({"error": {"code": "INVALID_SNAPSHOT", "message": e.to_string()}})
        }
        Ok(s) => match solve(&s, &SolveLimits::default()) {
            Ok(r) => serde_json::to_value(r).unwrap(),
            Err(e) => {
                serde_json::json!({"error": {"code": "INVALID_SNAPSHOT", "message": e.to_string()}})
            }
        },
    };
    serde_json::to_string(&out).unwrap()
}

// ---- Minimal C ABI for WASM hosts (Workers, browsers, Node) without wasm-bindgen ----
// Host protocol: call `clearing_alloc(len)` -> ptr, write UTF-8 JSON, call `clearing_solve(ptr,len)`
// -> out_ptr, read `clearing_result_len()` bytes at out_ptr, then `clearing_free(ptr,len)`.
#[cfg(target_arch = "wasm32")]
mod wasm_abi {
    use super::solve_json;
    use std::sync::atomic::{AtomicUsize, Ordering};
    static LAST_LEN: AtomicUsize = AtomicUsize::new(0);

    #[no_mangle]
    pub extern "C" fn clearing_alloc(len: usize) -> *mut u8 {
        let mut v: Vec<u8> = Vec::with_capacity(len);
        let p = v.as_mut_ptr();
        std::mem::forget(v);
        p
    }
    #[no_mangle]
    pub unsafe extern "C" fn clearing_free(ptr: *mut u8, cap: usize) {
        drop(Vec::from_raw_parts(ptr, 0, cap));
    }
    #[no_mangle]
    pub unsafe extern "C" fn clearing_solve(ptr: *const u8, len: usize) -> *mut u8 {
        let input = std::slice::from_raw_parts(ptr, len);
        let out = match std::str::from_utf8(input) {
            Ok(s) => solve_json(s),
            Err(_) => {
                "{\"error\":{\"code\":\"INVALID_SNAPSHOT\",\"message\":\"not utf-8\"}}".to_string()
            }
        };
        let mut b = out.into_bytes().into_boxed_slice();
        LAST_LEN.store(b.len(), Ordering::SeqCst);
        let p = b.as_mut_ptr();
        std::mem::forget(b);
        p
    }
    #[no_mangle]
    pub extern "C" fn clearing_result_len() -> usize {
        LAST_LEN.load(Ordering::SeqCst)
    }
}
