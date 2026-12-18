// Chiffrement des données du tableau de bord (AES-GCM, clé dérivée du mot de passe par PBKDF2).
// La page publiée en ligne ne contient que la version chiffrée : sans le mot de passe, rien n'est lisible.
// Le même algorithme est utilisé dans tableau-de-bord/index.html pour déchiffrer.

const ITERATIONS = 250_000;
const b64 = (u8) => Buffer.from(u8).toString('base64');

async function cle(motDePasse, sel, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(motDePasse), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sel, iterations, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function chiffrer(texte, motDePasse) {
  if (!motDePasse || motDePasse.length < 8) throw new Error('Mot de passe du tableau de bord manquant ou trop court');
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await cle(motDePasse, sel, ITERATIONS);
  const donnees = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(texte)));
  return { v: 1, iterations: ITERATIONS, sel: b64(sel), iv: b64(iv), donnees: b64(donnees) };
}

export async function dechiffrer(paquet, motDePasse) {
  const u8 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
  const k = await cle(motDePasse, u8(paquet.sel), paquet.iterations);
  const clair = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8(paquet.iv) }, k, u8(paquet.donnees));
  return new TextDecoder().decode(clair);
}
