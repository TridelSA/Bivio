import { TOMTOM_KEY } from './config';
import type { Point } from './storage';

export type EtatTrajet = {
  minutes: number;          // temps de trajet avec le trafic actuel
  normalMinutes: number;    // temps sans aucun trafic
  habituelMinutes: number;  // temps habituel à cette heure-ci, ce jour-là (historique TomTom)
  retardMinutes: number;    // ce qu'on perd EN PLUS de d'habitude
  cause?: string;           // « Accident », « Bouchon »…
  fermee: boolean;          // route fermée sur le trajet
  accident: boolean;
  alerte: boolean;          // vrai si ça vaut une notification
  seuil: number;            // retard minimum pour prévenir
  ou?: Point;               // début de la perturbation principale
  longueurKm?: number;      // longueur de la perturbation
  devant?: Bouchon[];       // toutes les perturbations le long de l'itinéraire, dans l'ordre
};

export type Bouchon = { km: number; retardMin: number; quoi: string; fermee: boolean; ou: Point; longueurKm?: number };

// Codes de cause TPEG renvoyés par TomTom (les plus utiles).
const CAUSES: Record<number, string> = {
  2: 'Accident',
  8: 'Incendie',
  10: 'Objet sur la chaussée',
};

const CATEGORIES: Record<string, string> = {
  JAM: 'Bouchon',
  ROAD_CLOSURE: 'Route fermée',
  OTHER: 'Perturbation',
};

export type Resultat = { nom: string; detail: string; point: Point };

// Recherche d'une adresse ou d'un lieu (ex. « Tridel Lausanne »), en Suisse.
export async function chercherLieu(texte: string): Promise<Resultat[]> {
  const url =
    `https://api.tomtom.com/search/2/search/${encodeURIComponent(texte)}.json` +
    `?key=${TOMTOM_KEY}&countrySet=CH&limit=4&language=fr-FR`;
  const json = await appeler(url);
  return (json.results ?? []).map((r: any) => ({
    nom: r.poi?.name ?? r.address?.streetName ?? r.address?.freeformAddress ?? texte,
    detail: r.address?.freeformAddress ?? '',
    point: { lat: r.position.lat, lon: r.position.lon },
  }));
}

/*
  TomTom refuse les rafales (erreur 429). Toutes les demandes passent donc dans une file,
  espacées d'au moins 1,2 s, avec un nouvel essai après une pause si TomTom dit « trop vite ».
  Et un même trajet demandé deux fois en 3 min n'appelle TomTom qu'une fois.
*/
const ESPACE_MS = 1200;
const CACHE_MS = 3 * 60_000;
let fileTomTom: Promise<unknown> = Promise.resolve();
let dernierAppel = 0;
const cache = new Map<string, { t: number; etat: EtatTrajet }>();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function appeler(url: string): Promise<any> {
  const tour = fileTomTom.then(async () => {
    for (let essai = 0; essai < 3; essai++) {
      const attente = dernierAppel + ESPACE_MS - Date.now();
      if (attente > 0) await pause(attente);
      dernierAppel = Date.now();
      const rep = await fetch(url);
      if (rep.status === 429) { await pause(2000 * (essai + 1)); continue; }
      if (!rep.ok) throw new Error(`TomTom ${rep.status}`);
      return rep.json();
    }
    throw new Error('TomTom 429');
  });
  fileTomTom = tour.catch(() => {});
  return tour;
}

export async function verifierTrajet(de: Point, vers: Point): Promise<EtatTrajet> {
  // Arrondi à ~300 m : deux demandes depuis presque le même endroit = même réponse.
  const cle = `${de.lat.toFixed(3)},${de.lon.toFixed(3)}>${vers.lat.toFixed(3)},${vers.lon.toFixed(3)}`;
  const deja = cache.get(cle);
  if (deja && Date.now() - deja.t < CACHE_MS) return deja.etat;
  const etat = await calculer(de, vers);
  cache.set(cle, { t: Date.now(), etat });
  if (cache.size > 30) cache.delete(cache.keys().next().value!);
  return etat;
}

