import * as BackgroundTask from 'expo-background-task';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { PAUSE_ENTRE_ALERTES_MIN } from './config';
import {
  ARRET_MIN, RAYON_LIEU_M, avecEtat, devinerDestination, distanceM,
  departsHabituels, lieuProche, maison, minutesDe, noter, noterArret, observerDepart, presDUneMaison, texteHeure, nomLieu, oublier, oublierVoyages, surveille, type Etat, type Lieu,
} from './apprentissage';
import type { Point } from './storage';
import { cap, incidentsDevant, verifierTrajet, type EtatTrajet } from './tomtom';

export const TACHE_POSITION = 'bivio-position'; // suit les déplacements
export const TACHE_REPERES = 'bivio-reperes';   // filet de sécurité : réveille l'app même si elle a été fermée
export const TACHE_HORAIRES = 'bivio-horaires'; // contrôle avant l'heure de départ (quand iOS le permet)

const PRECISION_MAX_M = 100; // on ignore les positions trop floues (sinon faux départs)
const VITESSE_VOITURE = 7; // m/s ≈ 25 km/h
const VITESSE_PIED = 3;    // m/s ≈ 11 km/h
const VITESSE_ROUTE = 14;  // m/s ≈ 50 km/h : on roule vraiment, on regarde devant
const RAYON_PARKING_M = 200; // la voiture est à moins de 150 m du dernier point en voiture
const PARKING_MIN = 10;    // garé depuis au moins 10 min avant d'annoncer

/*
  Une notification se lit en 1 seconde, écran verrouillé :
    titre  = QUOI et OÙ, et combien ça coûte   → « Bouchon de 2 km à Chexbres · +5 min »
    corps  = QUAND (contexte) et le résultat   → « Avant de partir · Maison en 27 min au lieu de 22 »
*/
export function texteAlerte(vers: string, e: EtatTrajet, endroit?: string, contexte?: string) {
  const quoi = e.fermee ? 'Route fermée' : e.cause ?? 'Bouchon';
  const longueur = !e.fermee && e.longueurKm && e.longueurKm >= 1 ? ` de ${String(e.longueurKm).replace('.', ',')} km` : '';
  const titre = `${quoi}${longueur}${endroit ? ` à ${endroit}` : ''}${e.fermee ? '' : ` · +${e.retardMinutes} min`}`;
  const resultat = e.fermee ? `${vers} en ${e.minutes} min par un détour` : `${vers} en ${e.minutes} min au lieu de ${e.habituelMinutes}`;
  return { titre, corps: contexte ? `${contexte} · ${resultat}` : resultat };
}

/* Nom de l'endroit de la perturbation (village ou quartier), pour dire OÙ. */
async function nomEndroit(e: EtatTrajet): Promise<string | undefined> {
  if (!e.ou) return undefined;
  try {
    const [a] = await Location.reverseGeocodeAsync({ latitude: e.ou.lat, longitude: e.ou.lon });
    return a?.city || a?.district || a?.subregion || undefined;
  } catch { return undefined; }
}

export async function envoyerNotification(titre: string, corps: string) {
  try {
    await Notifications.scheduleNotificationAsync({ content: { title: titre, body: corps, sound: true }, trigger: null });
  } catch {}
}

async function nommerAuto(l: Lieu) {
  try {
    const [a] = await Location.reverseGeocodeAsync({ latitude: l.lat, longitude: l.lon });
    l.nomAuto = a?.district || a?.city || a?.street || undefined; // « Malley », « Clarens »… plutôt qu'une rue
  } catch {}
}

/* Départ d'un endroit : on devine la destination et on vérifie la route. Un seul contrôle par départ. */
async function auDepart(e: Etat, de: Lieu | undefined, ici: Point, t: number, dureeMin: number) {
  const cle = de?.id ?? null;
  if (e.dernierDepart && e.dernierDepart.lieu === cle && t - e.dernierDepart.t < 15 * 60_000) return;
  e.dernierDepart = { lieu: cle, t };

  const dest = devinerDestination(e, de && de.statut !== 'refuse' ? de : undefined, ici, t, dureeMin);
  if (!dest) { noter(e, 'Destination inconnue : rien vérifié'); return; }
  await verifierEtPrevenir(e, ici, dest, '', true);
}

