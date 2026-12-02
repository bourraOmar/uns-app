import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  PanResponder,
  PanResponderInstance,
  Animated,
  Alert,
  Platform,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useAppTheme } from '@/context/ThemeContext';
import IslamicBackground from '@/components/IslamicBackground';
import {
  HomeSectionItem,
  getHomeSections,
  saveHomeSections,
  resetHomeSections,
} from '@/services/homeSectionsService';

const MIN_SECTIONS = 3;
const ROW_HEIGHT = 56;
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface ActiveDragState {
  id: HomeSectionItem['id'];
  startIndex: number;
  currentTargetIndex: number;
}

export default function CustomizeHomeScreen() {
  const router = useRouter();
  const { isDark } = useAppTheme();

  const [sections, setSections] = useState<HomeSectionItem[]>([]);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<HomeSectionItem['id'] | null>(null);

  const scrollViewRef = useRef<ScrollView>(null);
  const sectionsRef = useRef<HomeSectionItem[]>([]);
  sectionsRef.current = sections;

  const activeDragRef = useRef<ActiveDragState | null>(null);
  const isSettlingRef = useRef<boolean>(false);
  const pendingResetRef = useRef<boolean>(false);

  const rowTranslateYRef = useRef<Record<string, Animated.Value>>({});
  const panRespondersRef = useRef<Record<string, PanResponderInstance>>({});

  const getRowTranslateY = (id: string) => {
    if (!rowTranslateYRef.current[id]) {
      rowTranslateYRef.current[id] = new Animated.Value(0);
    }
    return rowTranslateYRef.current[id];
  };

  useLayoutEffect(() => {
    if (pendingResetRef.current) {
      pendingResetRef.current = false;
      Object.values(rowTranslateYRef.current).forEach((val) => {
        val.stopAnimation();
        val.setValue(0);
      });
    }
  }, [sections]);

  useEffect(() => {
    loadSections();
  }, []);

  const loadSections = async () => {
    const list = await getHomeSections();
    // Ensure "banners" / "اللافتات" is excluded
    const filtered = list.filter((s) => s.id !== ('banners' as any));
    setSections(filtered);
  };

  const handleToggleSection = async (index: number) => {
    if (activeDragRef.current || isSettlingRef.current) return;

    const item = sections[index];
    if (!item) return;

    const enabledCount = sections.filter((s) => s.enabled).length;

    // Disallow disabling if it would drop below minimum
    if (item.enabled && enabledCount <= MIN_SECTIONS) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setWarningMessage('يجب الإبقاء على 3 أقسام على الأقل في الصفحة الرئيسية');
      setTimeout(() => setWarningMessage(null), 3000);
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setWarningMessage(null);

    const updated = [...sections];
    updated[index] = { ...item, enabled: !item.enabled };
    setSections(updated);
    await saveHomeSections(updated);
  };

  const handleResetToDefaults = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    Alert.alert(
      'إعادة التعيين',
      'هل ترغب في استعادة الترتيب والأقسام الافتراضية للواجهة الرئيسية؟',
      [
        { text: 'إلغاء', style: 'cancel' },
        {
          text: 'إعادة التعيين',
          style: 'destructive',
          onPress: async () => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            const resetList = await resetHomeSections();
            const filtered = resetList.filter((s) => s.id !== ('banners' as any));
            setSections(filtered);
            setWarningMessage(null);
          },
        },
      ]
    );
  };

  const animateSiblingRows = (
    draggedId: HomeSectionItem['id'],
    startIndex: number,
    targetIndex: number
  ) => {
    sectionsRef.current.forEach((item, idx) => {
      if (item.id === draggedId) return;

      let shift = 0;
      if (targetIndex > startIndex && idx > startIndex && idx <= targetIndex) {
        shift = -ROW_HEIGHT;
      } else if (targetIndex < startIndex && idx >= targetIndex && idx < startIndex) {
        shift = ROW_HEIGHT;
      }

      Animated.timing(getRowTranslateY(item.id), {
        toValue: shift,
        duration: 120,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    });
  };

  const setParentScrollEnabled = (enabled: boolean) => {
    const node = scrollViewRef.current as unknown as {
      setNativeProps?: (props: { scrollEnabled: boolean }) => void;
    } | null;
    if (node && typeof node.setNativeProps === 'function') {
      node.setNativeProps({ scrollEnabled: enabled });
    }
  };

  const finishDrag = (id: HomeSectionItem['id']) => {
    setParentScrollEnabled(true);

    const drag = activeDragRef.current;
    if (!drag || drag.id !== id) return;
    activeDragRef.current = null;

    const { startIndex, currentTargetIndex } = drag;
    const targetOffset = (currentTargetIndex - startIndex) * ROW_HEIGHT;

    isSettlingRef.current = true;
    Animated.timing(getRowTranslateY(id), {
      toValue: targetOffset,
      duration: 110,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start(() => {
      isSettlingRef.current = false;

      if (currentTargetIndex !== startIndex) {
        const nextList = [...sectionsRef.current];
        const [moved] = nextList.splice(startIndex, 1);
        if (moved) {
          nextList.splice(currentTargetIndex, 0, moved);
        }
        pendingResetRef.current = true;
        setSections(nextList);
        setDraggingId(null);
        saveHomeSections(nextList);
      } else {
        Object.values(rowTranslateYRef.current).forEach((val) => {
          val.stopAnimation();
          val.setValue(0);
        });
        setDraggingId(null);
      }
    });
  };

  // Stable PanResponder per section id so state updates/re-renders never interrupt active drag gestures
  const getRowPanResponder = (id: HomeSectionItem['id']) => {
    if (!panRespondersRef.current[id]) {
      panRespondersRef.current[id] = PanResponder.create({
        onStartShouldSetPanResponder: () => !isSettlingRef.current,
        onStartShouldSetPanResponderCapture: () => !isSettlingRef.current,
        onMoveShouldSetPanResponder: () => !isSettlingRef.current,
        onMoveShouldSetPanResponderCapture: () => !isSettlingRef.current,
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: () => {
          const startIndex = sectionsRef.current.findIndex((s) => s.id === id);
          if (startIndex === -1) return;

          setParentScrollEnabled(false);
          activeDragRef.current = {
            id,
            startIndex,
            currentTargetIndex: startIndex,
          };
          setDraggingId(id);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        },
        onPanResponderMove: (_evt, gestureState) => {
          const drag = activeDragRef.current;
          if (!drag || drag.id !== id) return;

          const list = sectionsRef.current;
          const minDy = -drag.startIndex * ROW_HEIGHT;
          const maxDy = (list.length - 1 - drag.startIndex) * ROW_HEIGHT;
          const clampedDy = Math.max(minDy, Math.min(maxDy, gestureState.dy));

          getRowTranslateY(id).setValue(clampedDy);

          const rawTarget = drag.startIndex + Math.round(clampedDy / ROW_HEIGHT);
          const nextTargetIndex = Math.max(0, Math.min(list.length - 1, rawTarget));

          if (nextTargetIndex !== drag.currentTargetIndex) {
            drag.currentTargetIndex = nextTargetIndex;
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            animateSiblingRows(id, drag.startIndex, nextTargetIndex);
          }
        },
        onPanResponderRelease: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          finishDrag(id);
        },
        onPanResponderTerminate: () => {
          finishDrag(id);
        },
      });
    }
    return panRespondersRef.current[id];
  };

  // Color palette matching the reference screenshot and uns-app theme
  const colors = {
    screenBg: isDark ? '#0e151b' : '#f8fafc',
    headerTitle: isDark ? '#ffffff' : '#0f172a',
    backBtnBg: isDark ? '#1a242c' : '#f1f5f9',
    backBtnBorder: isDark ? 'rgba(255, 255, 255, 0.1)' : '#e2e8f0',
    resetBtnBg: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)',
    resetBtnText: isDark ? '#cbd5e1' : '#475569',
    mainTitle: isDark ? '#6ee7b7' : '#059669', // Mint emerald tint like reference
    subtitleHeader: isDark ? '#ffffff' : '#0f172a',
    subtitleDesc: isDark ? '#94a3b8' : '#64748b',
    limitText: isDark ? '#64748b' : '#94a3b8',
    cardBg: isDark ? '#151f28' : '#ffffff',
    cardBorder: isDark ? 'rgba(255, 255, 255, 0.05)' : '#e2e8f0',
    divider: isDark ? 'rgba(255, 255, 255, 0.06)' : '#f1f5f9',
    itemTitleActive: isDark ? '#ffffff' : '#0f172a',
    itemTitleInactive: isDark ? '#94a3b8' : '#94a3b8',
    checkCircleBg: isDark ? 'rgba(52, 211, 153, 0.22)' : 'rgba(16, 185, 129, 0.15)',
    checkCircleBorder: '#10b981',
    checkIcon: '#10b981',
    uncheckCircleBorder: isDark ? '#64748b' : '#cbd5e1',
    reorderIcon: isDark ? '#64748b' : '#94a3b8',
    reorderIconDragging: '#10b981',
    rowDraggingBg: isDark ? '#1b2c31' : '#ecfdf5',
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.screenBg }]}>
      <IslamicBackground />
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
        <ScrollView
          ref={scrollViewRef}
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          scrollEnabled={draggingId === null} // Prevent scroll while dragging a section
        >
          {/* ================= TOP ACTIONS (Matching Reference) ================= */}
          <View style={styles.topActionsRow}>
            {/* Reset Button on Left with swap icon */}
            <TouchableOpacity
              style={[styles.resetButton, { backgroundColor: colors.resetBtnBg }]}
              onPress={handleResetToDefaults}
              activeOpacity={0.7}
            >
              <Ionicons name="swap-vertical-outline" size={16} color={colors.resetBtnText} />
              <Text style={[styles.resetButtonText, { color: colors.resetBtnText }]}>
                إعادة التعيين
              </Text>
            </TouchableOpacity>

            {/* Back Button on Right */}
            <TouchableOpacity
              style={[
                styles.backButton,
                { backgroundColor: colors.backBtnBg, borderColor: colors.backBtnBorder },
              ]}
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/' as any))}
              activeOpacity={0.7}
            >
              <Ionicons name="chevron-forward" size={24} color={colors.headerTitle} />
            </TouchableOpacity>
          </View>

          {/* ================= HEADER TITLES ================= */}
          <View style={styles.headerTitlesContainer}>
            <Text style={[styles.mainScreenTitle, { color: colors.mainTitle }]}>
              تخصيص الرئيسية
            </Text>

            <Text style={[styles.subtitleHeader, { color: colors.subtitleHeader }]}>
              تخصيص عرض واجهة أُنس الرئيسية
            </Text>

            <Text style={[styles.subtitleDesc, { color: colors.subtitleDesc }]}>
              اختر مفضلاتك لتظهر في الصفحة الرئيسية للتطبيق ..
            </Text>

            <Text style={[styles.limitText, { color: colors.limitText }]}>
              حد أدنى 3 أقسام
            </Text>

            {warningMessage && (
              <View style={styles.warningBanner}>
                <Ionicons name="alert-circle-outline" size={16} color="#ef4444" />
                <Text style={styles.warningBannerText}>{warningMessage}</Text>
              </View>
            )}
          </View>

          {/* ================= SECTIONS LIST CARD ================= */}
          <View
            style={[
              styles.card,
              { backgroundColor: colors.cardBg, borderColor: colors.cardBorder },
              Platform.OS === 'web' && ({ userSelect: 'none' } as any),
            ]}
          >
            {sections.map((section, index) => {
              const isEnabled = section.enabled;
              const isDraggingThis = draggingId === section.id;
              const rowPanResponder = getRowPanResponder(section.id);

              return (
                <Animated.View
                  key={section.id}
                  style={[
                    styles.sectionRow,
                    {
                      transform: [
                        { translateY: getRowTranslateY(section.id) },
                        { scale: isDraggingThis ? 1.015 : 1 },
                      ],
                      zIndex: isDraggingThis ? 100 : 1,
                      elevation: isDraggingThis ? 8 : 0,
                      backgroundColor: isDraggingThis ? colors.rowDraggingBg : 'transparent',
                    },
                    isDraggingThis && styles.sectionRowDragging,
                  ]}
                >
                  {/* Left: Hold & Drag Handle (Clean 3 lines only, matching screenshot) */}
                  <View
                    {...rowPanResponder.panHandlers}
                    style={[
                      styles.dragHandleTouch,
                      Platform.OS === 'web' && ({ touchAction: 'none', userSelect: 'none', cursor: 'grab' } as any),
                    ]}
                    hitSlop={{ top: 10, bottom: 10, left: 14, right: 14 }}
                  >
                    <Ionicons
                      name="reorder-three-outline"
                      size={26}
                      color={isDraggingThis ? colors.reorderIconDragging : colors.reorderIcon}
                    />
                  </View>

                  {/* Right: Title & Checkmark Circle (Tapping toggles) */}
                  <TouchableOpacity
                    style={styles.rowClickArea}
                    onPress={() => handleToggleSection(index)}
                    activeOpacity={0.65}
                  >
                    <Text
                      style={[
                        styles.sectionTitleText,
                        {
                          color: isEnabled ? colors.itemTitleActive : colors.itemTitleInactive,
                        },
                      ]}
                    >
                      {section.title}
                    </Text>

                    <View
                      style={[
                        styles.checkCircle,
                        isEnabled
                          ? {
                              backgroundColor: colors.checkCircleBg,
                              borderColor: colors.checkCircleBorder,
                            }
                          : {
                              borderColor: colors.uncheckCircleBorder,
                            },
                      ]}
                    >
                      {isEnabled && (
                        <Ionicons name="checkmark" size={15} color={colors.checkIcon} />
                      )}
                    </View>
                  </TouchableOpacity>

                  {index < sections.length - 1 && !isDraggingThis && (
                    <View style={[styles.divider, { backgroundColor: colors.divider }]} />
                  )}
                </Animated.View>
              );
            })}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: Platform.OS === 'android' ? 12 : 8,
    paddingBottom: 40,
  },
  /* Top Actions */
  topActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
    marginTop: 8,
  },
  resetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  resetButtonText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 14,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  /* Header Titles */
  headerTitlesContainer: {
    alignItems: 'flex-end',
    marginBottom: 20,
  },
  mainScreenTitle: {
    fontFamily: 'Cairo_700Bold',
    fontSize: 28,
    textAlign: 'right',
    letterSpacing: -0.2,
    marginBottom: 10,
  },
  subtitleHeader: {
    fontFamily: 'Cairo_700Bold',
    fontSize: 16,
    textAlign: 'right',
    marginBottom: 4,
  },
  subtitleDesc: {
    fontFamily: 'Cairo_400Regular',
    fontSize: 13,
    textAlign: 'right',
    marginBottom: 4,
  },
  limitText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 12,
    textAlign: 'right',
  },
  warningBanner: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
  },
  warningBannerText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 12,
    color: '#ef4444',
  },
  /* Sections Card */
  card: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sectionRow: {
    position: 'relative',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: ROW_HEIGHT,
    paddingLeft: 4,
    paddingRight: 16,
  },
  sectionRowDragging: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 8,
  },
  rowClickArea: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    flex: 1,
    justifyContent: 'flex-end',
    height: '100%',
  },
  sectionTitleText: {
    fontFamily: 'Cairo_600SemiBold',
    fontSize: 15,
    textAlign: 'right',
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dragHandleTouch: {
    height: '100%',
    paddingLeft: 14,
    paddingRight: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  divider: {
    position: 'absolute',
    bottom: 0,
    left: 16,
    right: 16,
    height: StyleSheet.hairlineWidth,
  },
});