async function calculer(de: Point, vers: Point): Promise<EtatTrajet> {
  const url =
    `https://api.tomtom.com/routing/1/calculateRoute/` +
    `${de.lat},${de.lon}:${vers.lat},${vers.lon}/json` +
    `?key=${TOMTOM_KEY}&traffic=true&travelMode=car` +
    `&computeTravelTimeFor=all&sectionType=traffic&language=fr-FR`;

  const json = await appeler(url);
  const route = json.routes?.[0];
  if (!route) throw new Error('Aucun itinéraire');

  const s = route.summary;
  const minutes = Math.round(s.travelTimeInSeconds / 60);
  const normalMinutes = Math.round((s.noTrafficTravelTimeInSeconds ?? s.travelTimeInSeconds) / 60);
  // Le bouchon de 17h qu'il y a tous les jours n'est pas une surprise : on compare à l'habitude.
  const habituelMinutes = s.historicTrafficTravelTimeInSeconds != null
    ? Math.round(s.historicTrafficTravelTimeInSeconds / 60)
    : normalMinutes;
  const retardMinutes = Math.max(0, minutes - habituelMinutes);

  // La perturbation la plus gênante, sans les travaux.
  const sections: any[] = (route.sections ?? []).filter(
    (x: any) => x.sectionType === 'TRAFFIC' && x.simpleCategory !== 'ROAD_WORK',
  );
  sections.sort((a, b) => (b.delayInSeconds ?? 0) - (a.delayInSeconds ?? 0));
  const pire = sections[0];
  let cause: string | undefined;
  let ou: Point | undefined;
  let longueurKm: number | undefined;
  if (pire) {
    const code = pire.tec?.causes?.[0]?.mainCauseCode;
    cause = CAUSES[code] ?? CATEGORIES[pire.simpleCategory] ?? 'Perturbation';
    // Où commence-t-elle, et sur combien de km ? (points de l'itinéraire)
    const pts: { latitude: number; longitude: number }[] = (route.legs ?? []).flatMap((l: any) => l.points ?? []);
    const a = pts[pire.startPointIndex];
    if (a) {
      ou = { lat: a.latitude, lon: a.longitude };
      let m = 0;
      for (let i = pire.startPointIndex; i < Math.min(pire.endPointIndex, pts.length - 1); i++) m += metres(pts[i], pts[i + 1]);
      if (m >= 300) longueurKm = Math.round(m / 100) / 10;
    }
  }
  // Chaque perturbation, à combien de km devant (le long de la route, pas à vol d'oiseau).
  const pts: { latitude: number; longitude: number }[] = (route.legs ?? []).flatMap((l: any) => l.points ?? []);
  const cumul: number[] = [0];
  for (let i = 1; i < pts.length; i++) cumul.push(cumul[i - 1] + metres(pts[i - 1], pts[i]));
  const devant: Bouchon[] = sections
    .filter((x) => pts[x.startPointIndex])
    .map((x) => {
      const code = x.tec?.causes?.[0]?.mainCauseCode;
      const lg = (cumul[Math.min(x.endPointIndex, cumul.length - 1)] ?? 0) - (cumul[x.startPointIndex] ?? 0);
      return {
        km: Math.round((cumul[x.startPointIndex] ?? 0) / 100) / 10,
        retardMin: Math.round((x.delayInSeconds ?? 0) / 60),
        quoi: CAUSES[code] ?? CATEGORIES[x.simpleCategory] ?? 'Bouchon',
        fermee: x.simpleCategory === 'ROAD_CLOSURE',
        ou: { lat: pts[x.startPointIndex].latitude, lon: pts[x.startPointIndex].longitude },
        longueurKm: lg >= 300 ? Math.round(lg / 100) / 10 : undefined,
      };
    })
    .sort((a, b) => a.km - b.km);
  const fermee = sections.some((x) => x.simpleCategory === 'ROAD_CLOSURE');
  const accident = sections.some((x) => x.tec?.causes?.some((c: any) => c.mainCauseCode === 2));

  // Seuil qui s'adapte : au moins 5 min, ou 20 % du trajet habituel. Un accident compte dès 3 min.
  const seuil = Math.max(5, Math.round(habituelMinutes * 0.2));
  const alerte = fermee || retardMinutes >= seuil || (accident && retardMinutes >= 3);

  return { minutes, normalMinutes, habituelMinutes, retardMinutes, cause, fermee, accident, alerte, seuil, ou, longueurKm, devant };
}

