import {
  FilmSlateIcon,
  FolderSimpleIcon,
  SquaresFourIcon,
  TargetIcon,
  UsersThreeIcon,
  WaveformIcon,
  type Icon,
} from "@phosphor-icons/react";
import type { LinkPlace } from "./placeLinks";
import "./refined/refined.css";

/** The same icons these places have along the bottom of the iPhone and in Settings. */
export const PLACE_ICONS: Record<LinkPlace, Icon> = {
  code: FolderSimpleIcon,
  motion: FilmSlateIcon,
  goals: TargetIcon,
  specialists: UsersThreeIcon,
  voice: WaveformIcon,
  apps: SquaresFourIcon,
};
