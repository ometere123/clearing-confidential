# Third-party notices

Clearing's original code is MIT-licensed (`LICENSE`). Dependencies keep their own licenses; the production dependency tree (checked with `pnpm licenses list --prod` and `cargo metadata`) is MIT, Apache-2.0, ISC, BSD-2/3-Clause, Unlicense/Zlib-compatible, with these items needing attribution or special note:

- **geist** (Vercel font): SIL Open Font License 1.1 — bundled font files keep their OFL notice.
- **caniuse-lite**: CC-BY-4.0 (build-time browser data, not shipped in the browser bundle).
- **@img/sharp-libvips-***: LGPL-3.0-or-later, an optional Next.js image-optimizer binary used at build time on Linux; Clearing does not modify or statically link it.
- Soroban SDK, Stellar SDK, Hono, Next.js, React: MIT / Apache-2.0.
- Experimental UltraHonk benchmark only: `@noir-lang/noir_wasm` and `@noir-lang/noir_js` 1.0.0 are MIT OR Apache-2.0; `@aztec/bb.js` 5.3.0 is MIT. The Poseidon package used by the Noir circuit is Apache-2.0 at commit `0880c371e88e583d39515fd3f877538657ac41eb`; its license text is preserved at `experiments/ultrahonk/POSEIDON_LICENSE.txt`. These do not become production dependencies.
- Experimental delayed-disclosure research only: `tlock-js` 0.9.0 is MIT OR Apache-2.0. Its package source is not copied into the product; the pinned dependency is used by `experiments/time-control` to reproduce synthetic drand tlock behavior. Ferveo and Shutter were studied from their papers and public documentation; their source was not copied.