function metres(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const r = Math.PI / 180;
  const x = (b.longitude - a.longitude) * r * Math.cos(((a.latitude + b.latitude) / 2) * r);
  const y = (b.latitude - a.latitude) * r;
  return Math.sqrt(x * x + y * y) * 6371000;
}


/* ---------- Ce qui arrive DEVANT, sans connaître la destination ---------- */

export type Incident = { id: string; quoi: string; km: number; retardMin: number; fermee: boolean; route?: string; de?: string; vers?: string };

// Catégories TomTom gardées (les travaux et voies fermées planifiées sont ignorés).
const ICONES: Record<number, string> = { 1: 'Accident', 3: 'Danger', 6: 'Bouchon', 8: 'Route fermée', 11: 'Inondation', 14: 'Véhicule en panne' };

const RAD = Math.PI / 180;
export function cap(a: Point, b: Point): number {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
const ecart = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const pt = (c: number[]): Point => ({ lat: c[1], lon: c[0] });
const dist = (a: Point, b: Point) => metres({ latitude: a.lat, longitude: a.lon }, { latitude: b.lat, longitude: b.lon });

/*
  On regarde un couloir devant soi (portee km dans la direction où l'on roule).
  Un incident compte s'il commence devant (±30°), entre 300 m et portee km,
  et s'il va dans NOTRE sens (sinon c'est l'autre côté de l'autoroute).
*/
export async function incidentsDevant(ici: Point, direction: number, portee = 20): Promise<Incident[]> {
  const loin = { lat: ici.lat + (portee / 111) * Math.cos(direction * RAD), lon: ici.lon + (portee / (111 * Math.cos(ici.lat * RAD))) * Math.sin(direction * RAD) };
  const m = 0.03;
  const bbox = [Math.min(ici.lon, loin.lon) - m, Math.min(ici.lat, loin.lat) - m, Math.max(ici.lon, loin.lon) + m, Math.max(ici.lat, loin.lat) + m].map((x) => x.toFixed(5)).join(',');
  const fields = '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,from,to,delay,roadNumbers}}}';
  const url = `https://api.tomtom.com/traffic/services/5/incidentDetails?key=${TOMTOM_KEY}&bbox=${bbox}&fields=${encodeURIComponent(fields)}&language=fr-FR&timeValidityFilter=present`;
  const json = await appeler(url);
  const res: Incident[] = [];
  for (const inc of json.incidents ?? []) {
    const pr = inc.properties ?? {};
    const quoi = ICONES[pr.iconCategory];
    if (!quoi) continue;
    if (pr.iconCategory === 6 && (pr.magnitudeOfDelay ?? 0) < 2) continue; // petit ralentissement : on se tait
    const g = inc.geometry;
    const coords: number[][] = g?.type === 'LineString' ? g.coordinates : g?.type === 'Point' ? [g.coordinates] : [];
    if (!coords.length) continue;
    const debut = pt(coords[0]);
    const d = dist(ici, debut);
    if (d < 300 || d > portee * 1000) continue;
    if (ecart(cap(ici, debut), direction) > 45) continue;
    if (coords.length > 1 && ecart(cap(debut, pt(coords[coords.length - 1])), direction) > 70) continue; // autre sens
    res.push({
      id: String(pr.id ?? `${debut.lat.toFixed(4)},${debut.lon.toFixed(4)}`),
      quoi,
      km: Math.round(d / 100) / 10,
      retardMin: Math.round((pr.delay ?? 0) / 60),
      fermee: pr.iconCategory === 8 || pr.magnitudeOfDelay === 4,
      route: pr.roadNumbers?.[0],
      de: pr.from,
      vers: pr.to,
    });
  }
  return res.sort((a, b) => a.km - b.km);
}
