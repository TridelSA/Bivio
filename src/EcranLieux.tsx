import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, Switch, Text, TextInput, View } from 'react-native';
import {
  ajouterHoraire, ajouterLieu, deplacerLieu, nomLieu, supprimerHoraire, supprimerLieu, texteHeure,
  type Etat, type Lieu,
} from './apprentissage';
import type { Point } from './storage';
import { chercherLieu, type Resultat } from './tomtom';
import { Bouton, C, Logo, Page, Retour, T } from './ui';
import { texteVersion } from './version';
const JOURS = ['D', 'L', 'M', 'M', 'J', 'V', 'S']; // index = getDay()
const ORDRE = [1, 2, 3, 4, 5, 6, 0];                // lundi d'abord
const NOMS_JOURS = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'];

export function texteJours(j: number[]) {
  const s = [...j].sort((a, b) => ORDRE.indexOf(a) - ORDRE.indexOf(b));
  if (s.length === 7) return 'tous les jours';
  if (s.length === 5 && [1, 2, 3, 4, 5].every((x) => s.includes(x))) return 'lun–ven';
  if (s.length === 2 && s.includes(0) && s.includes(6)) return 'week-end';
  return s.map((x) => NOMS_JOURS[x]).join(' ');
}

type Props = {
  etat: Etat;
  onChange: (f: (e: Etat) => void) => void;
  onFermer: () => void;
  accueil?: boolean; // première fois : textes d'introduction
  onEssai?: () => void;
  onReset?: () => void;
};

