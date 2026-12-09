import './src/background'; // déclare les tâches en arrière-plan (doit être importé en premier)

import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  avecEtat, chargerEtat, definirMaison, devinerDestination, effacerEtat, lieuProche, modifierEtat, nomLieu,
  type Etat, type Lieu,
} from './src/apprentissage';
import { controlerHoraires, demarrerSurveillance, envoyerNotification, texteAlerte } from './src/background';
import { EcranLieux } from './src/EcranLieux';
import { appliquerMiseAJour } from './src/version';
import { Bouton, C, Centre, Logo, Page, T } from './src/ui';
import { chargerConfig, effacerConfig, enregistrerConfig, type Config, type Point } from './src/storage';
import { chercherLieu, verifierTrajet, type EtatTrajet, type Resultat } from './src/tomtom';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});


type Droits = { notif: boolean; position: boolean };

async function lireDroits(): Promise<Droits> {
  const [n, p] = await Promise.all([
    Notifications.getPermissionsAsync().catch(() => ({ granted: false })),
    Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'denied' as const })),
  ]);
  return { notif: !!n.granted, position: p.status === 'granted' };
}

export default function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [etat, setEtat] = useState<Etat | null>(null);
  const [droits, setDroits] = useState<Droits>({ notif: true, position: true });
  const [ecran, setEcran] = useState<'accueil' | 'lieux'>('accueil');

  const recharger = useCallback(async () => {
    const [c, e, d] = await Promise.all([chargerConfig(), chargerEtat(), lireDroits()]);
    setConfig(c);
    setEtat(e);
    setDroits(d);
    if (c.autorisationsFaites) {
      demarrerSurveillance(e).catch(() => {});
      // À l'ouverture : un départ prévu bientôt ? On vérifie tout de suite.
      avecEtat((x) => controlerHoraires(x)).catch(() => {});
    }
  }, []);

  useEffect(() => {
    recharger();
    appliquerMiseAJour();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') { recharger(); appliquerMiseAJour(); } });
    return () => sub.remove();
  }, [recharger]);

  if (!config || !etat) return <Centre><ActivityIndicator color={C.encre} /></Centre>;

  if (!etat.lieux.some((l) => l.statut === 'maison')) {
    return <EcranMaison onPoint={async (p, adresse) => setEtat(await modifierEtat((e) => definirMaison(e, p, adresse)))} />;
  }
  const changer = async (f: (e: Etat) => void) => { const e = await modifierEtat(f); setEtat(e); if (config.autorisationsFaites) demarrerSurveillance(e).catch(() => {}); };

  if (!config.habitudesVues) {
    return (
      <EcranLieux
        accueil
        etat={etat}
        onChange={changer}
        onFermer={async () => { const c = { ...config, habitudesVues: true }; await enregistrerConfig(c); setConfig(c); }}
      />
    );
  }
  if (ecran === 'lieux') {
    return (
      <EcranLieux
        etat={etat}
        onChange={changer}
        onFermer={() => setEcran('accueil')}
        onEssai={() => { const { titre, corps } = texteAlerte('Maison', { minutes: 39, normalMinutes: 20, habituelMinutes: 24, retardMinutes: 15, cause: 'Accident', fermee: false, accident: true, alerte: true, seuil: 5, longueurKm: 2.5 }, 'Chexbres', 'Avant de partir'); envoyerNotification(titre, corps); }}
        onReset={() =>
          Alert.alert('Tout effacer ?', 'Ta maison, tes lieux et tes trajets seront effacés.', [
            { text: 'Annuler', style: 'cancel' },
            { text: 'Effacer', style: 'destructive', onPress: async () => { await effacerConfig(); await effacerEtat(); setEcran('accueil'); await recharger(); } },
          ])
        }
      />
    );
  }
  if (!config.autorisationsFaites) {
    return (
      <EcranAutorisations
        onFini={async () => {
          const c = { ...config, autorisationsFaites: true };
          await enregistrerConfig(c);
          await recharger();
        }}
      />
    );
  }
  return (
    <Accueil
      etat={etat}
      droits={droits}
      onChange={changer}
      onLieux={() => setEcran('lieux')}
    />
  );
}

/* ---------- Écrans ---------- */

