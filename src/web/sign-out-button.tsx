import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SignOutIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components/button/button";
import { ConfirmationModal } from "@renderer/components/confirmation-modal/confirmation-modal";
import { Modal } from "@renderer/components/modal/modal";
import { logger } from "@renderer/logger";
import {
  chatToken,
  useE2eePhase,
} from "@renderer/pages/friends/messapp/e2ee-chat";
import type { E2eePhase } from "@renderer/pages/friends/messapp/e2ee-start-core";
import { forgetHere, signOutHere } from "./access";

const ANSWER_MS = 5000;

/** Whether forgetting this browser leaves only the recovery code. */
const isOnlyDevice = async (phase: E2eePhase): Promise<boolean | "unknown"> => {
  // This browser has no messages that another device would lack.
  if (phase === "recover") return false;
  if (phase !== "ready") return "unknown";
  try {
    const devices = await Promise.race([
      chatToken().then((token) => window.electron.chatDevices(token)),
      new Promise<null>((resolve) => setTimeout(resolve, ANSWER_MS, null)),
    ]);
    return devices ? !devices.some(({ current }) => !current) : "unknown";
  } catch (err) {
    logger.error("Failed to check the other chat devices", err);
    return "unknown";
  }
};

type Step = "closed" | "choose" | "checking" | "only" | "unknown";

/** Signs out, and asks first what stays in this browser. */
export function SignOutButton() {
  const { t } = useTranslation("web");
  const phase = useE2eePhase();
  const [step, setStep] = useState<Step>("closed");
  // Closing the dialog during the check must also stop what comes after it.
  const checking = useRef(false);

  const close = () => {
    checking.current = false;
    setStep("closed");
  };
  const forget = async () => {
    checking.current = true;
    setStep("checking");
    const only = await isOnlyDevice(phase);
    if (!checking.current) return;
    checking.current = false;
    if (only) setStep(only === true ? "only" : "unknown");
    else void forgetHere();
  };
  const busy = step === "checking";

  return (
    <>
      <Button theme="outline" onClick={() => setStep("choose")}>
        <SignOutIcon size={16} />
        {t("sign_out")}
      </Button>
      <Modal
        visible={step === "choose" || busy}
        title={t("sign_out_title")}
        onClose={close}
      >
        <div className="sign-out">
          <p>{t("sign_out_body")}</p>
          <p>{t("sign_out_shared")}</p>
          <div className="sign-out__actions">
            <Button theme="outline" onClick={close}>
              {t("cancel")}
            </Button>
            <Button
              theme="outline"
              disabled={busy}
              onClick={() => void forget()}
            >
              {t(busy ? "forget_checking" : "sign_out_forget")}
            </Button>
            <Button disabled={busy} onClick={() => void signOutHere()}>
              {t("sign_out")}
            </Button>
          </div>
        </div>
      </Modal>
      <ConfirmationModal
        visible={step === "only" || step === "unknown"}
        title={t("forget_title")}
        descriptionText={t(
          step === "unknown" ? "forget_unknown" : "forget_only_device"
        )}
        onClose={close}
        onConfirm={() => void forgetHere()}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("sign_out_forget")}
        confirmButtonTheme="danger"
      />
    </>
  );
}
