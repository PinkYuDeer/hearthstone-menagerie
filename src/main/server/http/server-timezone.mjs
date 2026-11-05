import { BUSINESS_TIME_ZONE } from "#server/engine/business-time.mjs";

// Run before the server's other imports. Set the process default explicitly;
// the host timezone (or an inherited TZ) must not choose business calendar days.
// ISO UTC timestamps and elapsed-time calculations keep their original instant.
process.env.TZ = BUSINESS_TIME_ZONE;
