// The side bar's thin line icons, one for each place (Lucide's drawings, one stroke weight).
import { Bell, BookOpen, ChartColumnBig, Compass, GraduationCap, House, Palette, PenLine, RefreshCw, Settings, UserRound, type LucideIcon } from "lucide-react";
import type { View } from "../shared/api.ts";

export const VIEW_ICON: Record<View, LucideIcon> = {
  home: House,
  review: RefreshCw,
  practice: PenLine,
  learn: GraduationCap,
  explore: Compass,
  library: BookOpen,
  notifications: Bell,
  background: UserRound,
  lifetime: ChartColumnBig,
  theme: Palette,
  settings: Settings,
};

/** The icon size and stroke used across the app, so every line icon looks the same. */
export const ICON = { size: 20, strokeWidth: 1.5, "aria-hidden": true } as const;