/* Commence à suivre un trajet : bivio revérifiera la route toutes les 5 min pendant qu'on roule. */
function commencerTrajet(e: Etat, dest: Lieu, etat?: EtatTrajet, prevenu = false) {
  e.enRoute = { dest: dest.id, depuis: Date.now(), dernierControle: Date.now(), dernierRetard: etat?.retardMinutes ?? 0, prevenu, fermee: !!etat?.fermee };
}

async function verifierEtPrevenir(e: Etat, ici: Point, dest: Lieu, contexte = '', suivre = false) {
  // Un même départ vu par plusieurs chemins (démarrage, sortie de zone iOS, repère) : un seul contrôle.
  if (suivre) {
    if (e.dernierControle?.dest === dest.id && Date.now() - e.dernierControle.t < 10 * 60_000) return;
    e.dernierControle = { dest: dest.id, t: Date.now() };
  }
  try {
    const etat = await verifierTrajet(ici, dest);
    noter(e, `Vers ${nomLieu(dest)} : ${etat.minutes} min (d'habitude ${etat.habituelMinutes}), +${etat.retardMinutes} (seuil ${etat.seuil})${etat.cause ? ' · ' + etat.cause : ''}${etat.alerte ? ' → ALERTE' : ''}`);
    let prevenu = false;
    if (etat.alerte) {
      // Déjà prévenu il y a peu ? On ne répète que si c'est nettement pire.
      const recent = Date.now() - (e.alertes[dest.id] ?? 0) < PAUSE_ENTRE_ALERTES_MIN * 60_000;
      const avant = e.alertesRetard?.[dest.id] ?? 0;
      if (!recent || etat.retardMinutes >= avant + 5 || etat.fermee) {
        const { titre, corps } = texteAlerte(nomLieu(dest), etat, await nomEndroit(etat), contexte || undefined);
        await envoyerNotification(titre, corps);
        e.alertes[dest.id] = Date.now();
        e.alertesRetard = { ...(e.alertesRetard ?? {}), [dest.id]: etat.retardMinutes };
        prevenu = true;
      } else {
        noter(e, 'Déjà prévenu, rien de nouveau');
      }
    }
    if (suivre) commencerTrajet(e, dest, etat, prevenu || (etat.alerte && Date.now() - (e.alertes[dest.id] ?? 0) < PAUSE_ENTRE_ALERTES_MIN * 60_000));
    return etat;
  } catch (err) {
    noter(e, `Vers ${nomLieu(dest)} : TomTom injoignable (${String(err).slice(0, 60)})`);
    if (suivre) commencerTrajet(e, dest);
  }
}

/* Pendant le trajet : un accident peut arriver après le départ. Contrôle toutes les 5 min, en voiture seulement. */
async function suivreTrajet(e: Etat, p: Point, t: number) {
  const r = e.enRoute;
  if (!r) return;
  const dest = e.lieux.find((l) => l.id === r.dest);
  if (!dest || t - r.depuis > 2 * 3600_000) { e.enRoute = undefined; return; }
  if (distanceM(p, dest) < 500) { e.enRoute = undefined; noter(e, `Arrivé vers ${nomLieu(dest)}`); return; }
  if (!e.enVoiture || t - r.dernierControle < 5 * 60_000) return;
  r.dernierControle = t;
  try {
    const etat = await verifierTrajet(p, dest);
    noter(e, `En route vers ${nomLieu(dest)} : ${etat.minutes} min restantes, +${etat.retardMinutes}${etat.cause ? ' · ' + etat.cause : ''}`);
    if (etat.alerte && (!r.prevenu || etat.retardMinutes >= r.dernierRetard + 5 || (etat.fermee && !r.fermee))) {
      const { titre, corps } = texteAlerte(nomLieu(dest), etat, await nomEndroit(etat), 'Sur ta route');
      await envoyerNotification(titre, corps);
      r.prevenu = true;
      r.dernierRetard = etat.retardMinutes;
      r.fermee = etat.fermee;
      e.alertes[dest.id] = Date.now();
    } else if (r.prevenu && !etat.alerte) {
      await envoyerNotification(`C'est dégagé`, `${nomLieu(dest)} en ${etat.minutes} min`);
      r.prevenu = false;
      r.dernierRetard = 0;
      r.fermee = false;
    }
  } catch {}
}

