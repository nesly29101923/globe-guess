// One pack: its levels on a path like a Journey chapter (a page per ten levels), PLAY for the next one. A pack that
// is not open yet shows its levels locked, the level it opens at for free, and a button to open it now for coins.
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { balance } from '../config/balance';
import { PACK_BY_ID, PACK_LEVELS, PACKS, type LevelDef } from '../config/levels';
import { Celebration, type CelebrationSpec } from '../components/Celebration';
import { CoinPill, HeartsPill, ScreenHeader } from '../components/hud';
import { Coin, Icon, type IconName } from '../components/Icon';
import { BigButton, ProgressBar, SmallButton, T } from '../components/ui';
import { haptic } from '../feedback/haptics';
import { play } from '../feedback/sfx';
import { fmt, t } from '../i18n/strings';
import { buyPack, chapterStars, currentPackLevel, heartsNow, isLevelOpen, packOpen } from '../logic/journey';
import { analytics } from '../services/analytics';
import { useGame } from '../store/store';
import { layout, radius, shadow, sizes, type, type Palette } from '../theme';
import { usePalette, useStyles } from '../theme/usePalette';
import { HeartsSheet, LevelPath } from './journey';

const PER_PAGE = 10;

export default function PackScreen() {
  const colors = usePalette();
  const st = useStyles(make_st);
  const { id } = useLocalSearchParams<{ id: string }>();
  const pack = PACK_BY_ID[id ?? ''] ?? PACKS[0];
  const { width: SW, height: SH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const W = Math.min(SW, layout.maxWidth);
  const save = useGame((g) => g.save);
  const update = useGame((g) => g.update);
  const [heartsSheet, setHeartsSheet] = useState(false);
  const [celebrate, setCelebrate] = useState<CelebrationSpec | null>(null);
  const open = packOpen(save, pack.id);
  const levels = PACK_LEVELS[pack.id];
  const pages = useMemo(() => Array.from({ length: Math.ceil(levels.length / PER_PAGE) }, (_, i) => levels.slice(i * PER_PAGE, (i + 1) * PER_PAGE)), [levels]);
  const cur = currentPackLevel(save, pack.id);
  const curPage = Math.floor(cur.index / PER_PAGE);
  const [page, setPage] = useState(curPage);
  const hearts = heartsNow(save, useGame.getState().now());
  const stars = chapterStars(save, pack.id);
  const list = useRef<FlatList<LevelDef[]>>(null);

  const start = useCallback((l: LevelDef) => {
    const s = useGame.getState().save;
    if (!isLevelOpen(s, l)) return;
    if (balance.hearts.enabled && heartsNow(s, useGame.getState().now()).count <= 0) return setHeartsSheet(true);
    router.push({ pathname: '/play', params: { mode: 'journey', level: l.id, nonce: String(Date.now()) } });
  }, []);

  const unlock = () => {
    const r = buyPack(useGame.getState().save, pack.id);
    if (!r.ok) {
      haptic.error();
      return;
    }
    update(() => r.state);
    analytics.log('coins_spent', { sink: 'pack', item: pack.id, amount: pack.price, balance: r.state.coins });
    haptic.success();
    play('unlock');
    setCelebrate({ kind: 'unlock', icon: pack.icon as IconName, title: t('pack_opened', { name: t(`pack_${pack.id}` as never) }) });
  };

  const headerH = insets.top + 8 + sizes.hud + 8;
  const bottomH = sizes.big + 24 + insets.bottom + (open ? 0 : 52);
  const pageH = SH - headerH - bottomH;
  const cardH = 76;

  const renderPage = ({ item: ls, index: pi }: { item: LevelDef[]; index: number }) => (
    <View style={{ width: SW, height: pageH, alignItems: 'center' }}>
      <View style={{ width: W, height: pageH }}>
        <View style={[st.card, shadow.soft, { width: W - 24, height: cardH }]}>
          <View style={[st.icon, { backgroundColor: pack.color }]}><Icon name={(open ? pack.icon : 'lock') as IconName} size={26} color={colors.white} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            {pages.length > 1 ? <T size={type.caption} weight="bold" color={colors.inkSoft}>{`${pi + 1}/${pages.length}`}</T> : null}
            <T size={type.heading} weight="black" lines={1} shrink>{t(`pack_${pack.id}` as never)}</T>
            <View style={st.inline}>
              <Icon name="star" size={14} color={colors.gold} />
              <T size={type.caption} weight="black">{`${stars.have}/${stars.max}`}</T>
              <View style={{ flex: 1, marginLeft: 6 }}><ProgressBar value={stars.have / stars.max} color={colors.gold} height={5} /></View>
            </View>
          </View>
        </View>
        <LevelPath levels={ls} top={cardH + 24} height={pageH} width={W} save={save} curId={cur.id} active={focused && pi === page && open} onStart={start} />
      </View>
    </View>
  );

  return (
    <View style={[StyleSheet.absoluteFill, st.bg]}>
      <View style={[st.top, { paddingTop: insets.top + 8, width: W }]}>
        <ScreenHeader title={t('packs')} onBack={() => router.back()} testID="pack-back" right={
          <View style={st.topRight}>
            {open && balance.hearts.enabled ? <HeartsPill count={hearts.count} max={balance.hearts.max} nextIn={null} onPress={() => setHeartsSheet(true)} /> : null}
            <CoinPill value={save.coins} onPress={() => router.push({ pathname: '/shop', params: { tab: 'coins' } })} testID="pack-coins" />
          </View>
        } />
      </View>
      <FlatList
        ref={list}
        data={pages}
        keyExtractor={(_, i) => String(i)}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={curPage}
        getItemLayout={(_, i) => ({ length: SW, offset: SW * i, index: i })}
        renderItem={renderPage}
        onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / SW))}
        style={{ flexGrow: 0, height: pageH, width: SW }}
      />
      <View style={[st.bottom, { paddingBottom: insets.bottom + 12, width: W }]}>
        {open ? (
          <BigButton label={`${t('play')} · ${t('level_short', { n: cur.index + 1 })}`} icon={cur.boss ? 'crown' : 'play'} color={pack.color}
            onPress={() => start(cur)} breathe={focused} testID="pack-play" />
        ) : (
          <View style={{ gap: 8 }}>
            <View style={[st.lockBar, shadow.soft]}>
              <Icon name="lock" size={20} color={colors.inkSoft} />
              <T size={type.body} weight="bold" color={colors.inkSoft}>{t('pack_opens_at', { n: pack.openLevel })}</T>
            </View>
            <SmallButton label={`${t('pack_open_now')} · ${fmt(pack.price)}`} iconNode={<Coin size={18} />} color={colors.accent} textColor={colors.white}
              disabled={save.coins < pack.price} onPress={unlock} testID="pack-buy" />
            {save.coins < pack.price ? <T size={type.caption} weight="bold" color={colors.inkSoft} center>{t('pack_need_coins')}</T> : null}
          </View>
        )}
      </View>
      {heartsSheet ? <HeartsSheet onClose={() => setHeartsSheet(false)} /> : null}
      {celebrate ? <Celebration spec={celebrate} onClose={() => setCelebrate(null)} /> : null}
    </View>
  );
}

const make_st = (colors: Palette) => StyleSheet.create({
  bg: { backgroundColor: colors.bg, alignItems: 'center' },
  top: { paddingHorizontal: 12, paddingBottom: 8, zIndex: 2 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  card: { position: 'absolute', left: 12, top: 8, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: radius.lg, paddingHorizontal: 12 },
  icon: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  bottom: { position: 'absolute', bottom: 0, paddingHorizontal: 16 },
  lockBar: { height: sizes.big, borderRadius: radius.xl, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 20 },
});
