import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useLibrary, useUserDetails } from "@renderer/hooks";
import { resolveImageSource } from "@renderer/components/game-art/image-source";
import { AuthForm } from "./auth-form";
import { useMessappUserId } from "./messapp/use-messapp";
import "./friends.scss";
import "./sign-in.scss";

const MAX_ART = 3;
const ART_MS = 9000;

/** Wide art of the games played last, one picture at a time. */
function SignInBackdrop() {
  const { library } = useLibrary();
  const [broken, setBroken] = useState<string[]>([]);
  const [turn, setTurn] = useState(0);

  // Anyone can see this screen, so games kept private stay out of it.
  const art = library
    .filter(
      (game) => !game.isDeleted && !game.isConcealed && !game.isHiddenFromOthers
    )
    .sort(
      (a, b) =>
        new Date(b.lastTimePlayed ?? 0).getTime() -
        new Date(a.lastTimePlayed ?? 0).getTime()
    )
    .map((game) =>
      [game.customHeroImageUrl, game.libraryHeroImageUrl].find(
        (url) => url && !broken.includes(url)
      )
    )
    .filter((url): url is string => Boolean(url))
    .slice(0, MAX_ART);
  const count = art.length;

  useEffect(() => {
    if (
      count < 2 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const timer = setInterval(() => setTurn((current) => current + 1), ART_MS);
    return () => clearInterval(timer);
  }, [count]);

  return (
    <div className="sign-in__backdrop" aria-hidden="true">
      {art.map((url, index) => (
        <img
          key={url}
          className={`sign-in__art${index === turn % count ? " sign-in__art--shown" : ""}`}
          src={resolveImageSource(url, Math.ceil(window.screen.height))}
          alt=""
          onError={() => setBroken((current) => [...current, url])}
        />
      ))}
    </div>
  );
}

/** The MESSAPP sign-in, opened from the profile button; leaves for the profile once signed in. */
export default function SignIn() {
  const navigate = useNavigate();
  // Set by the suspension check, which signed this person out.
  const { state } = useLocation();
  const userId = useMessappUserId();
  const { userDetails } = useUserDetails();

  useEffect(() => {
    if (userId)
      navigate(userDetails ? `/profile/${userDetails.id}` : "/", {
        replace: true,
      });
  }, [userId, userDetails, navigate]);

  return (
    <div className="sign-in">
      <SignInBackdrop />
      <AuthForm suspended={Boolean(state?.suspended)} />
    </div>
  );
}