/* On revient vers la voiture garée : on vérifie la route AVANT de démarrer. */
async function retourVoiture(e: Etat, contexte = 'Avant de partir') {
  if (!e.parking) return;
  const dureeMin = (Date.now() - e.parking.t) / 60_000;
  const ici = { lat: e.parking.lat, lon: e.parking.lon };
  e.parking = undefined;
  if (dureeMin < PARKING_MIN) return;
  noter(e, 'Retour vers la voiture');
  const de = lieuProche(e, ici);
  const dest = devinerDestination(e, de, ici, Date.now(), dureeMin) ?? maison(e, ici);
  if (dest && dest.id !== de?.id && distanceM(ici, dest) > 1000) await verifierEtPrevenir(e, ici, dest, contexte, true);
  e.dernierDepart = { lieu: de?.id ?? null, t: Date.now() }; // pas de deuxième alerte en démarrant
}

TaskManager.defineTask(TACHE_POSITION, async ({ data, error }) => {
  if (error || !data) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  if (!locations?.length) return;

  const relancer = await avecEtat(async (e) => {
  let parkingChange = false;
  let rapide: Point | null = null; // dernier point roulé vite : on y regarde devant
  for (const loc of locations) {
    if ((loc.coords.accuracy ?? 999) > PRECISION_MAX_M) continue;
    const p = { lat: loc.coords.latitude, lon: loc.coords.longitude };
    const t = loc.timestamp;

    if (presDUneMaison(e, p)) oublierVoyages(e); // rentré : on efface les sorties lointaines

    // Voiture ou à pied ? On calcule la vitesse entre deux positions.
    const avant = e.dernierPoint;
    e.dernierPoint = { ...p, t };
    if (avant && t > avant.t) {
      const vitesse = distanceM(avant, p) / ((t - avant.t) / 1000); // m/s
      if (vitesse > VITESSE_ROUTE) {
        e.cap = (loc.coords.heading ?? -1) >= 0 ? loc.coords.heading! : cap(avant, p);
        rapide = p;
      }
      if (vitesse > VITESSE_VOITURE) {
        const demarre = !e.enVoiture;
        e.enVoiture = true;
        // On vient de démarrer : contrôle dès les premiers 150 m, sans attendre d'être sorti du repère.
        if (demarre && e.parking) {
          await retourVoiture(e, ''); // garé ailleurs (bureau, magasin…) : on repart de là
          parkingChange = true;
        } else if (demarre) {
          const de = lieuProche(e, avant);
          const dureeMin = e.ancre && distanceM(e.ancre, avant) < RAYON_LIEU_M ? (t - e.ancre.depuis) / 60_000 : 0;
          if (de || dureeMin >= ARRET_MIN) await auDepart(e, de, p, t, dureeMin);
        }
      } else if (e.enVoiture && vitesse < VITESSE_PIED) {
        e.enVoiture = false; // on vient de se garer, près du dernier point en voiture
        if (!presDUneMaison(e, avant)) { e.parking = { lat: avant.lat, lon: avant.lon, t: avant.t, arme: false }; parkingChange = true; noter(e, 'Voiture garée'); }
      }
    }

    // À pied loin de la voiture → on « arme ». Revenu près d'elle → on vérifie la route (double sécurité avec iOS).
    if (e.parking && !e.enVoiture) {
      const d = distanceM(p, e.parking);
      if (!e.parking.arme && d > RAYON_PARKING_M + 50) e.parking.arme = true;
      else if (e.parking.arme && d < RAYON_PARKING_M) { await retourVoiture(e); parkingChange = true; }
    }

    await suivreTrajet(e, p, t);

    if (!e.ancre) { e.ancre = { ...p, depuis: t }; continue; }
    if (distanceM(e.ancre, p) < RAYON_LIEU_M) { e.horsAncre = 0; continue; } // toujours au même endroit
    // Un seul point loin, à pied : sûrement le GPS qui saute (bâtiment, parking couvert). On attend confirmation.
    e.horsAncre = (e.horsAncre ?? 0) + 1;
    if (e.horsAncre < 2 && !e.enVoiture) continue;
    e.horsAncre = 0;

    const ancre = e.ancre;
    e.ancre = { ...p, depuis: t };
    const dureeMin = (t - ancre.depuis) / 60_000;
    if (dureeMin < ARRET_MIN) continue; // simple passage

    const { lieu, nouveau } = noterArret(e, ancre, ancre.depuis, t);
    if (nouveau) await nommerAuto(lieu);
    noter(e, `Départ de ${nomLieu(lieu)} après ${Math.round(dureeMin)} min`);

    if (e.enCours && e.enCours.de !== lieu.id) {
      e.trajets.push({ de: e.enCours.de, vers: lieu.id, t: e.enCours.t });
      const ajuste = e.enCours.de ? observerDepart(e, e.enCours.de, lieu.id, e.enCours.t) : undefined;
      if (ajuste) noter(e, ajuste); // silencieux : les seules notifications de bivio parlent de la route
    }
    e.enCours = { de: lieu.statut === 'refuse' ? null : lieu.id, t };

    await auDepart(e, lieu, p, t, dureeMin);
  }
  if (rapide && e.enVoiture && e.cap != null) await regarderDevant(e, rapide, e.cap);
  const nbAvant = e.lieux.filter(surveille).length;
  oublier(e, Date.now());
  // Un repère oublié ne doit plus être surveillé par iOS non plus.
  return parkingChange || e.lieux.filter(surveille).length !== nbAvant ? e : null;
  });
  if (relancer) await demarrerSurveillance(relancer).catch(() => {});
});

