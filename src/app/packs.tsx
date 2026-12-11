// Packs: separate roads for one place or one kind of question in depth (USA States, Europe, Flag Master ...).
// Each opens for free at a player level, or earlier for coins. One screen, a card per pack; tap to open it.
import { router } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PACKS, PACK_LEVELS } from '../config/levels';
import { CoinPill, ScreenHeader } from '../components/hud';
import { Coin, Icon, type IconName } from '../components/Icon';
import { Deferred, PopIn, Press, ProgressBar, T } from '../components/ui';
import { fmt, t } from '../i18n/strings';
import { chapterStars, packOpen } from '../logic/journey';
import { useGame } from '../store/store';
import { layout, radius, shadow, sizes, type, type Palette } from '../theme';
import { usePalette, useStyles } from '../theme/usePalette';

export default function PacksScreen() {
  const colors = usePalette();
  const st = useStyles(make_st);
  const { width: SW } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const W = Math.min(SW, layout.maxWidth);
  const save = useGame((g) => g.save);
  return (
    <View style={[StyleSheet.absoluteFill, st.bg]}>
      <View style={[st.top, { paddingTop: insets.top + 8, width: W }]}>
        <ScreenHeader title={t('packs')} onBack={() => router.back()} testID="packs-back"
          right={<CoinPill value={save.coins} onPress={() => router.push({ pathname: '/shop', params: { tab: 'coins' } })} testID="packs-coins" />} />
        <T size={type.label} weight="bold" color={colors.inkSoft}>{t('packs_desc')}</T>
      </View>
      <ScrollView style={{ width: W }} contentContainerStyle={[st.grid, { paddingBottom: insets.bottom + 24 }]} showsVerticalScrollIndicator={false}>
        {PACKS.map((p, i) => {
          const open = packOpen(save, p.id);
          const stars = chapterStars(save, p.id);
          const n = PACK_LEVELS[p.id].length;
          return (
            <Deferred key={p.id} frames={Math.floor(i / 2)}>
              <PopIn style={st.cell} delay={i * 30}>
                <Press onPress={() => router.push({ pathname: '/pack', params: { id: p.id } })} scaleTo={0.95} testID={`pack-${p.id}`}>
                  <View style={[st.card, shadow.card, { backgroundColor: open ? p.color : colors.surface }]}>
                    <View style={[st.icon, { backgroundColor: open ? 'rgba(255,255,255,0.22)' : colors.chip }]}>
                      <Icon name={p.icon as IconName} size={30} color={open ? colors.white : p.color} />
                      {!open ? <View style={st.lock}><Icon name="lock" size={14} color={colors.white} /></View> : null}
                    </View>
                    <T size={type.body} weight="black" color={open ? colors.white : colors.ink} lines={1} shrink>{t(`pack_${p.id}` as never)}</T>
                    {open ? (
                      <View style={st.row}>
                        <Icon name="star" size={14} color={colors.goldSoft} />
                        <T size={type.caption} weight="black" color={colors.white}>{`${stars.have}/${stars.max}`}</T>
                        <View style={{ flex: 1 }}><ProgressBar value={stars.have / stars.max} color={colors.gold} height={5} track="rgba(255,255,255,0.3)" /></View>
                      </View>
                    ) : (
                      <View style={{ gap: 2 }}>
                        <T size={type.caption} weight="bold" color={colors.inkSoft}>{t('pack_opens_at', { n: p.openLevel })}</T>
                        <View style={st.row}><Coin size={14} /><T size={type.caption} weight="black" color={colors.goldDark}>{fmt(p.price)}</T></View>
                      </View>
                    )}
                    <T size={10} weight="bold" color={open ? 'rgba(255,255,255,0.85)' : colors.inkSoft}>{t('pack_levels', { n })}</T>
                  </View>
                </Press>
              </PopIn>
            </Deferred>
          );
        })}
      </ScrollView>
    </View>
  );
}

const make_st = (colors: Palette) => StyleSheet.create({
  bg: { backgroundColor: colors.bg, alignItems: 'center' },
  top: { paddingHorizontal: 12, paddingBottom: 10, gap: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: 12, paddingTop: 4 },
  cell: { width: '47%', flexGrow: 1 },
  card: { borderRadius: radius.lg, padding: 12, gap: 6, minHeight: sizes.big * 2.4 },
  icon: { width: 52, height: 52, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  lock: { position: 'absolute', right: -6, bottom: -6, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.badge, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
