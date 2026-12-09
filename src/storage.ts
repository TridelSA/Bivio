import AsyncStorage from '@react-native-async-storage/async-storage';

export type Point = { lat: number; lon: number };
export type Config = { autorisationsFaites?: boolean; habitudesVues?: boolean };

const CLE_CONFIG = 'bivio.config';

export async function chargerConfig(): Promise<Config> {
  try {
    const brut = await AsyncStorage.getItem(CLE_CONFIG);
    return brut ? (JSON.parse(brut) as Config) : {};
  } catch {
    return {};
  }
}

export async function enregistrerConfig(config: Config): Promise<void> {
  await AsyncStorage.setItem(CLE_CONFIG, JSON.stringify(config));
}

export async function effacerConfig(): Promise<void> {
  await AsyncStorage.removeItem(CLE_CONFIG);
}
