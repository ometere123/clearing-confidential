// Use the pinned Playwright browser in CI, or an explicitly configured system
// browser for local verification where Playwright's browser cache is unavailable.
async function launchBrowser(chromium, options = {}) {
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH;
  const proxyEnv = process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy;
  let proxy;
  if (proxyEnv) {
    const u = new URL(proxyEnv);
    proxy = {
      server: `${u.protocol}//${u.host}`,
      ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
      ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
      bypass: [...new Set([
        "localhost", "127.0.0.1", "::1",
        ...(process.env.NO_PROXY || process.env.no_proxy || "").split(",").map((v) => v.trim()).filter(Boolean),
      ])].join(","),
    };
  }
  return chromium.launch({
    ...options,
    ...(proxy ? { proxy } : {}),
    ...(executablePath ? {
      executablePath,
      args: [...(options.args ?? []), "--no-sandbox", "--disable-dev-shm-usage"],
    } : {}),
  });
}

module.exports = { launchBrowser };
