import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { KebabHorizontalIcon } from "@primer/octicons-react";

import {
  Button,
  Modal,
  SelectField,
  TextField,
  type ButtonProps,
} from "@renderer/components";
import {
  DropdownMenu,
  type DropdownMenuItem,
} from "@renderer/components/dropdown-menu/dropdown-menu";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import type { MessappProfile } from "./messapp/api";
import { shownName } from "./messapp/profile-merge";
import {
  banMember,
  fetchServerBans,
  fetchServerMembers,
  kickMember,
  setMemberRank,
  timeOutMember,
  unbanMember,
  type ServerMember,
} from "./messapp/servers";
import {
  canManage,
  outranks,
  serverErrorKey,
  type ChatServer,
} from "./messapp/servers-core";
import { useAcceptedFriends } from "./messapp/use-messapp";
import { PersonAvatar } from "./person-avatar";
import { PersonName } from "./person-name";

type Penalty = "time_out" | "kick" | "ban";

const TIMEOUTS = [
  { minutes: 10, count: 10, unit: "minute" },
  { minutes: 60, count: 1, unit: "hour" },
  { minutes: 1440, count: 1, unit: "day" },
  { minutes: 10080, count: 7, unit: "day" },
  // The longest the server takes.
  { minutes: 40320, count: 28, unit: "day" },
];
const MAX_REASON = 500;

const isTimedOut = ({ timedOutUntil }: ServerMember) =>
  timedOutUntil !== null && Date.parse(timedOutUntil) > Date.now();

interface PenaltyModalProps {
  server: ChatServer;
  penalty: Penalty;
  profileId: string;
  name: string;
  onClose: () => void;
  onDone: () => void;
}

/** Times out, removes or bans one member, with an optional reason for the server's log. */
function PenaltyModal({
  server,
  penalty,
  profileId,
  name,
  onClose,
  onDone,
}: Readonly<PenaltyModalProps>) {
  const { t, i18n } = useTranslation("messapp");
  const [minutes, setMinutes] = useState(TIMEOUTS[0].minutes);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const why = reason.trim() || null;
    try {
      if (penalty === "time_out") {
        await timeOutMember(server.id, profileId, minutes, why);
      } else {
        await (penalty === "kick" ? kickMember : banMember)(
          server.id,
          profileId,
          why
        );
      }
      onDone();
    } catch (err) {
      logger.error("Failed to moderate a server member", err);
      setError(t(serverErrorKey(err) ?? "action_failed"));
      setBusy(false);
    }
  };

  const theme: ButtonProps["theme"] =
    penalty === "time_out" ? "primary" : "danger";
  return (
    <Modal
      visible
      title={t(`${penalty}_member`)}
      description={t(`${penalty}_member_confirm`, {
        name,
        server: server.name,
      })}
      onClose={() => !busy && onClose()}
    >
      <form className="friends__group-form" onSubmit={submit}>
        {penalty === "time_out" && (
          <SelectField
            label={t("time_out_length")}
            value={minutes}
            disabled={busy}
            onChange={(event) => setMinutes(Number(event.target.value))}
            options={TIMEOUTS.map(({ minutes, count, unit }) => ({
              key: String(minutes),
              value: String(minutes),
              label: new Intl.NumberFormat(i18n.language, {
                style: "unit",
                unit,
                unitDisplay: "long",
              }).format(count),
            }))}
          />
        )}
        <TextField
          label={t("moderation_reason")}
          maxLength={MAX_REASON}
          value={reason}
          disabled={busy}
          onChange={(event) => setReason(event.target.value)}
        />
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" theme={theme} disabled={busy}>
          {t(`${penalty}_member`)}
        </Button>
      </form>
    </Modal>
  );
}

interface ServerMembersProps {
  userId: string;
  server: ChatServer;
}

