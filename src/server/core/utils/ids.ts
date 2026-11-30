import { DRAFT_ID_LENGTH, INTERNAL_ID_LENGTH } from "../../config/constants";
import { randomString } from "./crypto";

const DRAFT_ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const INTERNAL_ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Public draft ID: 12 lowercase alphanumerics (same format as postplan@0.0.6). */
export function newDraftId(): string {
  return randomString(DRAFT_ID_ALPHABET, DRAFT_ID_LENGTH);
}

/** Internal row ID for versions, API keys, and events. */
export function newInternalId(): string {
  return randomString(INTERNAL_ID_ALPHABET, INTERNAL_ID_LENGTH);
}
