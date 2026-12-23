# Third-party notices

Clearing's original code is MIT-licensed (`LICENSE`). Dependencies keep their own licenses; the production dependency tree (checked with `pnpm licenses list --prod` and `cargo metadata`) is MIT, Apache-2.0, ISC, BSD-2/3-Clause, Unlicense/Zlib-compatible, with these items needing attribution or special note:

- **geist** (Vercel font): SIL Open Font License 1.1 — bundled font files keep their OFL notice.
- **caniuse-lite**: CC-BY-4.0 (build-time browser data, not shipped in the browser bundle).
- **@img/sharp-libvips-***: LGPL-3.0-or-later, an optional Next.js image-optimizer binary used at build time on Linux; Clearing does not modify or statically link it.
- Soroban SDK, Stellar SDK, Hono, Next.js, React: MIT / Apache-2.0.
- **Private rounds:** `snarkjs` 0.8.1, `circom2` 0.2.23 and `circomlib` 2.0.5 are GPL-3.0. `snarkjs` runs in the browser on the private round page, and circomlib templates are compiled into the committed circuit files, so check the GPL terms before distributing a combined product. `poseidon-lite` 0.3.0 and `@noble/curves` are MIT.
- **Powers of Tau:** the public Hermez file (`powersOfTau28_hez_final_13`), used to build the demo keys and not stored here.
- **Archive only, not used by the product:** `@noir-lang/noir_wasm` and `@noir-lang/noir_js` (MIT OR Apache-2.0), `@aztec/bb.js` (MIT), the Noir Poseidon package (Apache-2.0, text in `archive/experiments/ultrahonk/POSEIDON_LICENSE.txt`) and `tlock-js` (MIT OR Apache-2.0).
