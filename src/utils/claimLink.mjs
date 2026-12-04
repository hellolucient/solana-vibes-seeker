/**
 * solanavibes://claim/{id} arrives as the path "claim/{id}".
 * The claim screen is registered as v/:vibeId, which is also the https path.
 */
export function normalizeClaimPath(path) {
  const queryAt = path.indexOf("?");
  const pathname = (queryAt === -1 ? path : path.slice(0, queryAt)).replace(/^\/+/, "");
  const search = queryAt === -1 ? "" : path.slice(queryAt);
  const match = pathname.match(/^claim\/([^/]+)\/?$/);
  if (!match?.[1]) return path;
  return `v/${decodeURIComponent(match[1])}${search}`;
}
