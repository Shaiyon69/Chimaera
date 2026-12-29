import { type ReactNode, useEffect } from "react";

import icon from "../renderer/src/assets/icons/chimaera.png";

interface PageProps {
  title: string;
  /** Moves keyboard and screen reader users to a title that replaced what they were using. */
  focusTitle?: boolean;
  children: ReactNode;
}

const focus = (element: HTMLElement | null) => element?.focus();

export function Page({ title, focusTitle, children }: Readonly<PageProps>) {
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = "Chimaera";
    };
  }, [title]);

  return (
    <main className="page">
      <p className="page__brand">
        <img src={icon} alt="" width={48} height={48} />
        Chimaera
      </p>
      <h1 tabIndex={-1} ref={focusTitle ? focus : undefined}>
        {title}
      </h1>
      {children}
    </main>
  );
}