function EcranMaison({ onPoint }: { onPoint: (p: Point, adresse?: string) => void }) {
  const [charge, setCharge] = useState(false);
  const [erreur, setErreur] = useState('');
  const [texte, setTexte] = useState('');
  const [resultats, setResultats] = useState<Resultat[]>([]);

  const ici = async () => {
    setErreur('');
    setCharge(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { setErreur('Sans ta position, tape plutôt ton adresse.'); return; }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      onPoint({ lat: pos.coords.latitude, lon: pos.coords.longitude });
    } catch {
      setErreur('Position introuvable. Tape plutôt ton adresse.');
    } finally {
      setCharge(false);
    }
  };

  const chercher = async () => {
    if (texte.trim().length < 3) return;
    setErreur('');
    try {
      const r = await chercherLieu(texte.trim());
      setResultats(r);
      if (!r.length) setErreur('Rien trouvé. Ajoute la ville.');
    } catch {
      setErreur('Recherche indisponible. Utilise « Je suis à la maison ».');
    }
  };

  return (
    <Page>
      <Logo />
      <View style={{ flex: 1, justifyContent: 'center', gap: 16 }}>
        <Text style={T.titre}>Où habites-tu ?</Text>
        <Text style={T.sousTitre}>C'est tout ce qu'on te demande.</Text>
        <TextInput
          value={texte}
          onChangeText={setTexte}
          onSubmitEditing={chercher}
          placeholder="Rue, ville…"
          placeholderTextColor="#9A9DA3"
          returnKeyType="search"
          style={{ height: 56, borderRadius: 18, backgroundColor: C.blanc, paddingHorizontal: 18, fontSize: 17, color: C.encre }}
        />
        {resultats.map((r, i) => (
          <Pressable key={i} onPress={() => onPoint(r.point, [r.nom, r.detail].filter(Boolean).join(', '))} style={({ pressed }) => ({ borderRadius: 18, backgroundColor: C.blanc, padding: 16, opacity: pressed ? 0.6 : 1 })}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: C.encre }}>{r.nom}</Text>
            {r.detail ? <Text style={{ fontSize: 14, color: C.gris, marginTop: 2 }}>{r.detail}</Text> : null}
          </Pressable>
        ))}
      </View>
      {erreur ? <Text style={[T.sousTitre, { color: C.rouge, textAlign: 'center' }]}>{erreur}</Text> : null}
      <Bouton texte={charge ? '…' : 'Je suis à la maison'} onPress={ici} clair />
    </Page>
  );
}

/* Ne bloque jamais : on demande, on passe à la suite quoi qu'il arrive. */
function EcranAutorisations({ onFini }: { onFini: () => void }) {
  const [etape, setEtape] = useState(0);
  const [ok, setOk] = useState({ notif: false, position: false });

  // iOS pose la 2e question (« Toujours ») parfois après coup : on relit l'état réel à chaque retour dans l'app.
  const relire = useCallback(async () => {
    const d = await lireDroits();
    setOk({ notif: d.notif, position: d.position });
  }, []);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') relire(); });
    return () => sub.remove();
  }, [relire]);

  const suivant = async () => {
    if (etape === 0) {
      await Notifications.requestPermissionsAsync().catch(() => null);
      await relire();
      setEtape(1);
      return;
    }
    if (etape === 1) {
      const fg = await Location.requestForegroundPermissionsAsync().catch(() => ({ status: 'denied' as const }));
      if (fg.status === 'granted') await Location.requestBackgroundPermissionsAsync().catch(() => null);
      await relire();
      setTimeout(relire, 1500);
      setEtape(2);
      return;
    }
    onFini();
  };

  const texte = etape === 0 ? 'Autoriser les notifications' : etape === 1 ? 'Autoriser la position' : "C'est parti";

  return (
    <Page>
      <Logo />
      <View style={{ flex: 1, justifyContent: 'center', gap: 28 }}>
        <View style={{ gap: 12 }}>
          <Text style={T.titre}>Deux oui,{'\n'}une seule fois.</Text>
          <Text style={T.sousTitre}>Rien ne quitte ton téléphone.</Text>
        </View>
        <View style={{ gap: 10 }}>
          <Ligne texte="Notifications" etat={ok.notif ? 'ok' : etape > 0 ? 'non' : 'actif'} />
          <Ligne texte="Position" etat={ok.position ? 'ok' : etape > 1 ? 'non' : etape === 1 ? 'actif' : 'attente'} detail="Toujours" />
        </View>
        {etape === 1 && !ok.position ? (
          <Text style={T.sousTitre}>iPhone pose 2 questions : réponds « Lorsque l'app est active », puis « Toujours autoriser ».</Text>
        ) : null}
      </View>
      <Bouton texte={texte} onPress={suivant} />
    </Page>
  );
}