export function EcranLieux({ etat, onChange, onFermer, accueil, onEssai, onReset }: Props) {
  const lieux = etat.lieux.filter((l) => l.statut === 'maison' || l.statut === 'garde');
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [ajout, setAjout] = useState(false);
  const [ajoutHoraire, setAjoutHoraire] = useState(false);
  const [journal, setJournal] = useState(false);
  const [import_, setImport] = useState<string | null>(null);

  return (
    <Page>
      {accueil ? (
        <>
          <Logo />
          <View style={{ gap: 10 }}>
            <Text style={T.titre}>Tes habitudes ?</Text>
            <Text style={T.sousTitre}>Facultatif. Sinon, bivio les apprend tout seul.</Text>
          </View>
        </>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Retour onPress={onFermer} />
          <Text style={{ fontSize: 32, fontWeight: '700', color: C.encre, letterSpacing: -0.8 }}>Tes lieux</Text>
        </View>
      )}

      {/* Lieux */}
      <View style={{ gap: 8 }}>
        {lieux.map((l) => (
          <View key={l.id} style={{ backgroundColor: C.blanc, borderRadius: 18, overflow: 'hidden' }}>
            <Pressable onPress={() => setOuvert(ouvert === l.id ? null : l.id)} style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16 }}>
              <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: l.statut === 'maison' ? C.encre : C.fond, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontWeight: '700', color: l.statut === 'maison' ? C.blanc : C.encre }}>{nomLieu(l).slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1, paddingVertical: 10, gap: 1 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: C.encre }}>{nomLieu(l)}{!l.manuel && l.statut !== 'maison' ? <Text style={{ fontSize: 13, fontWeight: '400', color: C.gris }}>  appris</Text> : null}</Text>
                <Adresse lieu={l} />
              </View>
              <Text style={{ fontSize: 22, color: C.pale, transform: [{ rotate: ouvert === l.id ? '90deg' : '0deg' }] }}>›</Text>
            </Pressable>
            {ouvert === l.id ? (
              <EditionLieu
                lieu={l}
                seuleMaison={l.statut === 'maison' && etat.lieux.filter((x) => x.statut === 'maison').length === 1}
                onRenommer={(nom) => onChange((e) => { const x = e.lieux.find((y) => y.id === l.id); if (x) { x.nom = nom; x.manuel = true; } })}
                onDeplacer={(p, adresse) => onChange((e) => deplacerLieu(e, l.id, p, adresse))}
                onSupprimer={() => { setOuvert(null); onChange((e) => supprimerLieu(e, l.id)); }}
              />
            ) : null}
          </View>
        ))}
        {ajout ? (
          <AjoutLieu onAnnuler={() => setAjout(false)} onAjouter={(p, nom, maison, adresse) => { setAjout(false); onChange((e) => { ajouterLieu(e, p, nom, maison, adresse); }); }} />
        ) : (
          <Pressable onPress={() => setAjout(true)} style={{ height: 52, borderRadius: 18, borderWidth: 2, borderStyle: 'dashed', borderColor: '#CFCCC4', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: C.gris }}>+ Ajouter un lieu</Text>
          </Pressable>
        )}
      </View>

      {/* Horaires */}
      <View style={{ gap: 8 }}>
        <Text style={T.section}>Horaires</Text>
        {(etat.horaires ?? []).map((h) => {
          const de = etat.lieux.find((l) => l.id === h.de);
          const vers = etat.lieux.find((l) => l.id === h.vers);
          if (!de || !vers) return null;
          return (
            <View key={h.id} style={{ backgroundColor: C.blanc, borderRadius: 18, padding: 14, paddingLeft: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 16, fontWeight: '600', color: C.encre }}>{nomLieu(de)} → {nomLieu(vers)}</Text>
                <Text style={{ fontSize: 14, color: C.gris }}>{texteJours(h.jours)} · {texteHeure(h.minute)}{h.ajuste ? ' · ajusté' : ''}</Text>
              </View>
              <Pressable onPress={() => onChange((e) => supprimerHoraire(e, h.id))} accessibilityLabel="Supprimer l'horaire" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 22, color: C.gris }}>×</Text>
              </Pressable>
            </View>
          );
        })}
        {ajoutHoraire ? (
          <AjoutHoraire
            lieux={lieux}
            onAnnuler={() => setAjoutHoraire(false)}
            onAjouter={(de, vers, jours, minute) => { setAjoutHoraire(false); onChange((e) => ajouterHoraire(e, de, vers, jours, minute)); }}
          />
        ) : lieux.length >= 2 ? (
          <Pressable onPress={() => setAjoutHoraire(true)} style={{ height: 52, borderRadius: 18, borderWidth: 2, borderStyle: 'dashed', borderColor: '#CFCCC4', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: C.gris }}>+ Ajouter un horaire</Text>
          </Pressable>
        ) : (
          <Text style={{ fontSize: 14, color: C.gris }}>Ajoute d'abord un deuxième lieu.</Text>
        )}

        {(etat.horaires ?? []).length ? (
        <View style={{ backgroundColor: C.blanc, borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: C.encre }}>Ajuster les horaires tout seul</Text>
            <Text style={{ fontSize: 13, color: C.gris }}>D'après tes vrais départs.</Text>
          </View>
          <Switch value={etat.autoAjuste !== false} onValueChange={(v) => onChange((e) => { e.autoAjuste = v; })} />
        </View>
        ) : null}
      </View>

      <View style={{ flexGrow: 1 }} />
      {accueil ? <Bouton texte="Continuer" onPress={onFermer} /> : (
        /* Outils de test, discrets, tout en bas */
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 4 }}>
          <Lien texte={journal ? 'Masquer le journal' : 'Journal'} onPress={() => setJournal((j) => !j)} />
          <Lien texte="Exporter" onPress={() => Share.share({ message: JSON.stringify({ ...etat, journal: [] }) })} />
          <Lien texte="Importer" onPress={() => setImport(import_ === null ? '' : null)} />
          {onEssai ? <Lien texte="Essayer une alerte" onPress={onEssai} /> : null}
          {onReset ? <Lien texte="Tout effacer" onPress={onReset} /> : null}
        </View>
      )}
      {!accueil ? <Text style={{ textAlign: 'center', fontSize: 12, color: C.pale, marginTop: -16 }}>{texteVersion()}</Text> : null}
      {journal ? (
        <View style={{ backgroundColor: C.blanc, borderRadius: 18, padding: 16, gap: 8 }}>
          {(etat.journal ?? []).length === 0 ? <Text style={{ fontSize: 14, color: C.gris }}>Rien pour l'instant.</Text> : null}
          {(etat.journal ?? []).slice(0, 40).map((l, i) => (
            <Text key={i} style={{ fontSize: 13, lineHeight: 18, color: C.encre }}>
              <Text style={{ color: C.gris }}>{new Date(l.t).toLocaleString('fr-CH', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}  </Text>
              {l.m}
            </Text>
          ))}
        </View>
      ) : null}
      {import_ !== null ? (
        <View style={{ backgroundColor: C.blanc, borderRadius: 18, padding: 16, gap: 10 }}>
          <TextInput value={import_} onChangeText={setImport} placeholder="Colle ici le texte exporté" placeholderTextColor="#9A9DA3" multiline style={[champ, { height: 96, paddingTop: 12 }]} />
          <Petit
            texte="Remplacer mes habitudes"
            onPress={() => {
              try {
                const x = JSON.parse(import_);
                if (!Array.isArray(x.lieux) || !Array.isArray(x.trajets)) throw new Error();
                onChange((e) => { for (const k of Object.keys(e)) delete (e as any)[k]; Object.assign(e, x); });
                setImport(null);
              } catch {
                Alert.alert('Texte illisible', 'Colle le texte exporté en entier.');
              }
            }}
          />
        </View>
      ) : null}
      {journal ? (
        <View style={{ backgroundColor: C.blanc, borderRadius: 18, padding: 16, gap: 8 }}>
          {(etat.journal ?? []).length === 0 ? <Text style={{ fontSize: 14, color: C.gris }}>Rien pour l'instant.</Text> : null}
          {(etat.journal ?? []).slice(0, 40).map((l, i) => (
            <Text key={i} style={{ fontSize: 13, lineHeight: 18, color: C.encre }}>
              <Text style={{ color: C.gris }}>{new Date(l.t).toLocaleString('fr-CH', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}  </Text>
              {l.m}
            </Text>
          ))}
        </View>
      ) : null}
    </Page>
  );
}

/* ---------- Modifier un lieu ---------- */

function EditionLieu({ lieu, seuleMaison, onRenommer, onDeplacer, onSupprimer }: {
  lieu: Lieu; seuleMaison: boolean; onRenommer: (n: string) => void; onDeplacer: (p: Point, adresse?: string) => void; onSupprimer: () => void;
}) {
  const [nom, setNom] = useState(nomLieu(lieu));
  const [deplacer, setDeplacer] = useState(false);
  return (
    <View style={{ padding: 16, paddingTop: 4, gap: 10, borderTopWidth: 1, borderTopColor: C.ligne }}>
      <Text style={etiquette}>Nom</Text>
      <TextInput value={nom} onChangeText={setNom} onEndEditing={() => nom.trim() && onRenommer(nom.trim())} style={champ} />
      {deplacer ? (
        <>
          <Text style={etiquette}>Nouvelle adresse</Text>
          <ChoixPosition onPoint={(p, adresse) => { setDeplacer(false); onDeplacer(p, adresse); }} />
          <Petit texte="Annuler" onPress={() => setDeplacer(false)} />
        </>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Petit texte="Changer l'adresse" onPress={() => setDeplacer(true)} />
          {!seuleMaison ? (
            <Petit
              texte="Supprimer"
              rouge
              onPress={() => Alert.alert(`Supprimer ${nomLieu(lieu)} ?`, 'Ses trajets et horaires seront effacés.', [
                { text: 'Annuler', style: 'cancel' },
                { text: 'Supprimer', style: 'destructive', onPress: onSupprimer },
              ])}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

/* ---------- Ajouter un lieu ---------- */

function AjoutLieu({ onAjouter, onAnnuler }: { onAjouter: (p: Point, nom: string, maison: boolean, adresse?: string) => void; onAnnuler: () => void }) {
  const [nom, setNom] = useState('');
  const [maison, setMaison] = useState(false);
  return (
    <View style={{ backgroundColor: C.blanc, borderRadius: 18, padding: 16, gap: 12 }}>
      <TextInput value={nom} onChangeText={setNom} placeholder="Nom (Grimpe, Parents, Chalet…)" placeholderTextColor="#9A9DA3" style={champ} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Puce texte="Lieu" actif={!maison} onPress={() => setMaison(false)} />
        <Puce texte="Maison" actif={maison} onPress={() => setMaison(true)} />
      </View>
      <ChoixPosition onPoint={(p, adresse) => onAjouter(p, nom.trim() || (maison ? 'Maison' : 'Lieu'), maison, adresse)} />
      <Petit texte="Annuler" onPress={onAnnuler} />
    </View>
  );
}

/* Choisir un endroit : recherche d'adresse ou position actuelle. */
function ChoixPosition({ onPoint }: { onPoint: (p: Point, adresse?: string) => void }) {
  const [texte, setTexte] = useState('');
  const [res, setRes] = useState<Resultat[]>([]);
  const [msg, setMsg] = useState('');
  const chercher = async () => {
    if (texte.trim().length < 3) return;
    setMsg('');
    try {
      const r = await chercherLieu(texte.trim());
      setRes(r);
      if (!r.length) setMsg('Rien trouvé. Ajoute la ville.');
    } catch {
      setMsg('Recherche indisponible.');
    }
  };
  const ici = async () => {
    setMsg('');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') { setMsg('Sans ta position, tape plutôt l\'adresse.'); return; }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      onPoint({ lat: pos.coords.latitude, lon: pos.coords.longitude });
    } catch {
      setMsg('Position introuvable.');
    }
  };
  return (
    <View style={{ gap: 8 }}>
      <TextInput value={texte} onChangeText={setTexte} onSubmitEditing={chercher} placeholder="Adresse ou nom du lieu" placeholderTextColor="#9A9DA3" returnKeyType="search" style={champ} />
      {res.map((r, i) => (
        <Pressable key={i} onPress={() => onPoint(r.point, [r.nom, r.detail].filter(Boolean).join(', '))} style={{ padding: 12, borderRadius: 14, backgroundColor: C.fond }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: C.encre }}>{r.nom}</Text>
          {r.detail ? <Text style={{ fontSize: 13, color: C.gris }}>{r.detail}</Text> : null}
        </Pressable>
      ))}
      {msg ? <Text style={{ fontSize: 14, color: C.rouge }}>{msg}</Text> : null}
      <Petit texte="Je suis ici" onPress={ici} />
    </View>
  );
}

/* ---------- Ajouter un horaire ---------- */

function AjoutHoraire({ lieux, onAjouter, onAnnuler }: {
  lieux: Lieu[]; onAjouter: (de: string, vers: string, jours: number[], minute: number) => void; onAnnuler: () => void;
}) {
  const [de, setDe] = useState(lieux.find((l) => l.statut === 'maison')?.id ?? lieux[0]?.id);
  const [vers, setVers] = useState(lieux.find((l) => l.id !== de)?.id);
  const [jours, setJours] = useState<number[]>([1]);
  const [minute, setMinute] = useState(17 * 60);
  const basculer = (j: number) => setJours((x) => (x.includes(j) ? x.filter((y) => y !== j) : [...x, j]));
  const pret = de && vers && de !== vers && jours.length > 0;
  return (
    <View style={{ backgroundColor: C.blanc, borderRadius: 18, padding: 16, gap: 14 }}>
      <Text style={etiquette}>Je pars de</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {lieux.map((l) => <Puce key={l.id} texte={nomLieu(l)} actif={de === l.id} onPress={() => setDe(l.id)} />)}
      </View>
      <Text style={etiquette}>pour aller à</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {lieux.filter((l) => l.id !== de).map((l) => <Puce key={l.id} texte={nomLieu(l)} actif={vers === l.id} onPress={() => setVers(l.id)} />)}
      </View>
      <Text style={etiquette}>le</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {ORDRE.map((j) => (
          <Pressable key={j} onPress={() => basculer(j)} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: jours.includes(j) ? C.encre : C.fond }}>
            <Text style={{ fontWeight: '700', color: jours.includes(j) ? C.blanc : C.encre }}>{JOURS[j]}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={etiquette}>vers</Text>
      <ChoixHeure minute={minute} onChange={setMinute} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Petit texte="Annuler" onPress={onAnnuler} />
        <Pressable disabled={!pret} onPress={() => pret && onAjouter(de!, vers!, jours, minute)} style={{ flex: 1, height: 44, borderRadius: 22, backgroundColor: pret ? C.encre : '#B3B1AA', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: C.blanc }}>Ajouter</Text>
        </Pressable>
      </View>
    </View>
  );
}

/* ---------- Petits éléments ---------- */

function Puce({ texte, actif, onPress }: { texte: string; actif: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, justifyContent: 'center', backgroundColor: actif ? C.encre : C.fond }}>
      <Text style={{ fontSize: 15, fontWeight: '600', color: actif ? C.blanc : C.encre }}>{texte}</Text>
    </Pressable>
  );
}

function Lien({ texte, onPress }: { texte: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ padding: 8 }}>
      <Text style={{ fontSize: 13, color: C.gris }}>{texte}</Text>
    </Pressable>
  );
}

function Petit({ texte, onPress, rouge }: { texte: string; onPress: () => void; rouge?: boolean }) {
  return (
    <Pressable onPress={onPress} style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, justifyContent: 'center', backgroundColor: C.fond }}>
      <Text style={{ fontSize: 15, fontWeight: '600', color: rouge ? C.rouge : C.encre }}>{texte}</Text>
    </Pressable>
  );
}

