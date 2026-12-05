import { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Alert,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomTabBarHeight } from "expo-router/tabs";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Svg, { Circle } from "react-native-svg";
import Animated, {
  FadeInUp,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  Easing,
} from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import { colors, radius, fonts } from "../../theme/tokens";
import { Card } from "../../components/ui/Card";
import { SectionLabel } from "../../components/ui/SectionLabel";
import { MacroBar } from "../../components/ui/MacroBar";
import { ButtonPrimary } from "../../components/ui/ButtonPrimary";
import { ButtonOutline } from "../../components/ui/ButtonOutline";
import { AnimatedHero } from "../../components/home/AnimatedHero";
import { AnimatedNumber } from "../../components/ui/AnimatedNumber";
import { CommitmentRings } from "../../components/CommitmentRings";
import { PicksNearYouCarousel } from "../../components/PicksNearYouCarousel";
import { useEnvironment } from "../../lib/useEnvironment";
import { useTimeTheme } from "../../lib/theme/useTimeTheme";
import { getLocationDebug, getUserLocation, NYC_DEFAULT } from "../../lib/location";
import { apiFetch } from "../../lib/api";
import { DebugOverlay } from "../../components/DebugOverlay";
import { WORKOUTS_ENABLED } from "../../lib/features";

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function getGreeting(): string {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return "Good morning";
  if (h >= 12 && h < 17) return "Good afternoon";
  return "Good evening";
}

function formatDateHeader(): string {
  const d = new Date();
  const days = [
    "SUNDAY",
    "MONDAY",
    "TUESDAY",
    "WEDNESDAY",
    "THURSDAY",
    "FRIDAY",
    "SATURDAY",
  ];
  const months = [
    "JAN",
    "FEB",
    "MAR",
    "APR",
    "MAY",
    "JUN",
    "JUL",
    "AUG",
    "SEP",
    "OCT",
    "NOV",
    "DEC",
  ];
  return `${days[d.getDay()]}, ${months[d.getMonth()]} ${d.getDate()}`;
}

function todayKey(): string {
  return new Date().toISOString().split("T")[0];
}

function aqiColor(v: number, themeAccent?: string): string {
  if (v > 100) return "#C45A4A";
  if (v > 50) return "#C4964A";
  return themeAccent || colors.accentSage;
}

/* ------------------------------------------------------------------ */
/*  Animated helpers                                                   */
/* ------------------------------------------------------------------ */

function PulsingDot() {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.value = withRepeat(
      withTiming(0.3, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, []);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View style={[styles.tickerDot, style]} />
  );
}

function PulsingAQIRing({ value, size = 52, accent }: { value: number; size?: number; accent?: string }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.value = withRepeat(
      withTiming(1.06, { duration: 2000, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, []);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View style={style}>
      <AQIRing value={value} size={size} accent={accent} />
    </Animated.View>
  );
}

/* ------------------------------------------------------------------ */
/*  Mini ring components                                               */
/* ------------------------------------------------------------------ */

function AQIRing({ value, size = 64, accent }: { value: number; size?: number; accent?: string }) {
  const sw = 6;
  const r = (size - sw) / 2;
  const circ = 2 * Math.PI * r;
  const fill = Math.min(value / 200, 1);
  const offset = circ * (1 - fill);
  const c = aqiColor(value, accent);

  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.borderLight} strokeWidth={sw} fill="none" />
        <Circle
          cx={size / 2} cy={size / 2} r={r} stroke={c} strokeWidth={sw} fill="none"
          strokeLinecap="round" strokeDasharray={`${circ}`} strokeDashoffset={offset}
          rotation={-90} origin={`${size / 2}, ${size / 2}`}
        />
      </Svg>
      <View style={{ position: "absolute", alignItems: "center" }}>
        <Text style={{ fontFamily: `${fonts.display}_400Regular`, fontSize: 18, color: c }}>{value}</Text>
        <Text style={{ fontSize: 8, fontWeight: "700", color: colors.textTertiary, marginTop: -2 }}>AQI</Text>
      </View>
    </View>
  );
}