/** Everyone in the server, with what my rank lets me do to each. */
export function ServerMembers({
  userId,
  server,
}: Readonly<ServerMembersProps>) {
  const { t } = useTranslation("messapp");
  const { showErrorToast } = useToast();
  const [members, setMembers] = useState<ServerMember[] | null>(null);
  const [bans, setBans] = useState<MessappProfile[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [acting, setActing] = useState<{
    penalty: Penalty;
    profile: MessappProfile;
  } | null>(null);
  const manages = canManage(server.myRank);

  const load = useCallback(async () => {
    try {
      const [everyone, banned] = await Promise.all([
        fetchServerMembers(server.id),
        manages ? fetchServerBans(server.id) : [],
      ]);
      setMembers(everyone);
      setBans(banned);
      setFailed(false);
    } catch (err) {
      logger.error("Failed to load server members", err);
      setFailed(true);
    }
  }, [server.id, manages]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (err) {
      logger.error("Failed to change a server member", err);
      showErrorToast(t(serverErrorKey(err) ?? "action_failed"));
    }
    await load();
    setBusy(false);
  };

  const friends = useAcceptedFriends(userId);
  const nameOf = (profile: MessappProfile) =>
    shownName(profile) || t("unknown_person");

  const actionsFor = (member: ServerMember): DropdownMenuItem[] => {
    const { profile, rank } = member;
    if (profile.id === userId || !outranks(server.myRank, rank)) return [];
    const ask = (penalty: Penalty) => () => setActing({ penalty, profile });
    const ranks = (["admin", "moderator", "member"] as const).filter(
      (next) => server.myRank === "owner" && next !== rank
    );
    return [
      ...ranks.map((next) => ({
        label: t(`make_${next}`),
        disabled: busy,
        onClick: () =>
          void run(() => setMemberRank(server.id, profile.id, next)),
      })),
      isTimedOut(member)
        ? {
            label: t("end_time_out"),
            disabled: busy,
            onClick: () =>
              void run(() => timeOutMember(server.id, profile.id, 0, null)),
          }
        : { label: t("time_out_member"), onClick: ask("time_out") },
      { label: t("kick_member"), onClick: ask("kick") },
      { label: t("ban_member"), show: manages, onClick: ask("ban") },
    ];
  };

  const memberRow = (member: ServerMember) => {
    const { profile, rank, timedOutUntil } = member;
    const actions = actionsFor(member);
    return (
      <li key={profile.id} className="friends__row friends__member">
        <PersonAvatar profile={profile} />
        <span className="friends__person">
          <PersonName
            id={profile.id}
            name={profile.id === userId ? t("you") : nameOf(profile)}
            isFriend={friends.some((f) => f.profile.id === profile.id)}
          />
          {rank !== "member" && (
            <span className="friends__status">{t(rank)}</span>
          )}
          {timedOutUntil && isTimedOut(member) && (
            <span className="friends__status">
              {t("timed_out_until", {
                // No year, 28 days is the longest; the row is narrow.
                time: new Date(timedOutUntil).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                }),
              })}
            </span>
          )}
        </span>
        {actions.length > 0 && (
          <DropdownMenu align="end" items={actions}>
            <button
              type="button"
              className="friends__menu"
              aria-label={t("server_actions", { name: nameOf(profile) })}
            >
              <KebabHorizontalIcon size={16} />
            </button>
          </DropdownMenu>
        )}
      </li>
    );
  };

  return (
    <>
      {failed && (
        <div className="friends__retry" role="alert">
          <p className="friends__error">{t("members_failed")}</p>
          <Button theme="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {!members && !failed && (
        <SkeletonRows label={t("loading_members")} count={3} />
      )}
      {members && <ul className="friends__group">{members.map(memberRow)}</ul>}
      {bans.length > 0 && (
        <section aria-label={t("banned")}>
          <h4 className="friends__category">{t("banned")}</h4>
          <ul className="friends__group">
            {bans.map((profile) => (
              <li key={profile.id} className="friends__row friends__member">
                <PersonAvatar profile={profile} />
                <span className="friends__person">
                  <span className="friends__name">{nameOf(profile)}</span>
                </span>
                <Button
                  theme="outline"
                  disabled={busy}
                  aria-label={t("unban_named", { name: nameOf(profile) })}
                  onClick={() =>
                    void run(() => unbanMember(server.id, profile.id))
                  }
                >
                  {t("unban")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {acting && (
        <PenaltyModal
          server={server}
          penalty={acting.penalty}
          profileId={acting.profile.id}
          name={nameOf(acting.profile)}
          onClose={() => setActing(null)}
          onDone={() => {
            setActing(null);
            void load();
          }}
        />
      )}
    </>
  );
}
