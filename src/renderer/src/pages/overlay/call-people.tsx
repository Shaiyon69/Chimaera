import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HeadphoneOff, MicOff, MonitorUp } from "lucide-react";
import cn from "classnames";

import { Avatar } from "@renderer/components";

import { callTime } from "../friends/messapp/call-core";
import type { CallView, HudNote } from "../friends/messapp/call-view-core";
import { PersonAvatar } from "../friends/person-avatar";
import "./call-people.scss";

type ActiveCall = NonNullable<CallView["active"]>;

/** Everyone in the call; a ring around the picture says who speaks. */
export function CallPeople({
  call,
  limit = Infinity,
}: Readonly<{ call: ActiveCall; limit?: number }>) {
  const { t } = useTranslation("messapp");
  const hidden = call.people.length - limit;
  return (
    <ul className="call-people">
      {call.people.slice(0, limit).map((person) => (
        <li
          key={person.id}
          className={cn("call-people__person", {
            "call-people__person--speaking": person.speaking,
          })}
        >
          <span className="call-people__picture">
            {person.profile && <PersonAvatar profile={person.profile} small />}
          </span>
          <span className="call-people__name">
            <span>{person.mine ? t("call_you") : person.name}</span>
            {person.muted && (
              <MicOff size={14} role="img" aria-label={t("call_is_muted")} />
            )}
            {person.sharesScreen && (
              <MonitorUp
                size={14}
                role="img"
                aria-label={t("call_shares_screen")}
              />
            )}
            {person.mine && call.deafened && (
              <HeadphoneOff size={14} aria-hidden="true" />
            )}
          </span>
        </li>
      ))}
      {hidden > 0 && (
        <li className="call-people__person">
          <span className="call-people__name">+{hidden}</span>
        </li>
      )}
    </ul>
  );
}

/** "Ringing", or how long the call has lasted. */
export function CallLength({ call }: Readonly<{ call: ActiveCall }>) {
  const { t } = useTranslation("messapp");
  const [now, setNow] = useState(Date.now);
  const { startedAt, phase, people } = call;
  useEffect(() => {
    if (startedAt === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  if (phase !== "on") {
    return <>{t(phase === "ringing" ? "call_ringing" : "call_joining")}</>;
  }
  if (startedAt === null || people.length < 2) return <>{t("call_alone")}</>;
  return <>{callTime((now - startedAt) / 1000)}</>;
}

/** New chat messages, as short cards. */
export function Notes({ notes }: Readonly<{ notes: HudNote[] }>) {
  return (
    <ul className="hud-notes" role="status">
      {notes.map((note) => (
        <li key={note.id} className="hud-card">
          {note.picture && <Avatar size={36} src={note.picture} alt="" />}
          <span className="hud-card__text">
            <strong>{note.title}</strong>
            <span>{note.body}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
