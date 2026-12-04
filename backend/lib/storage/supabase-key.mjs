/**
 * sb_secret_ and sb_publishable_ keys are not JWTs.
 * @supabase/supabase-js 2.93 sends the key as `Authorization: Bearer <key>`
 * whenever there is no user session. The API gateway rejects that bearer for
 * the new key format. Those keys belong only in the `apikey` header.
 * Legacy service_role JWTs still need the Bearer header.
 */

export function isNonJwtSupabaseKey(key) {
  return key.startsWith("sb_secret_") || key.startsWith("sb_publishable_");
}

export function createSupabaseFetch(key) {
  return async (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (headers.get("Authorization") === `Bearer ${key}` && isNonJwtSupabaseKey(key)) {
      headers.delete("Authorization");
    }
    const request = { ...init, headers, cache: "no-store" };
    return fetch(input, request);
  };
}
