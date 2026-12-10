import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Point } from './storage';

/*
  Comment bivio apprend, tout seul et sur le téléphone :
  - Un « arrêt » = rester au moins 20 minutes au même endroit.
  - Les arrêts proches (250 m) forment un « repère », nommé d'après son quartier ou son village.
  - Un repère vu 2 jours différents est gardé tout seul, sans rien demander (supprimable dans Lieux).
  - Rien n'est créé à moins de 600 m d'une maison : c'est la maison (place de parc, voisin, GPS qui flotte).
  - Une « navette » = quitter un repère puis s'arrêter dans un autre ; bivio note le jour et l'heure.
  - Dès la 1re navette, bivio sait où tu vas probablement et vérifie cette route au départ.
  - En attendant, il devine : après un arrêt de 20 min ou plus ailleurs (à plus de 2 km), on rentre à la maison.
  - Voiture garée : quand on revient vers elle, bivio vérifie la route avant même de démarrer.
  - Ce qui n'a pas servi depuis 1 mois disparaît tout seul.
  - Les endroits à plus de 50 km (Europa-Park…) sont oubliés dès qu'on est rentré, sauf s'ils sont gardés.
*/

export type Statut = 'maison' | 'candidat' | 'propose' | 'garde' | 'refuse';
export type Lieu = {
  id: string;
  lat: number;
  lon: number;
  nom?: string;      // donné ou confirmé par l'utilisateur
  nomAuto?: string;  // quartier / village trouvé automatiquement
  statut: Statut;
  visites: number[];
  minutesTotal: number;
  manuel?: boolean;  // ajouté par l'utilisateur : jamais oublié automatiquement
  adresse?: string;  // telle que choisie (recherche) ; sinon retrouvée à l'affichage
};

/* Un horaire : « je pars de A vers B tel jour vers telle heure ». bivio l'ajuste tout seul d'après tes vrais départs. */
export type Horaire = {
  id: string;
  de: string;
  vers: string;
  jours: number[];      // 0 = dimanche … 6 = samedi
  minute: number;       // heure de départ en minutes depuis minuit
  observes: number[];   // derniers départs réels (minutes)
  ajuste?: boolean;     // bivio a corrigé l'heure
  dernierControle?: string; // date du dernier contrôle avant départ
};
export type Navette = { de: string | null; vers: string; t: number };
export type Etat = {
  ancre?: { lat: number; lon: number; depuis: number };
  enCours?: { de: string | null; t: number };
  dernierDepart?: { lieu: string | null; t: number };
  dernierPoint?: { lat: number; lon: number; t: number };
  enVoiture?: boolean;
  parking?: { lat: number; lon: number; t: number; arme?: boolean }; // arme = on s'est déjà éloigné à pied
  enRoute?: { dest: string; depuis: number; dernierControle: number; dernierRetard: number; prevenu: boolean; fermee: boolean };
  alertesRetard?: Record<string, number>;
  journal?: { t: number; m: string }[];
  horaires?: Horaire[];
  autoAjuste?: boolean; // false = ne jamais toucher aux horaires donnés
  horsAncre?: number; // positions de suite loin du repère actuel (évite les faux départs du GPS en intérieur)
  dernierControle?: { dest: string; t: number };
  sorties?: Record<string, number>; // lieu → heure de la dernière sortie comptée
  devant?: { t: number; lat: number; lon: number; vus: Record<string, { t: number; retard: number }> }; // regard devant en roulant
  cap?: number; // direction actuelle en voiture (degrés)
  avantDepart?: Record<string, string>; // « de>vers » → jour du dernier contrôle anticipé
  lieux: Lieu[];
  trajets: Navette[];
  alertes: Record<string, number>;
};

const CLE = 'bivio.etat';
export const RAYON_LIEU_M = 250;
export const ARRET_MIN = 20;
const OUBLI_MS = 30 * 24 * 3600_000; // 1 mois
export const LOIN_M = 50_000; // au-delà de 50 km de la maison : un voyage, pas une habitude

export async function chargerEtat(): Promise<Etat> {
  try {
    const brut = await AsyncStorage.getItem(CLE);
    if (brut) {
      const e = { lieux: [], trajets: [], alertes: {}, ...JSON.parse(brut) } as Etat;
      // v11 : plus de « repère proposé » ; ceux en attente sont gardés.
      for (const l of e.lieux) if (l.statut === 'propose') l.statut = 'garde';
      return e;
    }
  } catch {}
  return { lieux: [], trajets: [], alertes: {} };
}