/* Filet de sécurité : sortie d'un repère gardé, même si l'app avait été fermée ou le téléphone redémarré. */
TaskManager.defineTask(TACHE_REPERES, async ({ data, error }) => {
  if (error || !data) return;
  const { eventType, region } = data as { eventType: Location.GeofencingEventType; region: Location.LocationRegion };
  // Position FRAÎCHE (la « dernière connue » peut dater de plusieurs heures et tromper le filtre).
  let derniere: Point | undefined;
  try {
    const pos =
      (await Location.getLastKnownPositionAsync({ maxAge: 2 * 60_000, requiredAccuracy: 200 })) ??
      (await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((r) => setTimeout(() => r(null), 8000)),
      ]));
    if (pos) derniere = { lat: pos.coords.latitude, lon: pos.coords.longitude };
  } catch {}
  const relancer = await avecEtat(async (e) => {

  // Zone autour de la voiture : en sortir à pied « arme », y revenir déclenche le contrôle.
  if (region.identifier === 'parking') {
    if (!e.parking) return null;
    if (eventType === Location.GeofencingEventType.Exit) { e.parking.arme = true; return null; }
    if (eventType !== Location.GeofencingEventType.Enter || !e.parking.arme) return null;
    await retourVoiture(e);
    return e;
  }

  if (eventType !== Location.GeofencingEventType.Exit) return null;
  const lieu = e.lieux.find((l) => l.id === region.identifier);
  if (!lieu) return null;
  // iOS signale aussi « dehors » pour chaque zone au moment où on les (ré)inscrit.
  // On ne compte une sortie que si on était vraiment à ce lieu, et qu'on n'y est plus.
  if (!e.ancre || distanceM(e.ancre, lieu) >= RAYON_LIEU_M) return null;
  if (!derniere || distanceM(derniere, lieu) < 250) return null; // pas de position sûre, ou encore sur place
  // Une seule sortie par visite : il faut être revenu au lieu (nouveau repère) pour en compter une autre.
  const deja = e.sorties?.[lieu.id];
  if (deja && e.ancre.depuis <= deja) return null;
  e.sorties = { ...(e.sorties ?? {}), [lieu.id]: Date.now() };
  const ici: Point = derniere ?? { lat: lieu.lat, lon: lieu.lon };
  const dureeMin = e.ancre && distanceM(e.ancre, lieu) < RAYON_LIEU_M ? (Date.now() - e.ancre.depuis) / 60_000 : 0;
  noter(e, `Sortie de ${nomLieu(lieu)}`);
  await auDepart(e, lieu, ici, Date.now(), dureeMin);
  return e;
  });
  void relancer; // ne PAS réinscrire les zones ici : iOS renverrait aussitôt des « sorties » → boucle (bug du 9 déc.)
});

