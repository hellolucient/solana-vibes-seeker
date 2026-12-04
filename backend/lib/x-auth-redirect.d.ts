export function getAuthorizeUrl(oauthToken: string): string;
export function sanitizeReturnTo(returnTo: string | null, requestOrigin: string): string;
export function withParams(returnTo: string, params: Record<string, string>): string;
export function authErrorReturn(returnTo: string, message: string): string;
export function xAppIntentUrl(authorizeUrl: string): string;
export function vibeAppIntentUrl(vibeId: string): string;
export function authChooserHtml(options: {
  authorizeUrl: string;
  tryXApp: boolean;
  safariHint?: boolean;
}): string;
