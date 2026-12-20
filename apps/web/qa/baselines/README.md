# Visual parity baselines

These twenty 900 px tall screenshots were captured from a temporary source export of upstream `main` commit `a32bd52984b5949a0da6693bab698ec1acde8084`. They cover `/`, `/demo`, `/lab`, `/developers`, and `/docs` at 390, 768, 1024, and 1440 px. The export was built locally with the same Next.js workspace and browser version used by product QA. The reference checkout itself was not changed. The screenshots are covered by the upstream MIT license retained in this repository.

The browser QA compares screenshots captured at matching viewport sizes with a 90 px header exclusion. This excludes the environment-dependent wallet/API availability control; no hosted independent API is configured in the local production build. It does not exclude the page body, which must remain within the pixel-difference tolerance in `qa.cjs`. The Standard/Confidential switch is inside the workspace shell and is tested separately. Baselines contain no deployment or wallet data.
