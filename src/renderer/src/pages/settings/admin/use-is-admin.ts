import { useEffect, useState } from "react";

import { isAndroidApp } from "@renderer/device";
import { logger } from "@renderer/logger";
import { useMessappUserId } from "@renderer/pages/friends/messapp/use-messapp";

import { fetchIsAdmin } from "./admin-api";

/** True once the server confirms the signed-in account is the admin. Never on the phone,
 * so a lost one cannot manage accounts. The server checks the role again on every call. */
export function useIsAdmin() {
  const userId = useMessappUserId();
  const [adminId, setAdminId] = useState<string | null>(null);

  useEffect(() => {
    if (isAndroidApp || !userId) return;
    let current = true;
    const check = () =>
      fetchIsAdmin(userId)
        .then((isAdmin) => {
          if (current) setAdminId(isAdmin ? userId : null);
        })
        .catch((err) => logger.warn("Could not check the admin role", err));
    const hide = () => setAdminId(null);
    void check();
    window.addEventListener("online", check);
    window.addEventListener("offline", hide);
    return () => {
      current = false;
      window.removeEventListener("online", check);
      window.removeEventListener("offline", hide);
    };
  }, [userId]);

  // Compared, so signing out or switching accounts hides the section at once.
  return userId !== null && adminId === userId;
}
