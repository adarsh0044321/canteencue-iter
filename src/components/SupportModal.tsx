import React, { useState } from "react";
import {
  X,
  Mail,
  Globe,
  ExternalLink,
  Copy,
  Check,
  Send,
  CheckCircle2,
  AlertCircle,
  MessageSquareHeart,
  Briefcase,
  Lock,
} from "lucide-react";

import { TurnstileWidget } from "./TurnstileWidget";
import { getSupabaseClient } from "../services/supabaseClient";

interface SupportModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultName?: string;
  defaultEmail?: string;
  isAuthenticated?: boolean;
  onRequireLogin?: () => void;
}

const SUPPORT_LINKS = {
  name: "Adarsh Kumar Singh",
  email: "adarshkumarsingh004@gmail.com",
  linkedin: "https://www.linkedin.com/in/adarsh-kumar-singh-166b76317/",
  portfolio: "https://adarshsingh.is-a.dev/",
} as const;

const SUPPORT_CATEGORIES = [
  "General Contact",
  "Bug / Technical Issue",
  "Menu / Price Fix",
  "Feature Suggestion",
] as const;

export const SupportModal: React.FC<SupportModalProps> = ({
  isOpen,
  onClose,
  defaultName = "",
  defaultEmail = "",
  isAuthenticated = false,
  onRequireLogin,
}) => {
  const [name, setName] = useState<string>(defaultName);
  const [email, setEmail] = useState<string>(defaultEmail);
  const [category, setCategory] = useState<string>(SUPPORT_CATEGORIES[0]);
  const [message, setMessage] = useState<string>("");
  const [honeypot, setHoneypot] = useState<string>("");
  const [copiedEmail, setCopiedEmail] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [turnstileToken, setTurnstileToken] = useState<string>("");
  const [turnstileResetCounter, setTurnstileResetCounter] = useState<number>(0);
  const turnstileSiteKey = ((import.meta as any).env?.VITE_TURNSTILE_SITE_KEY || "").trim();
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  if (!isOpen) return null;

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(SUPPORT_LINKS.email);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2200);
    } catch {
      // Fallback ignored safely
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      setFeedback({
        type: "error",
        text: "Please sign in with your registered account before sending a support ticket.",
      });
      return;
    }
    const cleanEmail = email.trim();
    const cleanMsg = message.trim();

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setFeedback({ type: "error", text: "Please enter a valid email address so we can reply." });
      return;
    }

    if (cleanMsg.length < 10) {
      setFeedback({
        type: "error",
        text: "Please share a bit more detail (at least 10 characters).",
      });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);

    try {
      let accessToken = "";
      try {
        const client = getSupabaseClient();
        if (client) {
          const { data: sess } = await client.auth.getSession();
          accessToken = sess?.session?.access_token || "";
        }
      } catch {
        accessToken = "";
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-canteencue-client": "canteencue-web",
      };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }

      const res = await fetch("/support", {
        method: "POST",
        headers,
        body: JSON.stringify({
          name: name.trim() || "Campus Student",
          email: cleanEmail,
          category,
          message: cleanMsg,
          website_hp: honeypot,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setFeedback({
          type: "success",
          text: data.message || "Support ticket sent! Thank you for reaching out.",
        });
        setMessage("");
      } else {
        setFeedback({
          type: "error",
          text:
            data?.error?.message ||
            "Could not deliver support message right now. Feel free to email or message directly above!",
        });
      }
    } catch {
      setFeedback({
        type: "error",
        text: "Network error while sending ticket. Please try emailing or messaging via LinkedIn above.",
      });
    } finally {
      setIsSubmitting(false);
      setTurnstileToken("");
      setTurnstileResetCounter((c) => c + 1);
    }
  };

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="support-modal-title"
    >
      <div
        className="modal-content support-modal-content"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="support-modal-header">
          <div>
            <div className="support-badge-pill">
              <MessageSquareHeart size={13} />
              <span>Support & Direct Contact</span>
            </div>
            <h2 id="support-modal-title" className="support-modal-title">
              Get in Touch
            </h2>
            <p className="support-modal-subtitle">
              Report an issue, suggest menu updates, or connect directly with me.
            </p>
          </div>

          <button
            type="button"
            className="avatar-modal-close-btn"
            onClick={onClose}
            aria-label="Close support dialog"
          >
            <X size={18} />
          </button>
        </div>

        {/* Direct Links & About Strip */}
        <div className="support-direct-card">
          <div className="support-direct-top">
            <div>
              <div className="support-dev-name">{SUPPORT_LINKS.name}</div>
              <div className="support-dev-role">Developer • CanteenCue ITER</div>
            </div>
          </div>

          <div className="support-links-grid">
            <a
              href={SUPPORT_LINKS.linkedin}
              target="_blank"
              rel="noopener noreferrer"
              className="support-link-btn"
            >
              <Briefcase size={15} />
              <span>LinkedIn</span>
              <ExternalLink size={12} className="support-link-ext" />
            </a>

            <a
              href={SUPPORT_LINKS.portfolio}
              target="_blank"
              rel="noopener noreferrer"
              className="support-link-btn"
            >
              <Globe size={15} />
              <span>Portfolio</span>
              <ExternalLink size={12} className="support-link-ext" />
            </a>

            <div className="support-email-group">
              <a
                href={`mailto:${SUPPORT_LINKS.email}?subject=${encodeURIComponent(
                  "CanteenCue ITER Support"
                )}`}
                className="support-link-btn support-email-link"
                title={`Send email to ${SUPPORT_LINKS.email}`}
              >
                <Mail size={15} />
                <span>{SUPPORT_LINKS.email}</span>
              </a>
              <button
                type="button"
                className="support-copy-btn"
                onClick={handleCopyEmail}
                title="Copy email address"
                aria-label="Copy support email"
              >
                {copiedEmail ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </div>

          <div
            style={{
              marginTop: "10px",
              paddingTop: "10px",
              borderTop: "1px solid rgba(255,255,255,0.07)",
              fontSize: "12px",
              color: "var(--muted)",
              lineHeight: 1.6,
            }}
          >
            <strong style={{ color: "var(--text)" }}>Contributors:</strong>{" "}
            <a
              href="https://github.com/adarsh0044321"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--accent)", textDecoration: "none", fontWeight: 500 }}
            >
              Adarsh Kumar Singh (@adarsh0044321)
            </a>
            {" • "}
            <a
              href="https://github.com/viru015"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--accent)", textDecoration: "none", fontWeight: 500 }}
            >
              Ashirvad Kumar Singh (@viru015)
            </a>
            {" • "}
            <a
              href="https://github.com/ujjawalsinghrajput123"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--accent)", textDecoration: "none", fontWeight: 500 }}
            >
              Ujjawal Singh Rajput (@ujjawalsinghrajput123)
            </a>
            {" • "}
            <a
              href="https://github.com/Nayamraj-2K30"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--accent)", textDecoration: "none", fontWeight: 500 }}
            >
              Nayam Raj (@Nayamraj-2K30)
            </a>
            {" • "}
            <a
              href="https://github.com/canteencue-iter"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: "var(--accent)", textDecoration: "none", fontWeight: 500 }}
            >
              CanteenCue ITER (@canteencue-iter)
            </a>
          </div>
        </div>

        {/* Support Form (Authenticated Users Only) */}
        {!isAuthenticated ? (
          <div
            style={{
              marginTop: "14px",
              padding: "20px",
              borderRadius: "16px",
              background: "rgba(255, 255, 255, 0.04)",
              border: "1px solid rgba(245, 158, 11, 0.35)",
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "10px",
            }}
          >
            <div
              style={{
                width: "44px",
                height: "44px",
                borderRadius: "999px",
                background: "rgba(245, 158, 11, 0.16)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#fbbf24",
              }}
            >
              <Lock size={20} />
            </div>
            <div style={{ fontWeight: 700, fontSize: "15px", color: "var(--text)" }}>
              Sign In Required to Send Tickets
            </div>
            <p style={{ margin: 0, fontSize: "13px", lineHeight: 1.5, color: "var(--muted)" }}>
              Guest users cannot submit support tickets. Please sign in with your account so we
              can verify your request and reply safely.
            </p>
            <div style={{ display: "flex", gap: "10px", marginTop: "6px" }}>
              <button type="button" className="support-cancel-btn" onClick={onClose}>
                Close
              </button>
              {onRequireLogin && (
                <button
                  type="button"
                  className="support-submit-btn"
                  onClick={() => {
                    onClose();
                    onRequireLogin();
                  }}
                >
                  Sign In to Submit Ticket
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="support-form">
          {/* Silent honeypot field */}
          <div style={{ display: "none" }} aria-hidden="true">
            <input
              type="text"
              name="website_hp"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
            />
          </div>

          <div className="support-form-row">
            <div className="support-field">
              <label htmlFor="support-name" className="support-label">
                Your Name
              </label>
              <input
                id="support-name"
                type="text"
                className="support-input"
                placeholder="e.g. Rahul Verma"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isSubmitting}
              />
            </div>

            <div className="support-field">
              <label htmlFor="support-email" className="support-label">
                Reply Email
              </label>
              <input
                id="support-email"
                type="email"
                className="support-input"
                placeholder="yourname@gmail.com"
                maxLength={254}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isSubmitting}
              />
            </div>
          </div>

          <div className="support-field">
            <label htmlFor="support-category" className="support-label">
              Topic
            </label>
            <select
              id="support-category"
              className="support-input support-select"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              disabled={isSubmitting}
            >
              {SUPPORT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="support-field">
            <div className="support-label-row">
              <label htmlFor="support-message" className="support-label">
                Message
              </label>
              <span className="support-char-count">{message.length}/2000</span>
            </div>
            <textarea
              id="support-message"
              className="support-input support-textarea"
              rows={4}
              maxLength={2000}
              required
              placeholder="Tell us about a bug, wrong menu price, idea, or anything else..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          {turnstileSiteKey && (
            <TurnstileWidget
              siteKey={turnstileSiteKey}
              onVerify={setTurnstileToken}
              onExpire={() => setTurnstileToken("")}
              resetCounter={turnstileResetCounter}
              theme="dark"
            />
          )}

          {feedback && (
            <div
              className={`support-feedback ${
                feedback.type === "success" ? "support-feedback-success" : "support-feedback-error"
              }`}
              role="alert"
            >
              {feedback.type === "success" ? (
                <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              ) : (
                <AlertCircle size={16} style={{ flexShrink: 0 }} />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          <div className="support-form-actions">
            <button
              type="button"
              className="support-cancel-btn"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Close
            </button>
            <button
              type="submit"
              className="support-submit-btn"
              disabled={isSubmitting || !email.trim() || message.trim().length < 10}
            >
              <Send size={14} />
              <span>{isSubmitting ? "Sending..." : "Send Message"}</span>
            </button>
          </div>
          </form>
        )}
      </div>
    </div>
  );
};
