import { createHash } from "node:crypto";

const hashLength = 8;

export const hashSource = (source: string): string =>
  createHash("sha256").update(source).digest("hex").slice(0, hashLength);
