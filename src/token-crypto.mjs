// Same AES-GCM envelope as the existing backend: iv.tag.ciphertext.
// Web Crypto keeps this module usable in Workers and local Node tests.
const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const base64 = (value) => btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function importKey(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Mail token encryption is not configured.');
  return crypto.subtle.importKey('raw', Uint8Array.from(value.match(/../g), (v) => parseInt(v, 16)),
    'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptTokens(value, owner, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const result = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv,
    additionalData: new TextEncoder().encode(owner), tagLength: 128 }, await importKey(secret),
    new TextEncoder().encode(JSON.stringify(value))));
  return [iv, result.slice(-16), result.slice(0, -16)].map(base64).join('.');
}
export async function decryptTokens(value, owner, secret) {
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('Invalid encrypted token.');
  const [iv, tag, data] = parts.map(bytes);
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid encrypted token.');
  const result = await crypto.subtle.decrypt({ name: 'AES-GCM', iv,
    additionalData: new TextEncoder().encode(owner), tagLength: 128 }, await importKey(secret),
    new Uint8Array([...data, ...tag]));
  return JSON.parse(new TextDecoder().decode(result));
}