/*
  En roulant (> 50 km/h) : bivio regarde ce qui arrive devant, toutes les minutes (ou chaque km).
  1) Si on sait (ou devine) où tu vas — souvent la maison — on suit l'ITINÉRAIRE réel jusqu'à 40 km devant :
     les virages ne comptent plus, l'alerte part tôt (« Bouchon dans 12 km »).
  2) Sinon, on regarde un couloir de 20 km droit devant, dans ton sens.
  Une seule notification par perturbation, sauf si elle s'aggrave de 10 min ou plus.
*/
async function regarderDevant(e: Etat, ici: Point, direction: number) {
  const t = Date.now();
  if (e.devant && t - e.devant.t < 60_000 && distanceM(e.devant, ici) < 1000) return;
  const vus = Object.fromEntries(Object.entries(e.devant?.vus ?? {}).filter(([, v]) => t - v.t < 3 * 3600_000));
  e.devant = { t, lat: ici.lat, lon: ici.lon, vus };

  const prevenir = async (cle: string, titre: string, corps: string, retard: number) => {
    const vu = vus[cle];
    if (vu && retard < vu.retard + 10) return;
    vus[cle] = { t, retard };
    noter(e, `Devant : ${titre}`);
    await envoyerNotification(titre, corps);
  };
  const km = (x: number) => String(x).replace('.', ',');

  // 1) Le long de l'itinéraire
  const dest = (e.enRoute && e.lieux.find((l) => l.id === e.enRoute!.dest)) || maison(e, ici);
  // On ne suit cet itinéraire que si on roule à peu près vers lui (sinon on regarderait derrière soi).
  const versLui = dest ? Math.abs(((cap(ici, dest) - direction + 540) % 360) - 180) : 180;
  if (dest && distanceM(ici, dest) > 3000 && versLui < 70) {
    try {
      const etat = await verifierTrajet(ici, dest);
      const gros = (etat.devant ?? []).filter((b) => b.km <= 40 && (b.fermee || b.retardMin >= 3 || (b.quoi === 'Accident' && b.retardMin >= 1)));
      for (const b of gros.slice(0, 2)) {
        const endroit = await nomEndroit({ ou: b.ou } as EtatTrajet);
        const titre = b.fermee ? `Route fermée dans ${km(b.km)} km` : `${b.quoi} dans ${km(b.km)} km · +${b.retardMin} min`;
        const corps = [endroit, b.longueurKm ? `${km(b.longueurKm)} km` : '', `${nomLieu(dest)} en ${etat.minutes} min`].filter(Boolean).join(' · ');
        await prevenir(`${b.ou.lat.toFixed(2)},${b.ou.lon.toFixed(2)}`, titre, corps, b.retardMin);
      }
      return;
    } catch (err) {
      noter(e, `Devant : itinéraire indisponible (${err})`);
    }
  }

  // 2) Sans destination : couloir droit devant
  let liste;
  try { liste = await incidentsDevant(ici, direction); } catch (err) { noter(e, `Devant : TomTom injoignable (${err})`); return; }
  for (const inc of liste.slice(0, 2)) {
    const titre = `${inc.quoi} dans ${km(inc.km)} km${!inc.fermee && inc.retardMin >= 1 ? ` · +${inc.retardMin} min` : ''}`;
    const ou = inc.de && inc.vers ? `${inc.de} → ${inc.vers}` : inc.de ?? inc.vers;
    await prevenir(inc.id, titre, [inc.route, ou].filter(Boolean).join(' · ') || 'Devant toi, dans ton sens', inc.retardMin);
  }
}