export async function enregistrerEtat(e: Etat) {
  await AsyncStorage.setItem(CLE, JSON.stringify(e));
}

/*
  Verrou : l'écran et les tâches d'arrière-plan (position, repères, horaires) tournent en même temps.
  Sans verrou, chacun lit l'état, attend TomTom quelques secondes, puis écrase ce que l'autre vient d'écrire
  (lignes du Journal perdues, départ oublié, contrôles en double). Ici, un seul à la fois.
*/
let file: Promise<unknown> = Promise.resolve();
export function avecEtat<T>(f: (e: Etat) => T | Promise<T>): Promise<T> {
  const suite = file.then(async () => {
    const e = await chargerEtat();
    const r = await f(e);
    await enregistrerEtat(e);
    return r;
  });
  file = suite.catch(() => {});
  return suite;
}

/* Relit l'état le plus récent, le modifie, l'enregistre : l'écran n'écrase jamais ce que l'arrière-plan vient d'apprendre. */
export async function modifierEtat(f: (e: Etat) => void | Promise<void>): Promise<Etat> {
  return avecEtat(async (e) => { await f(e); return e; });
}

export async function effacerEtat() {
  await AsyncStorage.removeItem(CLE);
}

export function definirMaison(e: Etat, p: Point, adresse?: string) {
  e.lieux = [
    { id: 'maison', lat: p.lat, lon: p.lon, nom: 'Maison', statut: 'maison', visites: [], minutesTotal: 0, manuel: true, adresse },
    ...e.lieux.filter((l) => l.id !== 'maison'),
  ];
}

/* Ajouter un lieu à la main : une autre maison, le travail, la salle de sport… */
export function ajouterLieu(e: Etat, p: Point, nom: string, estMaison: boolean, adresse?: string): Lieu {
  const existant = lieuProche(e, p);
  if (existant) {
    existant.nom = nom;
    existant.adresse = adresse ?? existant.adresse;
    existant.statut = estMaison ? 'maison' : 'garde';
    existant.manuel = true;
    return existant;
  }
  const l: Lieu = { id: `u${Date.now()}`, lat: p.lat, lon: p.lon, nom, statut: estMaison ? 'maison' : 'garde', visites: [], minutesTotal: 0, manuel: true, adresse };
  e.lieux.push(l);
  return l;
}

export function deplacerLieu(e: Etat, id: string, p: Point, adresse?: string) {
  const l = e.lieux.find((x) => x.id === id);
  if (l) { l.lat = p.lat; l.lon = p.lon; l.adresse = adresse; }
}

export function supprimerLieu(e: Etat, id: string) {
  e.lieux = e.lieux.filter((l) => l.id !== id);
  e.trajets = e.trajets.filter((t) => t.de !== id && t.vers !== id);
  e.horaires = (e.horaires ?? []).filter((h) => h.de !== id && h.vers !== id);
}

