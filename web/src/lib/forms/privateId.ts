/**
 * The Sanity dataset is public: anyone can read a document whose _id has no
 * dot, without a token. Ids with a dot are served only to authenticated
 * requests (https://www.sanity.io/docs/content-lake/ids), so every document
 * holding personal data needs one.
 */
import { randomUUID } from "node:crypto";

export function privateDocumentId(type: string, id: string = randomUUID()): string {
  return `private.${type}.${id}`;
}
