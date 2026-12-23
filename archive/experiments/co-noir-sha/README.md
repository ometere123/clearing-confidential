# Collaborative SHA-256 compression laboratory

A three-process co-noir v0.7.0 experiment generated and verified an UltraHonk proof for the upstream public synthetic SHA-256 compression fixture. It uses the release's REP3 protocol with `--zk` and a Keccak transcript. A separate `co-noir verify --has-zk` call accepted the proof; changing one public-input byte was rejected. All three processes wrote identical public proof bytes. See `fixtures-v1/result.json` for exact hashes, one-run timing and limits.

All processes, shares and sample TLS keys were on one machine under one administrator. The public upstream test input was split by one process. This is a functional distributed-proving test, not operator privacy, independent custody, malicious security or participant-authenticated input distribution. Current co-snarks source describes REP3 and Shamir as semi-honest; the release should not be represented as malicious-secure. This fixture proves one SHA compression block only; it does not compute the inventory roots or financial relation in `../ultrahonk/inventory-link/`, verify Stellar state or authorize settlement. No memory peak, network traffic or dropout experiment was measured.

The binary release commit `97adcc06afc0d506c2d6aa9f81b2e342fd8108c0` uses Noir 1.0.0-beta.14. The project's current source at `f761f0d8bff8b9f66cc4711c802f293de5ed67e7` targets Noir 1.0.0 and has SHA-compression handling, but the old binary rejected a current 1.0 example artifact while accepting its own release fixture. Hosted run `50697389465` built current source and parsed the bounded inventory relation; a separate distributed-witness attempt remains in progress after a TLS configuration correction. No cross-version compatibility is claimed.

The circuit JSON is copied from TACEO's co-snarks release under the MIT license; `LICENSE-TACEO-MIT` preserves the copyright and license. The release binary, secret shares and public example input are not included in this repository. The proof, public output and verification key are public synthetic artifacts. The CRS files were obtained from the independently pinned co-snarks source checkout and their hashes are in the result; these hashes do not establish ceremony provenance.

## Reproduce

Requirements: Linux x86_64, `curl`, `python3`, `sha256sum`, and the co-noir v0.7.0 release binary plus the exact public G1/G2 CRS files in `result.json`. Download the `co-noir-x86_64-unknown-linux-gnu.tar.gz` asset from the pinned release and verify archive SHA-256 `f93cc4529ab9cba2153a94b8f9746b0d8e686972be267ff42c1c5726e36ad406` before extraction. The required G1 and G2 files can be obtained from the co-snarks source at commit `f761f0d8bff8b9f66cc4711c802f293de5ed67e7` under `co-noir/co-noir-common/src/crs/`; the script checks exact file hashes. Allow sufficient disk, memory and CPU. No commercial data is involved.

Create an owner-only scratch directory **outside** this repository. The script fetches the pinned public synthetic input and example TLS keys, uses localhost only, writes synthetic shares and private logs to a new scratch subdirectory, and leaves them there for inspection. The public example TLS keys provide no deployment security. Never reuse them for a real service.

```sh
CC_CO_NOIR_BIN=/absolute/path/co-noir \
CC_CO_NOIR_G1=/absolute/path/bn254_g1.dat \
CC_CO_NOIR_G2=/absolute/path/bn254_g2.dat \
CC_CO_NOIR_LAB_ROOT=/absolute/path/owner-only-scratch \
  bash experiments/co-noir-sha/reproduce.sh
```

`CC_CO_NOIR_PORT_BASE` optionally selects three consecutive free localhost ports, defaulting to 21010. The script checks the binary, circuit, input and CRS hashes, runs three local witness/proof processes with a five-minute limit, verifies the proof, and checks that a changed public input is rejected. It prints only public proof/key hashes and the scratch path. Synthetic witness shares must not be committed. Its output is preliminary engineering evidence and requires independent review.

Set `CC_CO_NOIR_MERGE_INPUTS=1` to split the public synthetic fixture's two top-level inputs as separate contributions, merge one share of each for every local computing process, and reject a duplicated private contribution before the witness/proof phases. The local partitioning process initially reads both public example values, every share stays under one administrator, and no contributor identity is authenticated. This tests the share-merge interface, not independent custody or operator privacy. A successful run produced the public artifacts under `fixtures-merge-v1`; `result.json` records the one-run 178-second proving time and exact artifact hashes. That copied proof was separately verified with the pinned binary and CRS. Changing the last byte of its correctly sized public input and separately tampering with its proof bytes were both rejected. The older CLI identifies proof file types by extension, so the public verification helper copies the `.bin` fixtures to extensionless owner-only scratch files before checking them.

To recheck the committed public artifacts without any private shares or witness data:

```sh
CC_CO_NOIR_BIN=/absolute/path/co-noir-v0.7.0 \
CC_CO_NOIR_G2=/absolute/path/bn254_g2.dat \
  bash experiments/co-noir-sha/verify-public.sh
```

The helper verifies binary/CRS and fixture hashes, accepts the valid proof, and requires a changed but correctly sized public input and a tampered proof to fail. It needs a temporary directory outside the repository and removes that directory on exit.
