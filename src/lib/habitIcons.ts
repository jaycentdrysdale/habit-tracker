import {
  faAppleWhole,
  faBed,
  faBellSlash,
  faBook,
  faBrain,
  faCapsules,
  faDroplet,
  faDumbbell,
  faGuitar,
  faPenNib,
  faPersonRunning,
  faPersonWalking,
  faSeedling,
  faSpa,
  faStar,
  faSun,
  faTooth,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'

/**
 * Habit icons (Font Awesome). A habit stores the icon's name, e.g. "droplet",
 * in its `emoji` field (the database column is still called Emoji), so no
 * database change was needed. Habits made before icons hold an emoji instead:
 * habitIcon() turns those into the matching icon when they're shown.
 */
export const HABIT_ICONS: { key: string; icon: IconDefinition; label: string }[] = [
  { key: 'droplet', icon: faDroplet, label: 'Water' },
  { key: 'book', icon: faBook, label: 'Reading' },
  { key: 'person-walking', icon: faPersonWalking, label: 'Walking' },
  { key: 'person-running', icon: faPersonRunning, label: 'Running' },
  { key: 'spa', icon: faSpa, label: 'Meditation' },
  { key: 'dumbbell', icon: faDumbbell, label: 'Strength' },
  { key: 'apple-whole', icon: faAppleWhole, label: 'Healthy eating' },
  { key: 'bed', icon: faBed, label: 'Sleep' },
  { key: 'pen-nib', icon: faPenNib, label: 'Writing' },
  { key: 'guitar', icon: faGuitar, label: 'Music' },
  { key: 'brain', icon: faBrain, label: 'Learning' },
  { key: 'seedling', icon: faSeedling, label: 'Growth' },
  { key: 'sun', icon: faSun, label: 'Mornings' },
  { key: 'tooth', icon: faTooth, label: 'Teeth' },
  { key: 'capsules', icon: faCapsules, label: 'Medicine' },
  { key: 'bell-slash', icon: faBellSlash, label: 'Screen-free time' },
]

export const DEFAULT_HABIT_ICON = 'droplet'

/** The emojis the app used to offer, and the icon each becomes. */
const FROM_EMOJI: Record<string, string> = {
  '💧': 'droplet', '📚': 'book', '🚶': 'person-walking', '🏃': 'person-running', '🧘': 'spa',
  '💪': 'dumbbell', '🥗': 'apple-whole', '😴': 'bed', '✍': 'pen-nib', '🎸': 'guitar',
  '🧠': 'brain', '🌱': 'seedling', '☀': 'sun', '🦷': 'tooth', '💊': 'capsules', '📵': 'bell-slash',
}

const BY_KEY = new Map(HABIT_ICONS.map((i) => [i.key, i]))

/** The icon for a habit's stored value: an icon name, or an emoji from before icons. */
export function habitIconEntry(value: string) {
  const known = BY_KEY.get(value)
  if (known) return known
  // Old emoji: drop variation selectors and skin-tone/gender parts (🧘‍♀️ → 🧘).
  const base = [...value.replace(/[️‍♀♂]|\uD83C[\uDFFB-\uDFFF]/g, '')][0] ?? ''
  const key = FROM_EMOJI[base]
  return key ? BY_KEY.get(key)! : { key: 'star', icon: faStar, label: 'Habit' }
}

export const habitIcon = (value: string) => habitIconEntry(value).icon
