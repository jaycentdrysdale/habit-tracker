export interface Habit {
  id: string
  name: string
  /** Icon name, e.g. "droplet" (lib/habitIcons.ts). Older habits may hold an emoji, shown as the matching icon. */
  emoji: string
  color: string
  createdAt: string // YYYY-MM-DD
  completions: string[] // YYYY-MM-DD dates the habit was done
}
