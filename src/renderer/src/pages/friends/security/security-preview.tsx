// Dev builds only: the encryption screens on made-up data, until the real keys are
// connected (plan 2026-12-16-chimaera-chat-e2ee, milestone 3). Then delete this file.
// Its own labels are not translated because users never see them.
import { useState } from "react";
import { XIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components";
import { Devices, type ChatDevice, type PendingDevice } from "./devices";
import { KeyNotice } from "./key-notice";
import { LinkDevice } from "./link-device";
import { RecoveryCode } from "./recovery-code";
import { SafetyNumber } from "./safety-number";
import "./security.scss";

const SAMPLE_CODE = "7K3M-9QXA-PD42-VHNR-C6TE-08WJ-5BZG-F1YS";
const SAMPLE_NUMBER =
  "30418 77205 91364 08852 46190 23377 65021 19948 80736 54412 02989 37160";
const SAMPLE_DEVICES: ChatDevice[] = [
  {
    id: "1",
    name: "Desktop PC",
    kind: "desktop",
    addedAt: "2026-12-16",
    current: true,
  },
  {
    id: "2",
    name: "Laptop",
    kind: "desktop",
    addedAt: "2026-12-02",
    current: false,
  },
  {
    id: "3",
    name: "Firefox on Windows",
    kind: "browser",
    addedAt: "2026-11-20",
    current: false,
  },
];
const SAMPLE_PENDING: PendingDevice = {
  id: "4",
  name: "Android phone",
  kind: "phone",
  addedAt: "2026-12-16",
  current: false,
  matchCode: ["4821", "7036", "1594"],
};

const SCREENS = {
  recovery: "Recovery code",
  link: "New device",
  devices: "Devices",
  safety: "Safety number",
  changed: "Key changed",
  blocked: "Key changed, verified",
};
type Screen = keyof typeof SCREENS;

export function SecurityPreview({
  onClose,
}: Readonly<{ onClose: () => void }>) {
  const [screen, setScreen] = useState<Screen>("recovery");
  const [devices, setDevices] = useState(SAMPLE_DEVICES);
  const [pending, setPending] = useState<PendingDevice | null>(SAMPLE_PENDING);
  const [verified, setVerified] = useState(false);
  const [notice, setNotice] = useState(true);

  const open = (next: Screen) => {
    setScreen(next);
    setNotice(true);
  };
  const blocked = screen === "blocked" && notice;

  return (
    <div className="chat-security">
      <div className="chat-security__preview">
        <span className="chat-security__text">Preview with sample data</span>
        {(Object.keys(SCREENS) as Screen[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={screen === id}
            onClick={() => open(id)}
          >
            {SCREENS[id]}
          </button>
        ))}
        <button type="button" aria-label="Close preview" onClick={onClose}>
          <XIcon size={16} />
        </button>
      </div>

      <div className="chat-security__scroll" key={screen}>
        {screen === "recovery" && (
          <RecoveryCode
            code={SAMPLE_CODE}
            onCopy={() => navigator.clipboard.writeText(SAMPLE_CODE)}
            onSave={() => {}}
            onDone={() => open("devices")}
          />
        )}
        {screen === "link" && (
          <LinkDevice
            matchCode={SAMPLE_PENDING.matchCode}
            onRecover={async () => {
              throw new Error("sample: every code is wrong");
            }}
          />
        )}
        {screen === "devices" && (
          <Devices
            devices={devices}
            pending={pending}
            onApprove={() => {
              setDevices([...devices, SAMPLE_PENDING]);
              setPending(null);
            }}
            onRefuse={() => setPending(null)}
            onRemove={(id) => setDevices(devices.filter((d) => d.id !== id))}
            onNewCode={() => open("recovery")}
          />
        )}
        {screen === "safety" && (
          <SafetyNumber
            name="Robin"
            number={SAMPLE_NUMBER}
            verified={verified}
            onVerifiedChange={setVerified}
          />
        )}
        {(screen === "changed" || screen === "blocked") && (
          <div className="friends__thread">
            <div className="friends__messages friends__lines">
              <div className="friends__message friends__message--starts">
                <div className="friends__bubble friends__bubble--end">
                  New PC is finally set up
                </div>
              </div>
              <div className="friends__message friends__message--mine friends__message--starts">
                <div className="friends__bubble friends__bubble--mine friends__bubble--end">
                  Nice, up for a round later?
                </div>
              </div>
            </div>
            {notice && (
              <KeyNotice
                name="Robin"
                blocked={blocked}
                onCompare={() => {
                  setVerified(false);
                  open("safety");
                }}
                onDismiss={() => setNotice(false)}
              />
            )}
            <div className="friends__composer">
              <textarea
                className="friends__input"
                rows={1}
                aria-label="Sample message"
                placeholder="Write a message"
                disabled={blocked}
              />
              <Button disabled>Send</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