export function distanceM(a: Point, b: Point) {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export function lieuProche(e: Etat, p: Point): Lieu | undefined {
  let meilleur: Lieu | undefined;
  let d = RAYON_LIEU_M;
  for (const l of e.lieux) {
    const dl = distanceM(l, p);
    if (dl <= d) { d = dl; meilleur = l; }
  }
  return meilleur;
}

export const maisons = (e: Etat) => e.lieux.filter((l) => l.statut === 'maison');
export const estMaison = (l?: Lieu) => l?.statut === 'maison';
/* Avec plusieurs maisons : celle où on a dormi le plus récemment, sinon la plus proche. */
export function maison(e: Etat, ici?: Point): Lieu | undefined {
  const ms = maisons(e);
  if (ms.length <= 1) return ms[0];
  const recente = [...ms].sort((a, b) => (b.visites[b.visites.length - 1] ?? 0) - (a.visites[a.visites.length - 1] ?? 0))[0];
  if (recente.visites.length) return recente;
  return ici ? [...ms].sort((a, b) => distanceM(a, ici) - distanceM(b, ici))[0] : ms[0];
}
export const presDUneMaison = (e: Etat, p: Point, rayon = RAYON_LIEU_M) => maisons(e).some((m) => distanceM(m, p) < rayon);
export const surveille = (l?: Lieu) => !!l && (l.statut === 'maison' || l.statut === 'garde');
export const nomLieu = (l: Lieu) => l.nom ?? l.nomAuto ?? 'Repère';

const jourCle = (t: number) => new Date(t).toDateString();
const minutesDuJour = (t: number) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const weekend = (t: number) => { const j = new Date(t).getDay(); return j === 0 || j === 6; };

/* Un arrêt vient de se terminer : on le range dans un repère. */
export function noterArret(e: Etat, p: Point, debut: number, fin: number): { lieu: Lieu; nouveau: boolean } {
  let lieu = lieuProche(e, p);
  let nouveau = false;
  // Près de chez soi : c'est la maison, pas un nouveau lieu.
  if (!lieu) {
    const m = maisons(e).find((x) => distanceM(x, p) < 600);
    if (m) lieu = m;
  }
  if (!lieu) {
    lieu = { id: `l${debut}`, lat: p.lat, lon: p.lon, statut: 'candidat', visites: [], minutesTotal: 0 };
    e.lieux.push(lieu);
    nouveau = true;
  }
  lieu.visites.push(debut);
  lieu.minutesTotal += Math.round((fin - debut) / 60000);

  if (lieu.statut === 'candidat' && new Set(lieu.visites.map(jourCle)).size >= 2) lieu.statut = 'garde';
  return { lieu, nouveau };
}

/*
  En partant de « de » à l'instant t (après un arrêt de dureeMin minutes), où va-t-on probablement ?
  1. Les navettes déjà faites depuis ce repère, même type de jour, à ±90 min : la plus fréquente gagne (1 fois suffit).
  2. Sinon, on suppose qu'on rentre à la maison si : on part d'un repère gardé, ou on est garé à plus de 15 km,
     ou on part en fin de journée (dès 15h) après au moins 3 h au même endroit, à plus de 3 km de chez soi.
*/
export function devinerDestination(e: Etat, de: Lieu | undefined, ici: Point, t: number, dureeMin = 0): Lieu | undefined {
  const m = maison(e, ici);
  // 0. Un horaire (donné ou appris) pour ce départ, ce jour-là, à ±90 min.
  const h = horairePour(e, de?.id, t, 90);
  if (h) { const l = e.lieux.find((x) => x.id === h.vers); if (l) return l; }
  const comptes = new Map<string, number>();
  for (const tr of e.trajets) {
    if (tr.de !== (de?.id ?? null)) continue;
    if (weekend(tr.t) !== weekend(t)) continue;
    const ecart = Math.abs(minutesDuJour(tr.t) - minutesDuJour(t));
    if (Math.min(ecart, 1440 - ecart) > 90) continue;
    comptes.set(tr.vers, (comptes.get(tr.vers) ?? 0) + 1);
  }
  let choix: Lieu | undefined;
  let max = 0;
  for (const [id, n] of comptes) {
    const l = e.lieux.find((x) => x.id === id);
    if (n > max && surveille(l) && l!.id !== de?.id) { max = n; choix = l; }
  }
  if (choix) return choix;

  // Sinon : après un arrêt d'au moins 20 min ailleurs qu'à la maison (à plus de 2 km), on rentre très probablement.
  if (!m || estMaison(de)) return undefined;
  if (surveille(de)) return m;
  if (!presDUneMaison(e, ici, 2000) && dureeMin >= ARRET_MIN) return m;
  return undefined;
}

export function oublier(e: Etat, maintenant: number) {
  e.trajets = e.trajets.filter((t) => maintenant - t.t < OUBLI_MS);
  e.lieux = e.lieux.filter((l) => {
    if (l.statut === 'maison' || l.manuel) return true;
    if (presDUneMaison(e, l, 600)) return false; // appris trop près de la maison : c'est la maison
    const derniere = l.visites[l.visites.length - 1] ?? 0;
    return maintenant - derniere < OUBLI_MS;
  });
  for (const l of e.lieux) l.visites = l.visites.filter((v) => maintenant - v < OUBLI_MS);
  if (e.lieux.length > 200) e.lieux = e.lieux.filter((l) => l.statut !== 'candidat' || l.visites.length > 1);
}

/* De retour à la maison : on oublie les endroits lointains non gardés (sorties, vacances) et leurs navettes. */
export function oublierVoyages(e: Etat): boolean {
  if (!maisons(e).length) return false;
  const aOublier = new Set(e.lieux.filter((l) => l.statut !== 'maison' && l.statut !== 'garde' && !l.manuel && !presDUneMaison(e, l, LOIN_M)).map((l) => l.id));
  if (!aOublier.size) return false;
  e.lieux = e.lieux.filter((l) => !aOublier.has(l.id));
  e.trajets = e.trajets.filter((t) => !aOublier.has(t.vers) && !(t.de && aOublier.has(t.de)));
  return true;
}

/* Journal : ce que bivio a fait, pour comprendre une alerte ou son absence (50 dernières lignes). */
export function noter(e: Etat, m: string) {
  e.journal = [{ t: Date.now(), m }, ...(e.journal ?? [])].slice(0, 50);
}

/* ---------- Horaires ---------- */

export const minutesDe = (t: number) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
export const texteHeure = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function ajouterHoraire(e: Etat, de: string, vers: string, jours: number[], minute: number) {
  e.horaires = [...(e.horaires ?? []), { id: `h${Date.now()}`, de, vers, jours, minute, observes: [] }];
}

export function supprimerHoraire(e: Etat, id: string) {
  e.horaires = (e.horaires ?? []).filter((h) => h.id !== id);
}

/* L'horaire qui correspond à un départ de « de » à l'instant t (même jour, à ± marge minutes). */
export function horairePour(e: Etat, de: string | undefined, t: number, marge: number): Horaire | undefined {
  if (!de) return undefined;
  const jour = new Date(t).getDay();
  const m = minutesDe(t);
  return (e.horaires ?? []).find((h) => h.de === de && h.jours.includes(jour) && Math.abs(h.minute - m) <= marge);
}

/*
  Ajustement intelligent : à chaque vrai départ qui correspond à un horaire, on note l'heure.
  Après 3 départs, si l'heure habituelle (la médiane) s'écarte de 15 min ou plus, bivio corrige l'horaire.
  Renvoie le texte de l'ajustement, ou rien.
*/
export function observerDepart(e: Etat, de: string, vers: string, t: number): string | undefined {
  if (e.autoAjuste === false) return undefined;
  const jour = new Date(t).getDay();
  const m = minutesDe(t);
  const h = (e.horaires ?? []).find((x) => x.de === de && x.vers === vers && x.jours.includes(jour) && Math.abs(x.minute - m) <= 120);
  if (!h) return undefined;
  h.observes = [...h.observes, m].slice(-6);
  if (h.observes.length < 3) return undefined;
  const tri = [...h.observes].sort((a, b) => a - b);
  const mediane = tri[Math.floor(tri.length / 2)];
  if (Math.abs(mediane - h.minute) < 15) return undefined;
  const avant = h.minute;
  h.minute = Math.round(mediane / 5) * 5;
  h.ajuste = true;
  return `Horaire ajusté : ${texteHeure(avant)} → ${texteHeure(h.minute)}`;
}


/*
  Départs habituels appris (sans rien régler) : depuis ce lieu, ce type de jour, vers où et à quelle heure ?
  Il faut au moins 2 départs semblables (±45 min) pour parler d'habitude. Renvoie l'heure médiane.
*/
export function departsHabituels(e: Etat, de: string, t: number): { vers: string; minute: number }[] {
  const parDest = new Map<string, number[]>();
  for (const tr of e.trajets) {
    if (tr.de !== de || weekend(tr.t) !== weekend(t)) continue;
    const l = e.lieux.find((x) => x.id === tr.vers);
    if (!surveille(l)) continue;
    parDest.set(tr.vers, [...(parDest.get(tr.vers) ?? []), minutesDuJour(tr.t)]);
  }
  const res: { vers: string; minute: number }[] = [];
  for (const [vers, ms] of parDest) {
    ms.sort((a, b) => a - b);
    // le groupe le plus fourni dans une fenêtre de 90 min
    let meilleur: number[] = [];
    for (const m of ms) { const g = ms.filter((x) => Math.abs(x - m) <= 45); if (g.length > meilleur.length) meilleur = g; }
    if (meilleur.length >= 2) res.push({ vers, minute: meilleur[Math.floor(meilleur.length / 2)] });
  }
  return res;
}
