import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';

/* Une seule source pour les couleurs et les briques de base : tous les écrans se ressemblent. */
export const C = { fond: '#F5F4F0', encre: '#15171C', gris: '#5F636B', rouge: '#D52B1E', blanc: '#FFFFFF', clair: '#E9E7E1', ligne: '#E4E2DC', pale: '#9A9DA3' };

export const T = {
  titre: { fontSize: 40, lineHeight: 42, fontWeight: '700', color: C.encre, letterSpacing: -1.2 },
  sousTitre: { fontSize: 17, lineHeight: 24, color: C.gris },
  section: { fontSize: 22, fontWeight: '700', color: C.encre, letterSpacing: -0.4 },
} as const;

export function Page({ children, refresh }: { children: ReactNode; refresh?: { actif: boolean; onRefresh: () => void } }) {
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ backgroundColor: C.fond }}
      refreshControl={refresh ? <RefreshControl refreshing={refresh.actif} onRefresh={refresh.onRefresh} tintColor={C.gris} /> : undefined} contentContainerStyle={{ flexGrow: 1, padding: 24, paddingTop: 64, paddingBottom: 40, gap: 24 }}>
      <StatusBar style="dark" />
      {children}
    </ScrollView>
  );
}

export function Centre({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.fond }}>{children}</View>;
}

export function Logo() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ width: 30, height: 30, borderRadius: 8, backgroundColor: C.rouge, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', left: 13, top: 4, width: 4, height: 22, backgroundColor: C.blanc }} />
        <View style={{ position: 'absolute', left: 4, top: 13, width: 12, height: 4, backgroundColor: C.blanc }} />
        <View style={{ position: 'absolute', left: 14, top: 8.5, width: 12, height: 4, backgroundColor: C.blanc, transform: [{ rotate: '-41deg' }] }} />
      </View>
      <Text style={{ fontSize: 20, fontWeight: '700', color: C.encre, letterSpacing: -0.4 }}>bivio</Text>
    </View>
  );
}

export function Bouton({ texte, onPress, clair, style }: { texte: string; onPress: () => void; clair?: boolean; style?: object }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        { height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: clair ? C.blanc : C.encre, opacity: pressed ? 0.7 : 1 },
        style,
      ]}
    >
      <Text style={{ fontSize: 17, fontWeight: '600', color: clair ? C.encre : C.blanc }}>{texte}</Text>
    </Pressable>
  );
}

export function Retour({ onPress }: { onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityLabel="Retour" hitSlop={8} style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, backgroundColor: C.blanc, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ fontSize: 26, lineHeight: 28, color: C.encre, marginTop: -2 }}>‹</Text>
    </Pressable>
  );
}
