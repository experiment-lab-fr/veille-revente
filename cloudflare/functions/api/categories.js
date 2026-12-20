// Relais du choix des catégories : le tableau de bord l'enregistre (PUT), la collecte le lit (GET).
// Protégé par le même mot de passe que le tableau de bord (secret MOT_DE_PASSE du projet Pages).

const json = (donnees, status = 200) => new Response(JSON.stringify(donnees), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

function autorise(request, env) {
  const attendu = new TextEncoder().encode(env.MOT_DE_PASSE ?? '');
  const recu = new TextEncoder().encode(request.headers.get('x-mot-de-passe') ?? '');
  if (!attendu.length || attendu.length !== recu.length) return false;
  let diff = 0;
  for (let i = 0; i < attendu.length; i++) diff |= attendu[i] ^ recu[i];
  return diff === 0;
}

export async function onRequestGet({ request, env }) {
  if (!autorise(request, env)) return json({ erreur: 'Mot de passe incorrect' }, 401);
  return json((await env.CHOIX.get('categories', 'json')) ?? { categories: [], maj: null });
}

export async function onRequestPut({ request, env }) {
  if (!autorise(request, env)) return json({ erreur: 'Mot de passe incorrect' }, 401);
  let corps;
  try { corps = await request.json(); } catch { return json({ erreur: 'Format invalide' }, 400); }
  const ids = corps?.categories;
  if (!Array.isArray(ids) || ids.length > 200 || !ids.every((id) => Number.isInteger(id) && id > 0 && id < 1e7)) {
    return json({ erreur: 'Liste de catégories invalide' }, 400);
  }
  const valeur = { categories: [...new Set(ids)], maj: new Date().toISOString() };
  await env.CHOIX.put('categories', JSON.stringify(valeur));
  return json(valeur);
}
