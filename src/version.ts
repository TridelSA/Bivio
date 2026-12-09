import * as Updates from 'expo-updates';

/* Numéro affiché en bas de l'écran Lieux. À augmenter de 1 à chaque envoi sur GitHub. */
export const VERSION = 13;

export function texteVersion(): string {
  const d = Updates.createdAt;
  if (!d || Updates.isEmbeddedLaunch) return `bivio ${VERSION}`;
  const jour = `${d.getDate()}.${d.getMonth() + 1}`;
  const heure = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `bivio ${VERSION} · ${jour} ${heure}`;
}
