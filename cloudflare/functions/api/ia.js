// Données complètes, lisibles par une IA (JSON avec mode d'emploi). Même mot de passe que le tableau de bord :
//   GET /api/ia avec l'en-tête x-mot-de-passe (ou Authorization: Bearer <mot de passe>)
// Le fichier est embarqué dans la fonction au déploiement (jamais publié comme page).
import donnees from '../donnees-ia.json';

const entetes = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'access-control-allow-origin': '*' };
const reponse = (corps, status = 200) => new Response(JSON.stringify(corps), { status, headers: { ...entetes, 'content-type': 'application/json; charset=utf-8' } });

function autorise(recu, env) {
  const attendu = new TextEncoder().encode(env.MOT_DE_PASSE ?? '');
  const r = new TextEncoder().encode(recu ?? '');
  if (!attendu.length || attendu.length !== r.length) return false;
  let diff = 0;
  for (let i = 0; i < attendu.length; i++) diff |= attendu[i] ^ r[i];
  return diff === 0;
}

export async function onRequestGet({ request, env }) {
  const mdp = request.headers.get('x-mot-de-passe') ?? (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!autorise(mdp, env)) return reponse({ erreur: 'Mot de passe manquant ou incorrect : envoyer l\'en-tête x-mot-de-passe' }, 401);
  return reponse(donnees);
}