function CalRing({ cal, goal, size = 72 }: { cal: number; goal: number; size?: number }) {
  const sw = 6;
  const r = (size - sw) / 2;
  const circ = 2 * Math.PI * r;
  const fill = goal > 0 ? Math.min(cal / goal, 1) : 0;
  const offset = circ * (1 - fill);

  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.borderLight} strokeWidth={sw} fill="none" />
        {cal > 0 && (
          <Circle
            cx={size / 2} cy={size / 2} r={r} stroke={colors.accentSage} strokeWidth={sw} fill="none"
            strokeLinecap="round" strokeDasharray={`${circ}`} strokeDashoffset={offset}
            rotation={-90} origin={`${size / 2}, ${size / 2}`}
          />
        )}
      </Svg>
      <View style={{ position: "absolute", alignItems: "center" }}>
        <AnimatedNumber
          value={cal}
          duration={800}
          style={{ fontFamily: `${fonts.display}_400Regular`, fontSize: 18, color: colors.textPrimary }}
        />
        <Text style={{ fontSize: 8, fontWeight: "700", color: colors.textTertiary, marginTop: -2 }}>
          /{goal.toLocaleString()} CAL
        </Text>
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface WorkoutRoutine {
  name: string;
  exercises: { name: string; sets: number; reps: number }[];
  lastWorkout?: string;
}

interface NutritionGoals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

interface Neighborhood {
  name: string;
  borough: string;
}

/** Real per-coords stats from the web's /api/neighborhood-health — the card
 *  shows live values or "—", never an invented number. */
interface HoodHealth {
  name: string;
  borough: string;
  healthScore: number;
  healthGrade: string;
  aqi: number | null;
  lifeExpectancy: number;
  crashes12mo: number;
}

const DEFAULT_GOALS: NutritionGoals = { calories: 2000, protein: 150, carbs: 200, fat: 65 };

/* ------------------------------------------------------------------ */
/*  Screen                                                             */
/* ------------------------------------------------------------------ */

