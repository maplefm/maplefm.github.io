// The owner's PUBLIC recovery key (made on the recovery page, Dec 22 2026). Not a secret: it can only seal copies, not
// open them. Changing it means every copy from then on opens with another key: only on the owner's word, and with the
// fingerprint in tests/backup-worker.mjs. Empty: the backup refuses to run and its marker says so.
export const RECOVERY_PUBLIC_KEY = "CFMPUB1-BGeK6VVm6qaiW0ZWI5_O0niI8_2ZfZ61VKnsS0V93QtZS_iUOHcuunAeo3Tws0lIDEY5uBD-kBbp6Vryk7dR4pE";
