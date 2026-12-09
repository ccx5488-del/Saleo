# Saleo Independent Runtime — Target Architecture

- `client/`: React UI retained from v20.
- `server/`: business actions and Drizzle schema retained as the source of truth.
- `runtime/`: independent HTTP/RPC host to replace Muse action hosting.
- `storage/`: SQLite migrations and local database configuration.
- `sync/`: durable outbox/inbox, idempotency keys, server revision checks, conflict handling.
- `desktop/`: Windows packaging shell.
- `android/`: Capacitor wrapper and native printer/barcode integrations.

Critical invariants:
- All tenant-owned reads/writes resolve `shopId` from a verified session on the server; never trust a client-supplied shop ID.
- Offline writes receive stable UUIDs and are replayed idempotently.
- Never sync a whole local database across tenants; sync only authenticated tenant-scoped changes.
- Hash PINs with a modern password hashing algorithm and migrate existing values before production.
- Do not embed production secrets or a fixed private server URL in the client bundle.