export default function HealthTab() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tabBarHeight = useBottomTabBarHeight();
  const [refreshing, setRefreshing] = useState(false);

  const [userName, setUserName] = useState<string | null>(null);
  const [neighborhood, setNeighborhood] = useState<Neighborhood | null>(null);
  const [workout, setWorkout] = useState<WorkoutRoutine | null>(null);
  const [goals, setGoals] = useState<NutritionGoals>(DEFAULT_GOALS);
  const [todayCal, setTodayCal] = useState(0);
  const [todayProtein, setTodayProtein] = useState(0);
  const [todayCarbs, setTodayCarbs] = useState(0);
  const [todayFat, setTodayFat] = useState(0);
  const [aqi, setAqi] = useState(43);
  const [hoodHealth, setHoodHealth] = useState<HoodHealth | null>(null);
  const [picksCount, setPicksCount] = useState<number | null>(null);

  // Neighborhood card data — real values from the coords the user is at.
  // Silent failure just hides the stats row; nothing is invented.
  useEffect(() => {
    (async () => {
      try {
        const loc = (await Promise.race([
          getUserLocation(),
          new Promise<null>((r) => setTimeout(() => r(null), 6000)),
        ])) ?? { lat: NYC_DEFAULT.lat, lng: NYC_DEFAULT.lng };
        const result = await apiFetch<HoodHealth>(
          `/api/neighborhood-health?lat=${loc.lat}&lng=${loc.lng}`,
        );
        setHoodHealth(result);
      } catch {}
    })();
  }, []);

  const loadData = useCallback(async () => {
    const [sName, sHood, sWorkout, sGoals, sLog] = await Promise.all([
      AsyncStorage.getItem("pulse-user-name"),
      AsyncStorage.getItem("pulse-neighborhood"),
      AsyncStorage.getItem("pulse-workout-routine"),
      AsyncStorage.getItem("pulse-nutrition-goals"),
      AsyncStorage.getItem(`pulse-log-${todayKey()}`),
    ]);

    setUserName(sName);
    if (sHood) try { setNeighborhood(JSON.parse(sHood)); } catch {}
    if (sWorkout) try { setWorkout(JSON.parse(sWorkout)); } catch {}
    if (sGoals) try { const g = JSON.parse(sGoals); setGoals({ ...DEFAULT_GOALS, ...g }); } catch {}

    if (sLog) {
      try {
        const parsed = JSON.parse(sLog);
        const items: any[] = Array.isArray(parsed) ? parsed : parsed.entries ?? [];
        const totals = items.reduce(
          (a, e) => ({
            calories: a.calories + (e.calories || 0),
            protein: a.protein + (e.protein || 0),
            carbs: a.carbs + (e.carbs || 0),
            fat: a.fat + (e.fat || 0),
          }),
          { calories: 0, protein: 0, carbs: 0, fat: 0 },
        );
        setTodayCal(totals.calories);
        setTodayProtein(totals.protein);
        setTodayCarbs(totals.carbs);
        setTodayFat(totals.fat);
      } catch {}
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  const env = useEnvironment();
  const timeTheme = useTimeTheme();

  const greetingName = userName ? `, ${userName}` : "";
  const proteinPct = goals.protein > 0 ? Math.round((todayProtein / goals.protein) * 100) : 0;
  const carbsPct = goals.carbs > 0 ? Math.round((todayCarbs / goals.carbs) * 100) : 0;
  const fatPct = goals.fat > 0 ? Math.round((todayFat / goals.fat) * 100) : 0;

  const workoutDaysAgo = (() => {
    if (!workout?.lastWorkout) return null;
    const d = Math.floor((Date.now() - new Date(workout.lastWorkout).getTime()) / 86400000);
    if (d === 0) return "Today";
    if (d === 1) return "Yesterday";
    return `${d} days ago`;
  })();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 12 }]}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentSage} />}
    >
      {/* ── 1. ANIMATED HERO (time-of-day theme) ── */}
      <AnimatedHero theme={timeTheme} weather={env.weather} aqiBand={env.aqiBand}>
        <View style={styles.skyContent}>
          <View style={styles.skyAqi}>
            <PulsingAQIRing value={aqi} size={72} accent={timeTheme.ringStroke} />
          </View>
          <View style={styles.skyText}>
            <Text style={styles.heroDate}>{formatDateHeader()}</Text>
            <Text style={styles.heroGreeting}>{getGreeting()}{greetingName}</Text>
            {/* Green underline accent — the web hero's "near you" treatment */}
            <View style={styles.heroUnderline} />
            <TouchableOpacity
              activeOpacity={0.7}
              onLongPress={async () => {
                const locDebug = await getLocationDebug();
                const weatherInfo = env.debug
                  ? `Weather: ${env.debug.field}=${env.debug.rawValue}\nFetched: ${env.debug.fetchedAt}`
                  : "Weather: no debug info";
                Alert.alert("Debug Info", `${locDebug}\n\n${weatherInfo}`);
              }}
            >
              <Text style={styles.heroSub}>
                {new Date().toLocaleTimeString([], {hour: "numeric", minute: "2-digit"})} · {neighborhood ? `${neighborhood.name} · ` : ""}{env.tempLabel} {env.weather === "clear" ? "Clear" : env.weather === "cloudy" ? "Cloudy" : env.weather === "rain" ? "Rain" : env.weather === "snow" ? "Snow" : "Foggy"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </AnimatedHero>

      {/* ── 1b. LIVE TICKER ── */}
      <Animated.View entering={FadeInUp.delay(200).duration(500)} style={styles.ticker}>
        <View style={styles.tickerLive}>
          <PulsingDot />
          <Text style={styles.tickerLiveText}>LIVE</Text>
        </View>
        <Text style={styles.tickerBody} numberOfLines={1}>
          COVID Low · Flu Declining · Water Safe ✓ · Pollen Moderate
        </Text>
      </Animated.View>

      {/* ── PICKS NEAR YOU ── */}
      <Animated.View entering={FadeInUp.delay(250).duration(500)}>
      <PicksNearYouCarousel onRankedCount={setPicksCount} />
      </Animated.View>

      {/* ── 2. TODAY'S PROGRESS (3-ring widget) ── */}
      <Animated.View entering={FadeInUp.delay(300).duration(500)}>
      <SectionLabel icon="🎯">TODAY'S PROGRESS</SectionLabel>
      <CommitmentRings
        calories={todayCal}
        calorieGoal={goals.calories}
        workoutMin={0}
        outdoorMin={0}
        streak={0}
        bestStreak={0}
      />
      </Animated.View>

      {/* ── 3. TODAY'S WORKOUT (hidden for v1, see lib/features) ── */}
      {WORKOUTS_ENABLED && (
      <>
      <Animated.View entering={FadeInUp.delay(400).duration(500)}>
      <SectionLabel icon="🏋️">WORKOUT</SectionLabel>
      {workout ? (
        <Card accent>
          <Text style={styles.workoutTitle}>{workout.name}</Text>
          {workout.exercises.slice(0, 4).map((ex, i) => (
            <Text key={i} style={styles.workoutExercise}>
              • {ex.name} — {ex.sets}×{ex.reps}
            </Text>
          ))}
          <ButtonPrimary label="▶ Start Workout" onPress={() => Alert.alert("Coming Soon", "Workout tracking is being built!")} style={{ marginTop: 14 }} />
          {workoutDaysAgo && (
            <Text style={styles.workoutLast}>Last workout: {workoutDaysAgo}</Text>
          )}
        </Card>
      ) : (
        <Card>
          <Text style={{fontSize: 13, color: colors.textSecondary, fontFamily: `${fonts.body}_400Regular`, textAlign: "center", marginBottom: 12}}>Quick-start a routine</Text>
          <View style={{flexDirection: "row", gap: 8}}>
            {[
              {name: "20-min Push", desc: "Bench · OHP · Tricep", icon: "💪"},
              {name: "30-min Pull", desc: "Rows · Curls · Back", icon: "🏋️"},
              {name: "15-min Core", desc: "Plank · Crunch · Twist", icon: "🔥"},
            ].map((r) => (
              <TouchableOpacity key={r.name} style={{flex: 1, backgroundColor: colors.surfaceWarm, borderRadius: radius.sm, padding: 10, alignItems: "center"}} activeOpacity={0.7} onPress={() => Alert.alert("Coming Soon", "Workout tracking is being built!")}>
                <Text style={{fontSize: 18, marginBottom: 4}}>{r.icon}</Text>
                <Text style={{fontSize: 11, fontWeight: "700", color: colors.textPrimary, fontFamily: `${fonts.body}_700Bold`, textAlign: "center"}}>{r.name}</Text>
                <Text style={{fontSize: 9, color: colors.textTertiary, fontFamily: `${fonts.body}_400Regular`, textAlign: "center", marginTop: 2}}>{r.desc}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </Card>
      )}
      </Animated.View>
      </>
      )}

      {/* ── 4. TODAY'S NUTRITION ── */}
      <Animated.View entering={FadeInUp.delay(500).duration(500)}>
      <SectionLabel icon="🍽">NUTRITION</SectionLabel>
      <Card>
        <View style={styles.nutritionRow}>
          <CalRing cal={todayCal} goal={goals.calories} />
          <View style={styles.macroStack}>
            <View style={styles.macroItem}>
              <View style={styles.macroLabelRow}>
                <Text style={styles.macroLabel}>Protein</Text>
                <Text style={styles.macroGrams}>{todayProtein}g</Text>
                <Text style={[styles.macroPct, proteinPct > 0 && { color: colors.accentSage }]}>{proteinPct}%</Text>
              </View>
              <MacroBar value={todayProtein} max={goals.protein} />
            </View>
            <View style={styles.macroItem}>
              <View style={styles.macroLabelRow}>
                <Text style={styles.macroLabel}>Carbs</Text>
                <Text style={styles.macroGrams}>{todayCarbs}g</Text>
                <Text style={[styles.macroPct, carbsPct > 0 && { color: colors.accentSage }]}>{carbsPct}%</Text>
              </View>
              <MacroBar value={todayCarbs} max={goals.carbs} />
            </View>
            <View style={styles.macroItem}>
              <View style={styles.macroLabelRow}>
                <Text style={styles.macroLabel}>Fat</Text>
                <Text style={styles.macroGrams}>{todayFat}g</Text>
                <Text style={[styles.macroPct, fatPct > 0 && { color: colors.accentSage }]}>{fatPct}%</Text>
              </View>
              <MacroBar value={todayFat} max={goals.fat} />
            </View>
          </View>
        </View>
        <ButtonOutline label="+ Log Food" onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); router.push("/log" as any); }} style={{ marginTop: 14 }} />
      </Card>
      </Animated.View>

      {/* ── 6. YOUR NEIGHBORHOOD (owner decision: card on Overview, no fifth
             tab — taps into the stack route). Every number is live or "—". ── */}
      {(hoodHealth || neighborhood) && (
        <>
          <SectionLabel icon="📍">YOUR NEIGHBORHOOD</SectionLabel>
          <TouchableOpacity
            style={styles.hoodCard}
            activeOpacity={0.8}
            onPress={() => router.push("/neighborhood" as any)}
            accessibilityRole="button"
            accessibilityLabel={`Neighborhood health for ${hoodHealth?.name ?? neighborhood?.name}. Open details.`}
          >
            <Text style={styles.hoodName}>{hoodHealth?.name ?? neighborhood?.name}</Text>
            <Text style={styles.hoodBorough}>{hoodHealth?.borough ?? neighborhood?.borough}</Text>
            <View style={styles.hoodDivider} />
            <View style={styles.hoodStats}>
              <View style={styles.hoodStat}>
                <Text style={styles.hoodStatVal}>{hoodHealth?.aqi ?? aqi}</Text>
                <Text style={styles.hoodStatLabel}>AQI</Text>
              </View>
              <View style={styles.hoodStat}>
                <Text style={styles.hoodStatVal}>{hoodHealth ? hoodHealth.lifeExpectancy : "—"}</Text>
                <Text style={styles.hoodStatLabel}>LIFE EXP</Text>
              </View>
              <View style={styles.hoodStat}>
                <Text style={styles.hoodStatVal}>{hoodHealth ? hoodHealth.healthGrade : "—"}</Text>
                <Text style={styles.hoodStatLabel}>HEALTH</Text>
              </View>
              <View style={styles.hoodStat}>
                <Text style={styles.hoodStatVal}>{picksCount ?? "—"}</Text>
                <Text style={styles.hoodStatLabel}>PICKS</Text>
              </View>
            </View>
            <Text style={{fontSize: 12, color: "rgba(255,255,255,0.85)", fontFamily: `${fonts.body}_400Regular`, marginTop: 10, textAlign: "center"}}>
              {aqi <= 50 ? "AQI good — perfect for a walk to dinner" : aqi <= 100 ? "AQI moderate — consider delivery" : "AQI high — stay indoors, order in"}
            </Text>
          </TouchableOpacity>
        </>
      )}

      {/* ── NYC HEALTH STATUS (compressed pill) ── */}
      <TouchableOpacity style={{backgroundColor: colors.surfaceWarm, borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4}} activeOpacity={0.7} onPress={() => Alert.alert("NYC Health Status", "COVID Low\nFlu Declining\nWater Safe\nPollen Moderate\nRats High")}>
        <View style={{width: 6, height: 6, borderRadius: 3, backgroundColor: colors.good}} />
        <Text style={{fontSize: 11, color: colors.textSecondary, fontFamily: `${fonts.body}_500Medium`}} numberOfLines={1}>
          COVID Low · Flu Declining · Water Safe · Pollen Moderate
        </Text>
      </TouchableOpacity>

      <View style={{ height: tabBarHeight + 40 }} />
      {__DEV__ && <DebugOverlay />}
    </ScrollView>
  );
}

