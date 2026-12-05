import React, { useEffect, useRef } from "react";

interface TurnstileWidgetProps {
  siteKey: string;
  onVerify: (token: string) => void;
  onExpire?: () => void;
  theme?: "dark" | "light" | "auto";
  resetCounter?: number;
}

const TURNSTILE_SCRIPT_ID = "cf-turnstile-api-script";

export const TurnstileWidget: React.FC<TurnstileWidgetProps> = ({
  siteKey,
  onVerify,
  onExpire,
  theme = "dark",
  resetCounter = 0,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onVerifyRef = useRef(onVerify);
  const onExpireRef = useRef(onExpire);

  useEffect(() => {
    onVerifyRef.current = onVerify;
    onExpireRef.current = onExpire;
  }, [onVerify, onExpire]);

  useEffect(() => {
    const cleanSiteKey = siteKey.trim();
    if (!cleanSiteKey || typeof window === "undefined") return;

    let cancelled = false;

    const renderWidget = () => {
      if (cancelled) return;
      const w = window as any;
      const el = containerRef.current;
      if (!w.turnstile || !el) return;

      if (widgetIdRef.current !== null) {
        try {
          w.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
      el.replaceChildren();

      widgetIdRef.current = w.turnstile.render(el, {
        sitekey: cleanSiteKey,
        theme,
        callback: (token: string) => {
          onVerifyRef.current(token);
        },
        "expired-callback": () => {
          onVerifyRef.current("");
          onExpireRef.current?.();
        },
        "error-callback": () => {
          onVerifyRef.current("");
        },
      });
    };

    if ((window as any).turnstile) {
      renderWidget();
    } else {
      let script = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement("script");
        script.id = TURNSTILE_SCRIPT_ID;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", renderWidget);
      return () => {
        cancelled = true;
        script?.removeEventListener("load", renderWidget);
        if (widgetIdRef.current !== null && (window as any).turnstile) {
          try {
            (window as any).turnstile.remove(widgetIdRef.current);
          } catch {}
          widgetIdRef.current = null;
        }
      };
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current !== null && (window as any).turnstile) {
        try {
          (window as any).turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, theme]);

  // Turnstile tokens are single-use: reset cleanly after each submit or mode switch
  useEffect(() => {
    if (resetCounter === 0) return;
    const w = window as any;
    if (w?.turnstile && widgetIdRef.current !== null) {
      try {
        w.turnstile.reset(widgetIdRef.current);
      } catch {}
    }
  }, [resetCounter]);

  if (!siteKey.trim()) return null;

  return (
    <div
      ref={containerRef}
      style={{
        minHeight: "65px",
        display: "flex",
        justifyContent: "center",
        margin: "8px 0",
      }}
    />
  );
};