function Accueil({ etat, droits, onChange, onLieux }: { etat: Etat; droits: Droits; onChange: (f: (e: Etat) => void) => void; onLieux: () => void }) {
  const [ici, setIci] = useState<Point | null>(null);
  const [trajet, setTrajet] = useState<EtatTrajet | null>(null);
  const [charge, setCharge] = useState(false);
  const [erreur, setErreur] = useState('');
  const [endroit, setEndroit] = useState<string | undefined>();

  const depart = ici ? lieuProche(etat, ici) : undefined;
  const dureeIci = ici && etat.ancre ? (Date.now() - etat.ancre.depuis) / 60_000 : 0;
  const dest = ici ? devinerDestination(etat, depart, ici, Date.now(), dureeIci) : undefined;
  const appris = new Set(etat.trajets.filter((tr) => etat.lieux.some((l) => l.id === tr.vers && (l.statut === 'maison' || l.statut === 'garde'))).map((tr) => `${tr.de}>${tr.vers}`)).size;

  const actualiser = useCallback(async () => {
    setErreur('');
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      setIci(p);
      const d = devinerDestination(etat, lieuProche(etat, p), p, Date.now(), etat.ancre ? (Date.now() - etat.ancre.depuis) / 60_000 : 0);
      if (!d) { setTrajet(null); return; }
      setCharge(true);
      const t = await verifierTrajet(p, d);
      setTrajet(t);
      setEndroit(undefined);
      if (t.alerte && t.ou) {
        Location.reverseGeocodeAsync({ latitude: t.ou.lat, longitude: t.ou.lon })
          .then(([a]) => setEndroit(a?.city || a?.district || undefined)).catch(() => {});
      }
    } catch {
      setErreur('Pas de réponse pour le moment.');
    } finally {
      setCharge(false);
    }
  }, [etat]);

  // Une seule fois à l'ouverture (sinon chaque changement d'écran rappelait TomTom).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { actualiser(); }, []);

  const alerte = trajet?.alerte;

  return (
    <Page refresh={dest ? { actif: charge, onRefresh: actualiser } : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Logo />
        <Pressable onPress={onLieux} hitSlop={8} style={({ pressed }) => ({ height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: C.blanc, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: C.encre }}>Lieux</Text>
        </Pressable>
      </View>

      {!droits.notif ? <Manque texte="Notifications coupées" /> : null}
      {!droits.position ? <Manque texte="Position « Toujours » coupée" /> : null}


      {dest ? (
        <>
          <View style={{ gap: 6 }}>
            <Text style={s.etiquette}>Vers {nomLieu(dest)}</Text>
            {trajet ? (
              <Pressable onPress={actualiser} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
                <Text style={[s.grand, alerte && { color: C.rouge }]}>{alerte ? `+${trajet.retardMinutes} min` : 'Fluide'}</Text>
                <Text style={s.duree}>{trajet.minutes} min</Text>
              </Pressable>
            ) : (
              <Text style={[s.grand, { color: '#B3B1AA' }]}>{charge ? '…' : '—'}</Text>
            )}
            {trajet ? <Text style={T.sousTitre}>{alerte ? `d'habitude ${trajet.habituelMinutes} min` : `comme d'habitude`}</Text> : null}
          </View>
          {/* Le trajet en une ligne : noire si tout va bien, avec la perturbation posée dessus sinon. */}
          <View style={{ flex: 1, minHeight: 240, paddingVertical: 8, paddingLeft: 4 }}>
            <Noeud texte={depart ? nomLieu(depart) : 'Ici'} plein />
            {alerte && trajet ? (
              <>
                <View style={{ flex: 2, width: 3, marginLeft: 8.5, backgroundColor: C.encre }} />
                <View style={{ flex: 1, width: 7, marginLeft: 6.5, backgroundColor: C.rouge, borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, marginLeft: -4 }}>
                  <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: C.rouge, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: C.fond }}>
                    <Text style={{ color: C.blanc, fontWeight: '800', fontSize: 13 }}>!</Text>
                  </View>
                  <View style={{ flexShrink: 1, backgroundColor: C.blanc, borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, gap: 2 }}>
                    <Text style={{ fontSize: 17, fontWeight: '700', color: C.rouge }}>{trajet.fermee ? 'Route fermée' : trajet.cause ?? 'Bouchon'}</Text>
                    {endroit || trajet.longueurKm ? (
                      <Text style={{ fontSize: 14, color: C.gris }}>{[endroit, trajet.longueurKm && trajet.longueurKm >= 1 ? `${String(trajet.longueurKm).replace('.', ',')} km` : ''].filter(Boolean).join(' · ')}</Text>
                    ) : null}
                  </View>
                </View>
                <View style={{ flex: 1, width: 7, marginLeft: 6.5, backgroundColor: C.rouge, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 }} />
                <View style={{ flex: 2, width: 3, marginLeft: 8.5, backgroundColor: C.encre }} />
              </>
            ) : (
              <View style={{ flex: 1, width: 3, marginLeft: 8.5, backgroundColor: C.encre, borderRadius: 2 }} />
            )}
            <Noeud texte={nomLieu(dest)} />
          </View>
        </>
      ) : (
        <View style={{ flex: 1, gap: 32, justifyContent: 'center' }}>
          <View style={{ gap: 10 }}>
            <Text style={T.titre}>Rien à faire.</Text>
            <Text style={T.sousTitre}>bivio s'occupe de tout.</Text>
          </View>
          <View style={{ gap: 14 }}>
            <Etape n={1} texte="Tu roules comme d'habitude." />
            <Etape n={2} texte="bivio retient tes trajets." badge={appris ? `${appris} appris` : undefined} />
            <Etape n={3} texte="Il te prévient s'il y a un bouchon." />
          </View>
        </View>
      )}

      {erreur ? <Text style={[T.sousTitre, { color: C.rouge }]}>{erreur}</Text> : null}

    </Page>
  );
}

