const crypto = require("node:crypto");

function encryptionKey() {
  const value = process.env.APP_ENCRYPTION_KEY || "";
  if (value.length < 32) {
    const error = new Error("Encrypted Garmin storage isn’t configured. Add a random APP_ENCRYPTION_KEY with at least 32 characters in Vercel.");
    error.statusCode = 503;
    throw error;
  }
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

function encryptSecret(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plainText), "utf8"), cipher.final()]);
  return { version: 1, iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), data: ciphertext.toString("base64url") };
}

function decryptSecret(value) {
  if (!value || value.version !== 1 || !value.iv || !value.tag || !value.data) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(value.iv, "base64url"));
    decipher.setAuthTag(Buffer.from(value.tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(value.data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    const error = new Error("The saved Garmin key couldn’t be decrypted. Check that APP_ENCRYPTION_KEY has not changed.");
    error.statusCode = 503;
    throw error;
  }
}

module.exports = { encryptSecret, decryptSecret };

