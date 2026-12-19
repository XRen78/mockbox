import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Compute a deterministic, filesystem-safe fixture filename for a request.
 */
export function fixtureKey(method, pathname, search = "") {
  const safePath = pathname
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .slice(0, 60) || "root";

  const hash = crypto
    .createHash("sha256")
    .update(`${method.toUpperCase()} ${pathname}${search}`)
    .digest("hex")
    .slice(0, 10);

  return `${method.toUpperCase()}_${safePath}_${hash}.json`;
}

export function saveFixture(dir, method, pathname, search, fixture) {
  fs.mkdirSync(dir, { recursive: true });
  const filename = fixtureKey(method, pathname, search);
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, JSON.stringify(fixture, null, 2) + "\n", "utf8");
  return fullPath;
}

export function loadFixture(dir, method, pathname, search) {
  const filename = fixtureKey(method, pathname, search);
  const fullPath = path.join(dir, filename);
  if (!fs.existsSync(fullPath)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}
