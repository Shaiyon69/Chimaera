import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BrowserIcon,
  DeviceDesktopIcon,
  DeviceMobileIcon,
} from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";

export interface ChatDevice {
  id: string;
  name: string;
  kind: "desktop" | "phone" | "browser";
  addedAt: string;
  current: boolean;
}

export interface PendingDevice extends ChatDevice {
  matchCode: string[];
}

const DEVICE_ICONS = {
  desktop: DeviceDesktopIcon,
  phone: DeviceMobileIcon,
  browser: BrowserIcon,
};

interface DevicesProps {
  devices: ChatDevice[];
  pending: PendingDevice | null;
  onApprove: () => void;
  onRefuse: () => void;
  onRemove: (id: string) => void;
  onNewCode: () => void;
}

export function Devices({
  devices,
  pending,
  onApprove,
  onRefuse,
  onRemove,
  onNewCode,
}: Readonly<DevicesProps>) {
  const { t, i18n } = useTranslation("chat_security");
  const [removing, setRemoving] = useState<ChatDevice | null>(null);

  return (
    <div className="chat-security__page">
      <div className="chat-security__intro">
        <h2>{t("devices_title")}</h2>
        <p>{t("devices_description")}</p>
      </div>

      {pending && (
        <section className="chat-security__request">
          <h3>{t("request_title", { name: pending.name })}</h3>
          <p className="chat-security__text">{t("request_description")}</p>
          <div className="chat-security__match">
            {pending.matchCode.map((number, index) => (
              <span key={`${index}-${number}`}>{number}</span>
            ))}
          </div>
          <div className="chat-security__actions">
            <Button onClick={onApprove}>{t("request_approve")}</Button>
            <Button theme="outline" onClick={onRefuse}>
              {t("request_refuse")}
            </Button>
          </div>
        </section>
      )}

      <ul className="chat-security__devices">
        {devices.map((device) => {
          const Icon = DEVICE_ICONS[device.kind];
          return (
            <li key={device.id}>
              <Icon size={20} />
              <div className="chat-security__device">
                <span className="chat-security__device-name">
                  {device.name}
                </span>
                <span className="chat-security__text">
                  {device.current
                    ? t("this_device")
                    : t("added_on", {
                        date: new Date(device.addedAt).toLocaleDateString(
                          i18n.language,
                          { dateStyle: "medium" }
                        ),
                      })}
                </span>
              </div>
              {!device.current && (
                <Button
                  theme="outline"
                  aria-label={t("remove_named", { name: device.name })}
                  onClick={() => setRemoving(device)}
                >
                  {t("remove")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>

      <section className="chat-security__section">
        <h3>{t("recovery_code")}</h3>
        <p className="chat-security__text">{t("new_code_description")}</p>
        <div className="chat-security__actions">
          <Button theme="outline" onClick={onNewCode}>
            {t("new_code")}
          </Button>
        </div>
      </section>

      <ConfirmationModal
        visible={removing !== null}
        title={t("remove_title")}
        descriptionText={t("remove_confirm", { name: removing?.name })}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) onRemove(removing.id);
          setRemoving(null);
        }}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("remove")}
        confirmButtonTheme="danger"
      />
    </div>
  );
}
