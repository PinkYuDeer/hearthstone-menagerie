export const DEFAULT_INGEST_BODY_BYTES = 4 * 1024 * 1024;
export const MAX_INGEST_BODY_BYTES = 16 * 1024 * 1024;
// Resolution relays both the saved capture context and the current status,
// each bounded by the gateway, plus the trusted device/account envelope.
export const MAX_INGEST_RESOLVE_BYTES = 2 * MAX_INGEST_BODY_BYTES + 64 * 1024;
