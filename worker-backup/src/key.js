// The owner's PUBLIC recovery key (made on the recovery page, Dec 23 2026). Not a secret: it can only seal copies, not open
// them. Changing it means every copy from then on opens with another key: only on the owner's word, and with the
// fingerprint in tests/backup-worker.mjs. Empty: the backup refuses to run and its marker says so.
// Copies whose manifest says key 5cd6d0b51ae5780a are locked to the one before it (Dec 22 2026).
export const RECOVERY_PUBLIC_KEY = "CFMPUB1-BJgDBQun26tkevWas9r74Wc3qXpn4oi3MFS5V0B_Ipe0_XVdJWff1B7j_1a9AEnRjzqmjLsVipizaK9-LAXV7VA";
