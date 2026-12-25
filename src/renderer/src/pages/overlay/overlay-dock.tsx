import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Gamepad2,
  Globe,
  HeadphoneOff,
  Headphones,
  Images,
  MessageCircle,
  MessagesSquare,
  Mic,
  MicOff,
  MonitorPlay,
  NotebookPen,
  PhoneOff,
  Settings,
  Trophy,
  Volume2,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import cn from "classnames";

import type { CallView } from "../friends/messapp/call-view-core";
import type { OverlayPanel } from "./overlay-core";
import { sendCallCommand } from "./use-hud";

const ICONS: Record<OverlayPanel, LucideIcon> = {
  overview: Gamepad2,
  achievements: Trophy,
  notes: NotebookPen,
  screenshots: Images,
  browser: Globe,
  voice: Volume2,
  screen: MonitorPlay,
  chats: MessageCircle,
};

/** The game's pages on Steam, by the last part of their address. */
const STEAM_PAGES = {
  guides: BookOpen,
  discussions: MessagesSquare,
  workshop: Wrench,
};

const GAME_GROUP: OverlayPanel[] = [
  "overview",
  "achievements",
  "notes",
  "screenshots",
];
const PEOPLE_GROUP: OverlayPanel[] = ["voice", "screen", "chats"];

function CallControls({
  call,
}: Readonly<{ call: NonNullable<CallView["active"]> }>) {
  const { t } = useTranslation("messapp");
  const mute = t(call.muted ? "call_unmute" : "call_mute");
  const deafen = t(call.deafened ? "call_undeafen" : "call_deafen");
  return (
    <div
      className="overlay__dock-group"
      role="group"
      aria-label={t("call_controls")}
    >
      <button
        type="button"
        className={cn("overlay__icon-button", {
          "overlay__icon-button--on": call.muted,
        })}
        onClick={() => sendCallCommand({ type: "mute" })}
        aria-label={mute}
        title={mute}
      >
        {call.muted ? <MicOff size={20} /> : <Mic size={20} />}
      </button>
      <button
        type="button"
        className={cn("overlay__icon-button", {
          "overlay__icon-button--on": call.deafened,
        })}
        onClick={() => sendCallCommand({ type: "deafen" })}
        aria-label={deafen}
        title={deafen}
      >
        {call.deafened ? <HeadphoneOff size={20} /> : <Headphones size={20} />}
      </button>
      <button
        type="button"
        className="overlay__icon-button overlay__icon-button--leave"
        onClick={() => sendCallCommand({ type: "leave" })}
        aria-label={t("call_leave")}
        title={t("call_leave")}
      >
        <PhoneOff size={20} />
      </button>
    </div>
  );
}

function DockButton({
  icon: Icon,
  label,
  pressed,
  onClick,
}: Readonly<{
  icon: LucideIcon;
  label: string;
  /** Left out by buttons that open something elsewhere. */
  pressed?: boolean;
  onClick: () => void;
}>) {
  return (
    <button
      type="button"
      className="overlay__icon-button overlay__dock-panel"
      aria-pressed={pressed}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <Icon size={20} />
    </button>
  );
}

/** Opens and closes the panels; the call's buttons stay here so they are always in reach. */
export function OverlayDock({
  panels,
  open,
  steamId,
  onToggle,
  onVisit,
  onSettings,
  call,
}: Readonly<{
  panels: OverlayPanel[];
  open: OverlayPanel[];
  /** The running game on Steam, when it is there. */
  steamId: string | null;
  onToggle: (panel: OverlayPanel) => void;
  onVisit: (url: string) => void;
  onSettings: () => void;
  call: CallView | null;
}>) {
  const { t } = useTranslation("overlay");
  const button = (panel: OverlayPanel) =>
    panels.includes(panel) && (
      <DockButton
        key={panel}
        icon={ICONS[panel]}
        label={t(`panel_${panel}`)}
        pressed={open.includes(panel)}
        onClick={() => onToggle(panel)}
      />
    );
  return (
    <footer className="overlay__dock">
      <div className="overlay__dock-group">{GAME_GROUP.map(button)}</div>
      <div className="overlay__dock-group">
        {steamId &&
          Object.entries(STEAM_PAGES).map(([page, icon]) => (
            <DockButton
              key={page}
              icon={icon}
              label={t(page)}
              onClick={() =>
                onVisit(`https://steamcommunity.com/app/${steamId}/${page}/`)
              }
            />
          ))}
        {button("browser")}
      </div>
      <div className="overlay__dock-group">{PEOPLE_GROUP.map(button)}</div>
      {call?.active && <CallControls call={call.active} />}
      <div className="overlay__dock-group">
        <DockButton
          icon={Settings}
          label={t("settings")}
          onClick={onSettings}
        />
      </div>
    </footer>
  );
}