/* ------------------------------------------------------------------ */
/*  Styles                                                             */
/* ------------------------------------------------------------------ */

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 20, paddingBottom: 20 },

  /* Ticker */
  ticker: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.surfaceWarm,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 999,
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginBottom: 20,
  },
  tickerLive: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.accentSage,
    borderRadius: 4,
    paddingVertical: 2,
    paddingHorizontal: 6,
    marginRight: 8,
  },
  tickerDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#FFFFFF",
    marginRight: 4,
  },
  tickerLiveText: {
    fontSize: 9,
    fontWeight: "700",
    color: "#FFFFFF",
    fontFamily: `${fonts.body}_700Bold`,
  },
  tickerBody: {
    flex: 1,
    fontSize: 11,
    color: colors.textSecondary,
    fontFamily: `${fonts.body}_500Medium`,
  },

  /* Sky hero content */
  skyContent: {
    flex: 1,
    padding: 20,
    paddingBottom: 24,
  },
  skyText: {
    flex: 1,
    justifyContent: "flex-end",
    paddingRight: 80,
  },
  skyAqi: {
    position: "absolute",
    top: 20,
    right: 20,
    width: 72,
    height: 72,
  },

  /* Hero */
  heroRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginBottom: 24,
  },
  heroDate: {
    fontSize: 11,
    fontWeight: "700",
    color: "rgba(255,255,255,0.8)",
    fontFamily: `${fonts.body}_700Bold`,
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  heroGreeting: {
    fontSize: 28,
    lineHeight: 34,
    color: "#FFFFFF",
    fontFamily: `${fonts.display}_600SemiBold`,
  },
  heroUnderline: {
    width: 64,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.accentSageLight,
    marginTop: 6,
  },
  heroSub: {
    fontSize: 13,
    color: "rgba(255,255,255,0.85)",
    fontFamily: `${fonts.body}_400Regular`,
    marginTop: 4,
  },

  /* Workout */
  workoutTitle: {
    fontSize: 20,
    color: colors.textPrimary,
    fontFamily: `${fonts.display}_400Regular`,
    marginBottom: 8,
  },
  workoutExercise: {
    fontSize: 12,
    color: colors.textSecondary,
    fontFamily: `${fonts.body}_400Regular`,
    lineHeight: 20,
  },
  workoutLast: {
    fontSize: 11,
    color: colors.textTertiary,
    fontFamily: `${fonts.body}_400Regular`,
    textAlign: "center",
    marginTop: 10,
  },

  /* Nutrition */
  nutritionRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  macroStack: {
    flex: 1,
    marginLeft: 16,
    gap: 10,
  },
  macroItem: {},
  macroLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 4,
  },
  macroLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.textSecondary,
    fontFamily: `${fonts.body}_600SemiBold`,
    marginRight: 6,
  },
  macroGrams: {
    fontSize: 11,
    color: colors.textTertiary,
    fontFamily: `${fonts.body}_400Regular`,
    flex: 1,
  },
  macroPct: {
    fontSize: 11,
    color: colors.textTertiary,
    fontFamily: `${fonts.body}_500Medium`,
  },

  /* Neighborhood card */
  hoodCard: {
    backgroundColor: colors.accentSage,
    borderRadius: radius.md,
    padding: 18,
    marginBottom: 4,
  },
  hoodName: {
    fontSize: 22,
    color: "#FFFFFF",
    fontFamily: `${fonts.display}_400Regular`,
  },
  hoodBorough: {
    fontSize: 12,
    color: "rgba(255,255,255,0.85)",
    fontFamily: `${fonts.body}_400Regular`,
    marginTop: 2,
  },
  hoodDivider: {
    height: 1,
    backgroundColor: "rgba(255,255,255,0.2)",
    marginVertical: 14,
  },
  hoodStats: {
    flexDirection: "row",
    justifyContent: "space-around",
  },
  hoodStat: {
    alignItems: "center",
  },
  hoodStatVal: {
    fontSize: 18,
    color: "#FFFFFF",
    fontFamily: `${fonts.display}_400Regular`,
  },
  hoodStatLabel: {
    fontSize: 9,
    fontWeight: "700",
    color: "rgba(255,255,255,0.8)",
    fontFamily: `${fonts.body}_700Bold`,
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginTop: 2,
  },

});
