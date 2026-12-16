// Deliberate violation: decryption is worker-only.
import { open } from "../../packages/crypto/src/decrypt";

export const leaked = open;
