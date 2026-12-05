import React, { useState } from "react";
import { KeyRound, Eye, EyeOff, CheckCircle2, AlertCircle, X } from "lucide-react";
import { updateUserPassword } from "../services/authService";

interface ResetPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ResetPasswordModal: React.FC<ResetPasswordModalProps> = ({ isOpen, onClose }) => {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setFeedback({ type: "error", text: "Password must be at least 8 characters long." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setFeedback({ type: "error", text: "Passwords do not match. Please verify both fields." });
      return;
    }

    setIsSaving(true);
    setFeedback(null);
    const res = await updateUserPassword(newPassword);
    setIsSaving(false);

    if (res.success) {
      setFeedback({ type: "success", text: res.message });
      setNewPassword("");
      setConfirmPassword("");
      setTimeout(() => {
        onClose();
      }, 1200);
    } else {
      setFeedback({ type: "error", text: res.message });
    }
  };

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-password-modal-title"
    >
      <div
        className="modal-content support-modal-content"
        style={{ maxWidth: "440px" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="support-modal-header">
          <div>
            <div className="support-badge-pill">
              <KeyRound size={13} />
              <span>Account Recovery</span>
            </div>
            <h2 id="reset-password-modal-title" className="support-modal-title">
              Set a New Password
            </h2>
            <p className="support-modal-subtitle">
              Choose a strong password (at least 8 characters) to complete your password reset.
            </p>
          </div>
          <button
            type="button"
            className="avatar-modal-close-btn"
            onClick={onClose}
            aria-label="Close password reset dialog"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="support-form">
          <div className="support-field">
            <label htmlFor="reset-new-password" className="support-label">
              New Password
            </label>
            <div style={{ position: "relative" }}>
              <input
                id="reset-new-password"
                type={showPass ? "text" : "password"}
                className="support-input"
                style={{ paddingRight: "40px" }}
                placeholder="At least 8 characters"
                minLength={8}
                maxLength={128}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                disabled={isSaving}
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowPass(!showPass)}
                style={{
                  position: "absolute",
                  right: "10px",
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: "transparent",
                  border: "none",
                  color: "#94a3b8",
                  cursor: "pointer",
                }}
                aria-label={showPass ? "Hide password" : "Show password"}
              >
                {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="support-field">
            <label htmlFor="reset-confirm-password" className="support-label">
              Confirm New Password
            </label>
            <input
              id="reset-confirm-password"
              type={showPass ? "text" : "password"}
              className="support-input"
              placeholder="Re-enter password"
              minLength={8}
              maxLength={128}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              disabled={isSaving}
            />
          </div>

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
              disabled={isSaving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="support-submit-btn"
              disabled={isSaving || newPassword.length < 8 || newPassword !== confirmPassword}
            >
              <span>{isSaving ? "Saving..." : "Update Password"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