function Etape({ n, texte, badge }: { n: number; texte: string; badge?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: C.blanc, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontSize: 15, fontWeight: '700', color: C.encre }}>{n}</Text>
      </View>
      <Text style={{ flex: 1, fontSize: 17, lineHeight: 23, color: C.encre }}>{texte}</Text>
      {badge ? <Text style={{ fontSize: 13, fontWeight: '600', color: C.blanc, backgroundColor: C.encre, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 11, overflow: 'hidden' }}>{badge}</Text> : null}
    </View>
  );
}

function Manque({ texte }: { texte: string }) {
  return (
    <View style={{ backgroundColor: C.blanc, borderRadius: 20, padding: 12, paddingLeft: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ flex: 1, fontSize: 16, fontWeight: '600', color: C.rouge }}>{texte}</Text>
      <Pressable onPress={() => Linking.openSettings()} style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: C.encre, justifyContent: 'center' }}>
        <Text style={{ color: C.blanc, fontSize: 15, fontWeight: '600' }}>Activer</Text>
      </Pressable>
    </View>
  );
}

/* ---------- Petits composants ---------- */

function Ligne({ texte, etat, detail }: { texte: string; etat: 'ok' | 'actif' | 'attente' | 'non'; detail?: string }) {
  return (
    <View style={{ height: 64, borderRadius: 20, backgroundColor: C.blanc, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', borderWidth: etat === 'actif' ? 2 : 0, borderColor: C.encre, opacity: etat === 'attente' ? 0.55 : 1 }}>
      <Text style={{ flex: 1, fontSize: 17, fontWeight: '600', color: C.encre }}>{texte}</Text>
      {etat === 'ok' ? (
        <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: C.encre, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: C.blanc, fontWeight: '700' }}>✓</Text>
        </View>
      ) : etat === 'non' ? (
        <Pressable onPress={() => Linking.openSettings()}><Text style={{ fontSize: 14, fontWeight: '600', color: C.gris }}>Réglages ›</Text></Pressable>
      ) : etat === 'actif' && detail ? (
        <Text style={{ fontSize: 13, fontWeight: '600', color: C.blanc, backgroundColor: C.encre, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, overflow: 'hidden' }}>{detail}</Text>
      ) : (
        <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: '#D6D4CD' }} />
      )}
    </View>
  );
}

function Noeud({ texte, plein }: { texte: string; plein?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: plein ? C.encre : C.fond, borderWidth: plein ? 0 : 3, borderColor: C.encre }} />
      <Text style={{ fontSize: 17, fontWeight: '600', color: C.encre }}>{texte}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  etiquette: { fontSize: 15, fontWeight: '500', color: C.gris },
  grand: { fontSize: 64, lineHeight: 68, fontWeight: '700', color: C.encre, letterSpacing: -2.5 },
  duree: { fontSize: 24, fontWeight: '600', color: C.gris },
});
