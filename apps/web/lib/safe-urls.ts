// URLs the API hands us that the browser then sends a file to. The API is trusted, but a bug or a compromised
// response must not send a bank file over plain http or to another host.
import { MOCK_MODE } from "./config";

export class UnsafeUrlError extends Error {
  constructor() {
    super("That upload address is not safe.");
    this.name = "UnsafeUrlError";
  }
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** Local MinIO (`pnpm dev:live`) is plain http on the loopback interface. Never in a production bundle. */
const isLoopbackHttp = (url: URL): boolean =>
  process.env.NODE_ENV !== "production" &&
  url.protocol === "http:" &&
  (url.hostname === "localhost" || url.hostname === "127.0.0.1");

/** The presigned upload URL: https, except in mock mode and for loopback http in development (WP-32). */
export function uploadUrl(url: string): string {
  const parsed = parse(url);
  if (
    parsed &&
    (parsed.protocol === "https:" ||
      (MOCK_MODE && /^https?:$/.test(parsed.protocol)) ||
      isLoopbackHttp(parsed))
  ) {
    return parsed.toString();
  }
  throw new UnsafeUrlError();
}

export const CONNECT_REFUSED = "We couldn’t start the connection. Nothing was connected. Try again.";
