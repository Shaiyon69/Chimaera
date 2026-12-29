import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  AlertIcon,
  ArrowLeftIcon,
  BellIcon,
  CopyIcon,
  HashIcon,
  IdBadgeIcon,
  KebabHorizontalIcon,
  LinkIcon,
  LogIcon,
  PencilIcon,
  PeopleIcon,
  PlusIcon,
  SignOutIcon,
  TrashIcon,
} from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";
import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { useToast } from "@renderer/hooks";
import { hasCalls } from "@renderer/device";
import { logger } from "@renderer/logger";
import {
  channelWarmer,
  deleteServer,
  getInviteCode,
  leaveServer,
  editServer,
} from "./messapp/servers";
import {
  canManage,
  canModerate,
  channelSections,
  isPrivate,
  isChannelUnread,
  type ChatServer,
  type ServerChannel,
} from "./messapp/servers-core";
import type { ServerList, useServers } from "./messapp/use-servers";
import { PersonAvatar } from "./person-avatar";
import { PrivateMark } from "./server-access";
import { ServerChannels } from "./server-channels";
import { EditServerModal } from "./server-edit-modals";
import { ServerInvites } from "./server-invites";
import { ServerLog } from "./server-log";
import { ServerMembers } from "./server-members";
import { ServerModal } from "./server-modal";
import { ServerNotifications } from "./server-notifications";
import { ServerRoles } from "./server-roles";
import { VoiceChannelRow } from "./voice-channel-row";

/** What fills an opened server's page. Each replaces the last; back returns to the channels. */
type View =
  | "channels"
  | "members"
  | "notifications"
  | "edit_channels"
  | "roles"
  | "invites"
  | "moderation_log";

const mayOpen = (view: View, { myRank }: ChatServer) => {
  if (["channels", "members", "notifications"].includes(view)) return true;
  return view === "moderation_log" ? canModerate(myRank) : canManage(myRank);
};

export const isUnreadIn = (
  { servers, reads }: ServerList,
  channel: ServerChannel
) => {
  const server = servers.find(({ id }) => id === channel.serverId);
  return (
    server !== undefined &&
    channel.type === "text" &&
    isChannelUnread(channel, reads.get(channel.id), server.joinedAt)
  );
};

interface ServersPanelProps {
  userId: string;
  servers: ReturnType<typeof useServers>;
  activeId: string | null;
  onSelectChannel: (channelId: string) => void;
}

function ListName({
  name,
  unread,
}: Readonly<{ name: string; unread: boolean }>) {
  const { t } = useTranslation("messapp");
  return (
    <>
      <span
        className={`friends__channel-name ${unread ? "friends__channel-name--unread" : ""}`}
      >
        {name}
      </span>
      {unread && (
        <span className="friends__unread" role="img" aria-label={t("unread")} />
      )}
    </>
  );
}

