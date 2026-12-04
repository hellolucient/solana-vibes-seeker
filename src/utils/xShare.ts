/** One text parameter, with the link inside it. A separate url param is dropped by the X app. */
export function xShareUrl(message: string): string {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(message)}`;
}