const champ = { height: 48, borderRadius: 14, backgroundColor: C.fond, paddingHorizontal: 14, fontSize: 16, color: C.encre } as const;
const etiquette = { fontSize: 14, fontWeight: '600', color: C.gris } as const;

/* L'heure en deux touches : l'heure (bande qui défile), puis les minutes. */
function ChoixHeure({ minute, onChange }: { minute: number; onChange: (m: number) => void }) {
  const h = Math.floor(minute / 60);
  const mm = minute % 60;
  const HEURES = Array.from({ length: 24 }, (_, i) => (i + 5) % 24); // de 5h à 4h
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ fontSize: 36, fontWeight: '700', color: C.encre, textAlign: 'center' }}>{texteHeure(minute)}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentOffset={{ x: Math.max(0, HEURES.indexOf(h) - 2) * 52, y: 0 }} contentContainerStyle={{ gap: 6 }}>
        {HEURES.map((x) => (
          <Pressable key={x} onPress={() => onChange(x * 60 + mm)} style={{ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: x === h ? C.encre : C.fond }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: x === h ? C.blanc : C.encre }}>{x}h</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {[0, 15, 30, 45].map((x) => (
          <Pressable key={x} onPress={() => onChange(h * 60 + x)} style={{ flex: 1, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: x === mm ? C.encre : C.fond }}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: x === mm ? C.blanc : C.encre }}>:{String(x).padStart(2, '0')}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/* L'adresse d'un lieu, en petit sous son nom. Celle choisie, sinon retrouvée d'après le point. */
function Adresse({ lieu }: { lieu: Lieu }) {
  const [texte, setTexte] = useState(lieu.adresse ?? '');
  useEffect(() => {
    if (lieu.adresse) { setTexte(lieu.adresse); return; }
    let vivant = true;
    Location.reverseGeocodeAsync({ latitude: lieu.lat, longitude: lieu.lon })
      .then(([a]) => {
        if (!vivant || !a) return;
        const rue = [a.street, a.streetNumber].filter(Boolean).join(' ');
        const ville = [a.postalCode, a.city].filter(Boolean).join(' ');
        setTexte([rue, ville].filter(Boolean).join(', '));
      })
      .catch(() => {});
    return () => { vivant = false; };
  }, [lieu.adresse, lieu.lat, lieu.lon]);
  return texte ? <Text numberOfLines={1} style={{ fontSize: 13, color: C.gris }}>{texte}</Text> : null;
}
