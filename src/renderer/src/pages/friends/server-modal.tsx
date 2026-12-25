import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal, TextField } from "@renderer/components";
import { logger } from "@renderer/logger";
import { createServer, joinServer } from "./messapp/servers";
import { parseInviteCode, serverErrorKey } from "./messapp/servers-core";

interface ServerModalProps {
  visible: boolean;
  onClose: () => void;
  onEntered: (serverId: string) => Promise<void>;
}

/** Makes a server from a name, or joins one from an invite. */
export function ServerModal({
  visible,
  onClose,
  onEntered,
}: Readonly<ServerModalProps>) {
  const { t } = useTranslation("messapp");
  const [mode, setMode] = useState<"join" | "create">("join");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kept across retries of the same name, so a lost answer can't make two servers.
  const keyRef = useRef(crypto.randomUUID());
  const joining = mode === "join";

  const change = (next: string) => {
    setValue(next);
    setError(null);
    keyRef.current = crypto.randomUUID();
  };

  const close = () => {
    change("");
    setMode("join");
    onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const text = value.trim();
    if (busy || !text) return;

    const code = parseInviteCode(text);
    if (joining && !code) {
      setError(t("invite_error_invalid"));
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const id =
        joining && code
          ? await joinServer(code)
          : await createServer(text, keyRef.current);
      await onEntered(id);
      close();
    } catch (err) {
      logger.error("Failed to create or join a server", err);
      setError(t(serverErrorKey(err) ?? "action_failed"));
    } finally {
      setBusy(false);
    }
  };

  const action = joining ? "join_server" : "create_server";
  const working = joining ? "joining_server" : "creating_server";

  return (
    <Modal
      visible={visible}
      title={t("add_server")}
      onClose={() => !busy && close()}
    >
      <form className="friends__group-form" onSubmit={submit}>
        <div
          className="friends__tabs"
          role="group"
          aria-label={t("add_server")}
        >
          {(["join", "create"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={mode === key}
              className={`friends__tab ${mode === key ? "friends__tab--active" : ""}`}
              disabled={busy}
              onClick={() => {
                setMode(key);
                change("");
              }}
            >
              {t(key === "join" ? "join_with_invite" : "create_new")}
            </button>
          ))}
        </div>
        <TextField
          label={t(joining ? "invite_code" : "server_name")}
          placeholder={t(
            joining ? "invite_code_placeholder" : "server_name_placeholder"
          )}
          maxLength={joining ? undefined : 100}
          value={value}
          disabled={busy}
          onChange={(event) => change(event.target.value)}
        />
        <p className="friends__hint">{t("servers_not_encrypted")}</p>
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !value.trim()}>
          {t(busy ? working : action)}
        </Button>
      </form>
    </Modal>
  );
}
