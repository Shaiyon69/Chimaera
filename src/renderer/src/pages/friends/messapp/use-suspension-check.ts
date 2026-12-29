import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

import { logger } from "@renderer/logger";

import { messapp } from "./client";
import { isSuspended } from "./errors";
import { onReturn } from "./on-return";
import { logoutMessapp } from "./use-messapp";

const CHECK_MS = 60_000;

/** Signs a suspended account out and says so on the sign-in screen. Mount once, app-wide. */
export function useSuspensionCheck(userId: string | null) {
  const navigate = useNavigate();

  useEffect(() => {
    if (!userId) return;

    let stopped = false;
    // Coming back fires two events, and a slow answer can outlast a minute.
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const { error } = await messapp.rpc("own_web_access");
        // Any other error, being offline included, says nothing about the account.
        if (stopped || !isSuspended(error)) return;
        await logoutMessapp(userId);
        navigate("/sign-in", { state: { suspended: true } });
      } catch (err) {
        // Still signed in; the next check tries again.
        logger.error("Failed to check for a suspension", err);
      } finally {
        checking = false;
      }
    };

    void check();
    const timer = setInterval(() => void check(), CHECK_MS);
    const stopReturn = onReturn(() => void check());
    return () => {
      stopped = true;
      clearInterval(timer);
      stopReturn();
    };
  }, [userId, navigate]);
}