/** My servers, or one page of the server I opened. */
export function ServersPanel({
  userId,
  servers: { list, failed, refreshServers },
  activeId,
  onSelectChannel,
}: Readonly<ServersPanelProps>) {
  const { t } = useTranslation("messapp");
  const { showSuccessToast, showErrorToast } = useToast();
  const [openId, setOpenId] = useState<string | null>(
    () =>
      list?.channels.find((channel) => channel.id === activeId)?.serverId ??
      null
  );
  const opened = list?.servers.find((server) => server.id === openId);
  const [chosenView, setView] = useState<View>("channels");
  // A lost rank closes the pages it opened.
  const view = opened && mayOpen(chosenView, opened) ? chosenView : "channels";
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [exiting, setExiting] = useState<ChatServer | null>(null);
  const [busy, setBusy] = useState(false);
  const owns = exiting?.ownerId === userId;

  // The pressed button goes away with its page, so the focus moves to its counterpart.
  const panelRef = useRef<HTMLDivElement>(null);
  const show = (serverId: string | null) => {
    flushSync(() => {
      setOpenId(serverId);
      setView("channels");
      setEditing(false);
    });
    panelRef.current
      ?.querySelector<HTMLElement>(
        serverId ? "[data-server-back]" : `[data-server-id="${openId}"]`
      )
      ?.focus();
  };

  const showView = (next: View) => {
    flushSync(() => setView(next));
    panelRef.current?.querySelector<HTMLElement>("[data-server-back]")?.focus();
  };

  const enter = async (serverId: string) => {
    const next = await refreshServers();
    setOpenId(serverId);
    setView("channels");
    const first = channelSections(next?.channels ?? [], serverId)
      .flatMap((section) => section.channels)
      .find((channel) => channel.type === "text");
    if (first) onSelectChannel(first.id);
  };

  const copyInvite = async (server: ChatServer) => {
    try {
      // Through Rust: the webview may refuse a copy this long after the click.
      await globalThis.electron.clipboard.writeText(
        await getInviteCode(userId, server.id)
      );
      showSuccessToast(
        t("invite_copied"),
        t("invite_copied_hint", { name: server.name })
      );
    } catch (err) {
      logger.error("Failed to copy an invite", err);
      showErrorToast(t("invite_copy_failed"));
    }
  };

  const exit = async () => {
    if (!exiting || busy) return;
    setBusy(true);
    try {
      await (owns ? deleteServer : leaveServer)(exiting.id);
      setExiting(null);
      await refreshServers();
    } catch (err) {
      logger.error("Failed to leave or delete a server", err);
      setExiting(null);
      showErrorToast(t("action_failed"));
    } finally {
      setBusy(false);
    }
  };

  const channelRow = (channel: ServerChannel) => {
    const active = channel.id === activeId;
    const unread = list !== null && isUnreadIn(list, channel);
    return (
      <li key={channel.id} className="friends__row">
        <button
          type="button"
          className={`friends__select ${active ? "friends__select--active" : ""}`}
          aria-current={active ? "true" : undefined}
          onPointerEnter={() => {
            if (!active) channelWarmer.warm(channel.id);
          }}
          onPointerLeave={channelWarmer.cancel}
          onClick={() => onSelectChannel(channel.id)}
        >
          {isPrivate(channel.access ?? channel.category.access) ? (
            <PrivateMark />
          ) : (
            <HashIcon size={16} />
          )}
          <ListName name={channel.name} unread={unread} />
        </button>
      </li>
    );
  };

  const serverRow = (server: ChatServer) => (
    <li key={server.id} className="friends__row">
      <button
        type="button"
        className="friends__select"
        data-server-id={server.id}
        onClick={() => show(server.id)}
      >
        <span className="friends__avatar">
          <PersonAvatar
            profile={{
              id: server.id,
              username: server.name,
              unique_tag: null,
              public_key: null,
              avatar_url: server.iconUrl,
            }}
          />
        </span>
        <ListName
          name={server.name}
          unread={
            list?.channels.some(
              (channel) =>
                channel.serverId === server.id && isUnreadIn(list, channel)
            ) ?? false
          }
        />
      </button>
    </li>
  );

  const channelList = (server: ChatServer) => {
    const sections = channelSections(
      (list?.channels ?? []).filter(({ type }) => hasCalls || type === "text"),
      server.id
    );
    return (
      <>
        {sections.length === 0 && (
          <p className="friends__empty">{t("no_channels")}</p>
        )}
        {sections.map((section) => (
          <section key={section.id} aria-label={section.name}>
            {sections.length > 1 && (
              <h4 className="friends__category">{section.name}</h4>
            )}
            <ul className="friends__group">
              {section.channels.map((channel) =>
                hasCalls && channel.type === "voice" ? (
                  <VoiceChannelRow
                    key={channel.id}
                    userId={userId}
                    server={server}
                    channel={channel}
                  />
                ) : (
                  channelRow(channel)
                )
              )}
            </ul>
          </section>
        ))}
      </>
    );
  };

  const serverMenu = (server: ChatServer) => {
    const mine = server.ownerId === userId;
    const manages = canManage(server.myRank);
    return (
      <DropdownMenu
        align="end"
        items={[
          {
            label: t("copy_invite"),
            icon: <CopyIcon size={16} />,
            onClick: () => void copyInvite(server),
          },
          {
            label: t("members"),
            icon: <PeopleIcon size={16} />,
            onClick: () => showView("members"),
          },
          {
            label: t("notifications"),
            icon: <BellIcon size={16} />,
            onClick: () => showView("notifications"),
          },
          {
            label: t("edit_channels"),
            icon: <HashIcon size={16} />,
            show: manages,
            onClick: () => showView("edit_channels"),
          },
          {
            label: t("roles"),
            icon: <IdBadgeIcon size={16} />,
            show: manages,
            onClick: () => showView("roles"),
          },
          {
            label: t("invites"),
            icon: <LinkIcon size={16} />,
            show: manages,
            onClick: () => showView("invites"),
          },
          {
            label: t("moderation_log"),
            icon: <LogIcon size={16} />,
            show: canModerate(server.myRank),
            onClick: () => showView("moderation_log"),
          },
          {
            label: t("edit_server"),
            icon: <PencilIcon size={16} />,
            show: manages,
            onClick: () => setEditing(true),
          },
          {
            label: t(mine ? "delete_server" : "leave_server"),
            icon: mine ? <TrashIcon size={16} /> : <SignOutIcon size={16} />,
            onClick: () => setExiting(server),
          },
        ]}
      >
        <button
          type="button"
          className="friends__menu"
          aria-label={t("server_actions", { name: server.name })}
        >
          <KebabHorizontalIcon size={18} />
        </button>
      </DropdownMenu>
    );
  };

  const serverPage = (server: ChatServer) => {
    const inside = view !== "channels";
    return (
      <div key={server.id} className="friends__channels">
        <div className="friends__server-head">
          <button
            type="button"
            className="friends__menu"
            data-server-back
            aria-label={t(inside ? "back_to_channels" : "back_to_servers")}
            onClick={() => (inside ? showView("channels") : show(null))}
          >
            <ArrowLeftIcon size={18} />
          </button>
          <h3>{inside ? t(view) : server.name}</h3>
          {!inside && serverMenu(server)}
        </div>
        {view === "channels" && channelList(server)}
        {view === "members" && (
          <ServerMembers userId={userId} server={server} />
        )}
        {view === "notifications" && (
          <ServerNotifications userId={userId} server={server} />
        )}
        {view === "edit_channels" && (
          <ServerChannels
            server={server}
            channels={list?.channels ?? []}
            onChanged={refreshServers}
          />
        )}
        {view === "roles" && <ServerRoles server={server} />}
        {view === "invites" && <ServerInvites server={server} />}
        {view === "moderation_log" && <ServerLog server={server} />}
      </div>
    );
  };

  return (
    <div ref={panelRef} className="friends__tab-panel" role="tabpanel">
      {failed && (
        <div className="friends__retry" role="alert">
          <p className="friends__error">{t("servers_failed")}</p>
          <Button theme="outline" onClick={() => void refreshServers()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {!list && !failed && (
        <SkeletonRows label={t("loading_servers")} count={3} />
      )}
      {opened && serverPage(opened)}
      {list && !opened && (
        <>
          <div className="friends__list-head">
            <h3 className="friends__heading">{t("servers")}</h3>
            <button
              type="button"
              className="friends__menu"
              aria-label={t("add_server")}
              title={t("add_server")}
              onClick={() => setAdding(true)}
            >
              <PlusIcon size={18} />
            </button>
          </div>
          {list.servers.length === 0 ? (
            <p className="friends__empty">{t("no_servers")}</p>
          ) : (
            <ul className="friends__group">{list.servers.map(serverRow)}</ul>
          )}
        </>
      )}

      <ServerModal
        visible={adding}
        onClose={() => setAdding(false)}
        onEntered={enter}
      />
      {editing && opened && (
        <EditServerModal
          server={opened}
          onSave={async (name, picture) => {
            await editServer(userId, opened, name, picture);
            await refreshServers();
          }}
          onClose={() => setEditing(false)}
        />
      )}
      <ConfirmationModal
        visible={exiting !== null}
        title={t(owns ? "delete_server" : "leave_server")}
        descriptionText={t(
          owns ? "delete_server_confirm" : "leave_server_confirm",
          { name: exiting?.name }
        )}
        onClose={() => setExiting(null)}
        onConfirm={() => void exit()}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t(owns ? "delete_server" : "leave")}
        confirmButtonIcon={<AlertIcon size={16} />}
        confirmButtonTheme="danger"
        buttonsIsDisabled={busy}
      />
    </div>
  );
}
