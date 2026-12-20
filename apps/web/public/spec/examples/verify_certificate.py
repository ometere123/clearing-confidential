"""Verify an optimality certificate via the public API. Usage: python verify_certificate.py  (needs: pip install requests)"""
import json, os, pathlib, requests

API = os.environ.get("CLEARING_CONFIDENTIAL_API_ORIGIN", "http://localhost:8787")
here = pathlib.Path(__file__).parent
snapshot = json.loads((here / "flagship-snapshot.json").read_text())
result = json.loads((here / "flagship-result.json").read_text())

r = requests.post(f"{API}/v1/verify", json={"kind": "certificate", "snapshot": snapshot, "result": result}, timeout=30)
r.raise_for_status()
verdict = r.json()["verdict"]
print("verified:", verdict["verified"])
assert verdict["verified"], "certificate rejected"

# a tampered result must be rejected
result["D"] = str(int(result["D"]) + 1)
bad = requests.post(f"{API}/v1/verify", json={"kind": "certificate", "snapshot": snapshot, "result": result}, timeout=30).json()["verdict"]
print("tampered result verified:", bad["verified"])
assert not bad["verified"]
