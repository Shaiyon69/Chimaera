import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceDesktopIcon, GlobeIcon } from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";

interface DevicesProps {
  devices: ChatDeviceInfo[];
  onRemove: (id: string) => void;
}

// Approving a new device and making a new code come back in milestone 4
// (request_* and new_code* strings kept).
export function Devices({ devices, onRemove }: Readonly<DevicesProps>) {
  const { t } = useTranslation("chat_security");
  const [removing, setRemoving] = useState<ChatDeviceInfo | null>(null);

  return (
    <div className="chat-security__page">
      <div className="chat-security__intro">
        <h2>{t("devices_title")}</h2>
        <p>{t("devices_description")}</p>
      </div>

      <ul className="chat-security__devices">
        {devices.map((device) => {
          return (
            <li key={device.id}>
              {device.browser ? (
                <GlobeIcon size={20} />
              ) : (
                <DeviceDesktopIcon size={20} />
              )}
              <div className="chat-security__device">
                <span className="chat-security__device-name">
                  {device.name}
                </span>
                {device.browser && (
                  <span className="chat-security__text">
                    {t("device_browser")}
                  </span>
                )}
                {device.current && (
                  <span className="chat-security__text">
                    {t("this_device")}
                  </span>
                )}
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
