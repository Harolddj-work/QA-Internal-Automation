import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function responseKey(secret: string): Buffer {
    return createHash("sha256").update("QA workbench challenge response v1\0").update(secret).digest();
}

export function sealResponse(value: string, secret: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", responseKey(secret), iv);
    cipher.setAAD(Buffer.from(context));
    const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64url");
}

export function openResponse(value: string, secret: string, context: string): string {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.length < 28) throw new Error("Invalid challenge response.");
    const cipher = createDecipheriv("aes-256-gcm", responseKey(secret), bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
}
