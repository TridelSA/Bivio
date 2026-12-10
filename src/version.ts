import * as Updates from 'expo-updates';

/* Numéro affiché en bas de l'écran Lieux. À augmenter de 1 à chaque envoi sur GitHub. */
export const VERSION = 18;

export function texteVersion(): string {
  const d = Updates.createdAt;
  if (!d || Updates.isEmbeddedLaunch) return `bivio ${VERSION}`;
  const jour = `${d.getDate()}.${d.getMonth() + 1}`;
  const heure = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `bivio ${VERSION} · ${jour} ${heure}`;
}

/*
  Mise à jour sans rien faire : à l'ouverture (ou au retour dans l'app), bivio regarde s'il y a du nouveau,
  le télécharge et redémarre aussitôt dessus. Une seule ouverture suffit.
*/
let enCours = false;
export async function appliquerMiseAJour() {
  if (__DEV__ || enCours || !Updates.isEnabled) return;
  enCours = true;
  try {
    const r = await Updates.checkForUpdateAsync();
    if (r.isAvailable) {
      await Updates.fetchUpdateAsync();
      await Updates.reloadAsync();
    }
  } catch {} finally { enCours = false; }
}
