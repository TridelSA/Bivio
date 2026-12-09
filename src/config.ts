// Aucun secret ici : la clé TomTom vient d'Expo (variable EXPO_PUBLIC_TOMTOM_KEY, environnement preview)
// ou, sur un PC, du fichier .env (jamais envoyé sur GitHub).
export const TOMTOM_KEY = process.env.EXPO_PUBLIC_TOMTOM_KEY ?? '';
export const RAYON_LIEU = 250;
export const PAUSE_ENTRE_ALERTES_MIN = 30;
