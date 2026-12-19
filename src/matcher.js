/**
 * Compile an Express-style path pattern (e.g. "/api/users/:id/posts/:postId")
 * into a RegExp and list of parameter names.
 */
export function compilePath(pattern) {
  const paramNames = [];
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\/\*$/, () => {
      paramNames.push("*");
      return "(?:/(.*))?";
    })
    .replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_m, name) => {
      paramNames.push(name);
      return "([^/]+)";
    });

  return {
    regex: new RegExp(`^${escaped}$`),
    paramNames,
  };
}

/**
 * Match an incoming request against a route definition.
 * Returns extracted `{ params }` or `null`.
 */
export function matchRoute(route, method, pathname, queryObj, reqHeaders = {}) {
  const routeMethod = (route.method || "GET").toUpperCase();
  if (routeMethod !== "*" && routeMethod !== method.toUpperCase()) {
    return null;
  }

  const compiled = route._compiled || (route._compiled = compilePath(route.path));
  const m = compiled.regex.exec(pathname);
  if (!m) return null;

  const params = {};
  for (let i = 0; i < compiled.paramNames.length; i++) {
    params[compiled.paramNames[i]] = decodeURIComponent(m[i + 1] ?? "");
  }

  if (route.query && typeof route.query === "object") {
    for (const [k, expected] of Object.entries(route.query)) {
      if (String(queryObj[k] ?? "") !== String(expected)) {
        return null;
      }
    }
  }

  if (route.matchHeaders && typeof route.matchHeaders === "object") {
    for (const [k, expected] of Object.entries(route.matchHeaders)) {
      const actual = reqHeaders[k.toLowerCase()];
      if (String(actual ?? "") !== String(expected)) {
        return null;
      }
    }
  }

  return { params };
}

/**
 * Recursively interpolate `{{params.x}}`, `{{query.x}}`, `{{body.x}}`
 * placeholders inside strings, arrays, or plain objects.
 */
export function interpolate(value, ctx) {
  if (typeof value === "string") {
    return value.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, path) => {
      const resolved = getPath(ctx, path);
      return resolved === undefined || resolved === null ? "" : String(resolved);
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolate(item, ctx));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = interpolate(v, ctx);
    }
    return out;
  }
  return value;
}

function getPath(obj, dotPath) {
  let cur = obj;
  for (const part of dotPath.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") {
      return undefined;
    }
    cur = cur[part];
  }
  return cur;
}