/* À appeler à chaque ouverture de l'app : relance tout ce qui doit tourner, sans jamais planter. */
let zonesInscrites = '';
let demarrage: Promise<void> | null = null;
/* Un seul démarrage à la fois (l'écran l'appelle parfois plusieurs fois de suite). */
export function demarrerSurveillance(e: Etat): Promise<void> {
  if (!demarrage) demarrage = demarrer(e).finally(() => { demarrage = null; });
  return demarrage;
}
async function demarrer(e: Etat) {
  const bg = await Location.getBackgroundPermissionsAsync();
  if (bg.status !== 'granted') return;

  const deja = await Location.hasStartedLocationUpdatesAsync(TACHE_POSITION).catch(() => false);
  if (!deja) {
    await Location.startLocationUpdatesAsync(TACHE_POSITION, {
      accuracy: Location.Accuracy.Balanced,
      distanceInterval: 150,
      pausesUpdatesAutomatically: false,
      activityType: Location.ActivityType.Other,
      showsBackgroundLocationIndicator: false,
      foregroundService: { notificationTitle: 'bivio', notificationBody: 'Surveille tes trajets' },
    });
  }

  const zones: Location.LocationRegion[] = e.lieux
    .filter(surveille)
    .slice(0, 18) // iOS : 20 zones max par app
    .map((l) => ({ identifier: l.id, latitude: l.lat, longitude: l.lon, radius: 150, notifyOnEnter: false, notifyOnExit: true }));
  if (e.parking) {
    zones.push({ identifier: 'parking', latitude: e.parking.lat, longitude: e.parking.lon, radius: RAYON_PARKING_M, notifyOnEnter: true, notifyOnExit: true });
  }
  // Réinscrire les zones seulement si elles ont changé (chaque inscription fait réagir iOS).
  const sig = JSON.stringify(zones.map((z) => [z.identifier, z.latitude.toFixed(4), z.longitude.toFixed(4)]));
  const actives = await Location.hasStartedGeofencingAsync(TACHE_REPERES).catch(() => false);
  if (zones.length && (sig !== zonesInscrites || !actives)) {
    await Location.startGeofencingAsync(TACHE_REPERES, zones);
    zonesInscrites = sig;
  }

  const inscrite = await TaskManager.isTaskRegisteredAsync(TACHE_HORAIRES).catch(() => false);
  if (!inscrite) await BackgroundTask.registerTaskAsync(TACHE_HORAIRES, { minimumInterval: 15 }).catch(() => {});
}

/*
  Contrôle avant départ : si un horaire tombe dans les 30 prochaines minutes et que tu es au lieu de départ,
  bivio vérifie la route une fois. iOS lance cette tâche quand il veut (environ toutes les 15-30 min) :
  c'est un bonus, le contrôle au moment du départ reste la garantie.
*/
export async function controlerHoraires(e: Etat) {
  const maintenant = Date.now();
  const jour = new Date(maintenant).getDay();
  const m = minutesDe(maintenant);
  const aujourdhui = new Date(maintenant).toDateString();
  for (const h of e.horaires ?? []) {
    if (!h.jours.includes(jour) || h.dernierControle === aujourdhui) continue;
    const avant = h.minute - m;
    if (avant < 0 || avant > 30) continue;
    const de = e.lieux.find((l) => l.id === h.de);
    const vers = e.lieux.find((l) => l.id === h.vers);
    if (!de || !vers) continue;
    if (e.ancre && distanceM(e.ancre, de) > RAYON_LIEU_M) continue; // pas au point de départ
    h.dernierControle = aujourdhui;
    await verifierEtPrevenir(e, de, vers, `Départ ${texteHeure(h.minute)}`);
  }

  // Habitudes apprises : tu pars souvent d'ici vers 16:30 → bivio regarde la route juste avant.
  const ancre = e.ancre;
  if (!ancre || maintenant - ancre.depuis < ARRET_MIN * 60_000) return;
  const ici = lieuProche(e, ancre);
  if (!ici || !surveille(ici)) return;
  for (const d of departsHabituels(e, ici.id, maintenant)) {
    const avant = d.minute - m;
    if (avant < 0 || avant > 30) continue;
    if ((e.horaires ?? []).some((h) => h.de === ici.id && h.vers === d.vers && h.jours.includes(jour))) continue; // déjà géré
    const cle = `${ici.id}>${d.vers}`;
    if (e.avantDepart?.[cle] === aujourdhui) continue;
    const vers = e.lieux.find((l) => l.id === d.vers);
    if (!vers) continue;
    e.avantDepart = { ...(e.avantDepart ?? {}), [cle]: aujourdhui };
    noter(e, `Avant ton départ habituel de ${texteHeure(d.minute)}`);
    await verifierEtPrevenir(e, ici, vers, `Départ vers ${texteHeure(d.minute)}`);
  }
}

TaskManager.defineTask(TACHE_HORAIRES, async () => {
  try {
    await avecEtat((e) => controlerHoraires(e));
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
