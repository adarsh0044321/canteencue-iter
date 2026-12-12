import React, { useState } from "react";
import {
  AiConfig,
  AiProvider,
  ADAPTION_DEFAULT_MODEL,
  ADAPTION_MODELS,
  GEMINI_DEFAULT_MODEL,
  GEMINI_CUSTOM_MODELS,
  testAiConnection,
  validateGeminiCustomApiKey,
  YOUTUBE_TUTORIAL_URL,
} from "../services/aiService";
import {
  X,
  Sparkles,
  Key,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Cpu,
  Zap,
  Activity,
  Lock,
  RefreshCw,
  Play,
  ExternalLink,
  SlidersHorizontal,
} from "lucide-react";

interface ApiConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialConfig: AiConfig;
  onConfigSaved: (config: AiConfig) => void;
}

const GEMINI_MODEL_LABELS: Record<(typeof GEMINI_CUSTOM_MODELS)[number], string> = {
  "gemini-3.5-flash-lite": "gemini-3.5-flash-lite (Recommended: Fast & Active)",
  "gemini-3.1-flash-lite": "gemini-3.1-flash-lite (High-Throughput Lite)",
  "gemini-3.8-flash": "gemini-3.8-flash (Latest Flash Model)",
  "gemini-3.6-flash": "gemini-3.6-flash (Stable Flash)",
};

export const ApiConfigModal: React.FC<ApiConfigModalProps> = ({
  isOpen,
  onClose,
  initialConfig,
  onConfigSaved,
}) => {
  const [aiConfig, setAiConfig] = useState(initialConfig);
  const [showKey, setShowKey] = useState<boolean>(false);
  const [isAiTesting, setIsAiTesting] = useState<boolean>(false);
  const [aiTestResult, setAiTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const [diagnosticHistory, setDiagnosticHistory] = useState<Array<{
    id: string;
    timestamp: string;
    type: "AI";
    status: "success" | "error";
    latencyMs: number;
    message: string;
  }>>(() => {
    try {
      const raw = sessionStorage.getItem("campuscue_diag_history");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const recordDiagnostic = (log: {
    id: string;
    timestamp: string;
    type: "AI";
    status: "success" | "error";
    latencyMs: number;
    message: string;
  }) => {
    setDiagnosticHistory((prev) => {
      const updated = [log, ...prev].slice(0, 8);
      try {
        sessionStorage.setItem("campuscue_diag_history", JSON.stringify(updated));
      } catch {}
      return updated;
    });
  };

  if (!isOpen) return null;

  const isCustomGemini = aiConfig.provider === "gemini";
  const hasExistingVaultSecret = Boolean(aiConfig.hasStoredSecret);
  const keyValidation = isCustomGemini
    ? validateGeminiCustomApiKey(aiConfig.apiKey)
    : { isValid: true, cleaned: "" };
  const canUseGeminiConfig = !isCustomGemini || keyValidation.isValid || hasExistingVaultSecret;

  const handleProviderChange = (provider: AiProvider) => {
    if (provider === "system") {
      setAiConfig((prev) => ({
        ...prev,
        provider: "system",
        model: ADAPTION_MODELS.includes(prev.model as any) ? prev.model : ADAPTION_DEFAULT_MODEL,
        apiKey: "",
      }));
    } else if (provider === "gemini") {
      setAiConfig((prev) => ({
        ...prev,
        provider: "gemini",
        model: GEMINI_CUSTOM_MODELS.includes(prev.model as any) ? prev.model : GEMINI_DEFAULT_MODEL,
        apiKey: prev.provider === "gemini" ? prev.apiKey : "",
      }));
    } else {
      setAiConfig((prev) => ({
        ...prev,
        provider: "builtin",
        model: "built-in-neural",
        apiKey: "",
      }));
    }
    setAiTestResult(null);
  };

  const handleAiTest = async () => {
    setIsAiTesting(true);
    setAiTestResult(null);
    const start = performance.now();
    try {
      const result = await testAiConnection(aiConfig);
      const latencyMs = Math.round(performance.now() - start);
      setAiTestResult(result);
      recordDiagnostic({
        id: `ai_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        type: "AI",
        status: result.success ? "success" : "error",
        latencyMs,
        message: result.message,
      });
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - start);
      const msg = err?.message || "Failed to reach AI provider";
      setAiTestResult({
        success: false,
        message: msg,
      });
      recordDiagnostic({
        id: `ai_${Date.now()}`,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        type: "AI",
        status: "error",
        latencyMs,
        message: msg,
      });
    } finally {
      setIsAiTesting(false);
    }
  };

  const handleSaveAll = () => {
    if (aiConfig.provider === "gemini") {
      if (!aiConfig.apiKey.trim() && hasExistingVaultSecret) {
        onConfigSaved({ ...aiConfig, apiKey: "", hasStoredSecret: true });
      } else {
        const check = validateGeminiCustomApiKey(aiConfig.apiKey);
        if (!check.isValid) {
          setAiTestResult({
            success: false,
            message: check.reason || "Please enter a valid Google AI Studio API key (AIza... or AQ....).",
          });
          return;
        }
        onConfigSaved({ ...aiConfig, apiKey: check.cleaned, hasStoredSecret: true });
      }
    } else {
      onConfigSaved(aiConfig);
    }
    onClose();
  };

  const handleRevertToSystemSettings = () => {
    const systemConfig: AiConfig = {
      provider: "system",
      apiKey: "",
      model: ADAPTION_DEFAULT_MODEL,
      enableMemory: aiConfig.enableMemory,
    };
    setAiConfig(systemConfig);
    setAiTestResult(null);
  };

  const handleResetToDefault = () => {
    const defaultConfig: AiConfig = {
      provider: "system",
      apiKey: "",
      model: ADAPTION_DEFAULT_MODEL,
      enableMemory: true,
    };
    setAiConfig(defaultConfig);
    onConfigSaved(defaultConfig);
    setAiTestResult({
      success: true,
      message: "Reset to System Settings (Default).",
    });
  };

  return (
    <div
      className="modal-overlay"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Configuration Modal"
    >
      <div
        className="modal-content"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "680px", maxHeight: "90vh", overflowY: "auto" }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "16px",
            borderBottom: "1px solid rgba(255, 255, 255, 0.1)",
            paddingBottom: "14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                background: "linear-gradient(135deg, rgba(20, 184, 166, 0.3) 0%, rgba(13, 148, 136, 0.4) 100%)",
                border: "1px solid rgba(20, 184, 166, 0.5)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#2dd4bf",
              }}
            >
              <Sparkles size={18} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: "19px", fontWeight: 600, color: "#ffffff", letterSpacing: "-0.01em" }}>
                AI &amp; Decision Settings
              </h2>
              <p style={{ margin: "2px 0 0", fontSize: "12px", color: "var(--muted)" }}>
                System Settings enabled by default • Optional personal Gemini API key
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close Configuration"
          >
            <X size={18} />
          </button>
        </div>

        {/* Status Banner */}
        <div
          style={{
            marginBottom: "18px",
            padding: "12px 16px",
            borderRadius: "14px",
            background: isCustomGemini
              ? "linear-gradient(135deg, rgba(20, 184, 166, 0.14) 0%, rgba(13, 148, 136, 0.08) 100%)"
              : "linear-gradient(135deg, rgba(59, 130, 246, 0.14) 0%, rgba(37, 99, 235, 0.08) 100%)",
            border: isCustomGemini
              ? "1px solid rgba(45, 212, 191, 0.4)"
              : "1px solid rgba(59, 130, 246, 0.35)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "10px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            {isCustomGemini ? (
              <ShieldCheck size={18} color="#2dd4bf" />
            ) : (
              <SlidersHorizontal size={18} color="#60a5fa" />
            )}
            <div>
              <div style={{ fontSize: "13px", fontWeight: 600, color: "#ffffff" }}>
                {aiConfig.provider === "gemini"
                  ? "Personal Gemini API Key Active"
                  : aiConfig.provider === "builtin"
                  ? "Built-in Engine Active"
                  : "System Settings Active"}
              </div>
              <div style={{ fontSize: "11px", color: "#cbd5e1", lineHeight: 1.4 }}>
                {aiConfig.provider === "gemini"
                  ? "Using your personal Google AI Studio key sealed in a protected HttpOnly vault."
                  : aiConfig.provider === "builtin"
                  ? "Instant offline canteen menu recommendations with zero external requests."
                  : "Ready out of the box. You can switch to your own API key anytime."}
              </div>
            </div>
          </div>
          <a
            href={YOUTUBE_TUTORIAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              background: "#ef4444",
              color: "#ffffff",
              padding: "6px 12px",
              borderRadius: "8px",
              fontSize: "11px",
              fontWeight: 600,
              textDecoration: "none",
              whiteSpace: "nowrap",
            }}
          >
            <Play size={12} fill="#ffffff" />
            <span>Video Guide</span>
            <ExternalLink size={11} />
          </a>
        </div>

        {/* Engine Selection Cards */}
        <div style={{ marginBottom: "20px" }}>
          <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, color: "#cbd5e1", marginBottom: "10px" }}>
            Choose AI Mode
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px" }}>
            {/* System Settings Card */}
            <div
              onClick={() => handleProviderChange("system")}
              style={{
                padding: "12px",
                borderRadius: "12px",
                border: aiConfig.provider === "system" ? "1.5px solid #2dd4bf" : "1px solid rgba(255, 255, 255, 0.12)",
                background: aiConfig.provider === "system"
                  ? "linear-gradient(135deg, rgba(20, 184, 166, 0.18) 0%, rgba(13, 148, 136, 0.1) 100%)"
                  : "rgba(255, 255, 255, 0.04)",
                cursor: "pointer",
                transition: "all 0.2s ease",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
                <SlidersHorizontal size={16} color={aiConfig.provider === "system" ? "#2dd4bf" : "#94a3b8"} />
                <span style={{ fontSize: "13.5px", fontWeight: 600, color: aiConfig.provider === "system" ? "#ffffff" : "#cbd5e1" }}>
                  System Settings
                </span>
              </div>
              <p style={{ margin: 0, fontSize: "11px", color: "#94a3b8", lineHeight: 1.4 }}>
                Default smart food assistant. Works automatically with zero setup.
              </p>
            </div>

            {/* Personal Gemini Key Card */}
            <div
              onClick={() => handleProviderChange("gemini")}
              style={{
                padding: "12px",
                borderRadius: "12px",
                border: aiConfig.provider === "gemini" ? "1.5px solid #2dd4bf" : "1px solid rgba(255, 255, 255, 0.12)",
                background: aiConfig.provider === "gemini"
                  ? "linear-gradient(135deg, rgba(20, 184, 166, 0.18) 0%, rgba(13, 148, 136, 0.1) 100%)"
                  : "rgba(255, 255, 255, 0.04)",
                cursor: "pointer",
                transition: "all 0.2s ease",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
                <Zap size={16} color={aiConfig.provider === "gemini" ? "#2dd4bf" : "#94a3b8"} />
                <span style={{ fontSize: "13.5px", fontWeight: 600, color: aiConfig.provider === "gemini" ? "#ffffff" : "#cbd5e1" }}>
                  Use Own API Key
                </span>
              </div>
              <p style={{ margin: 0, fontSize: "11px", color: "#94a3b8", lineHeight: 1.4 }}>
                Use your own Google AI Studio Gemini API key instead.
              </p>
            </div>

            {/* Built-in Engine Card */}
            <div
              onClick={() => handleProviderChange("builtin")}
              style={{
                padding: "12px",
                borderRadius: "12px",
                border: aiConfig.provider === "builtin" ? "1.5px solid #2dd4bf" : "1px solid rgba(255, 255, 255, 0.12)",
                background: aiConfig.provider === "builtin"
                  ? "linear-gradient(135deg, rgba(20, 184, 166, 0.18) 0%, rgba(13, 148, 136, 0.1) 100%)"
                  : "rgba(255, 255, 255, 0.04)",
                cursor: "pointer",
                transition: "all 0.2s ease",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
                <Cpu size={16} color={aiConfig.provider === "builtin" ? "#2dd4bf" : "#94a3b8"} />
                <span style={{ fontSize: "13.5px", fontWeight: 600, color: aiConfig.provider === "builtin" ? "#ffffff" : "#cbd5e1" }}>
                  Built-in Engine
                </span>
              </div>
              <p style={{ margin: 0, fontSize: "11px", color: "#94a3b8", lineHeight: 1.4 }}>
                Offline, instant canteen menu decisions whenever applicable.
              </p>
            </div>
          </div>
        </div>

        {/* System Settings Active View (No model selector clutter) */}
        {aiConfig.provider === "system" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "18px" }}>
            <div
              style={{
                background: "rgba(20, 184, 166, 0.08)",
                border: "1px solid rgba(20, 184, 166, 0.3)",
                borderRadius: "14px",
                padding: "14px 16px",
                display: "flex",
                flexDirection: "column",
                gap: "12px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Lock size={16} color="#2dd4bf" />
                  <span style={{ fontSize: "13px", fontWeight: 600, color: "#ffffff" }}>
                    System Configuration
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      padding: "2px 8px",
                      borderRadius: "999px",
                      background: "rgba(16, 185, 129, 0.2)",
                      border: "1px solid rgba(16, 185, 129, 0.4)",
                      color: "#6ee7b7",
                      fontWeight: 600,
                    }}
                  >
                    ● Active
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleProviderChange("gemini")}
                  style={{
                    background: "rgba(255, 255, 255, 0.1)",
                    border: "1px solid rgba(255, 255, 255, 0.2)",
                    borderRadius: "8px",
                    color: "#ffffff",
                    fontSize: "12px",
                    fontWeight: 500,
                    padding: "6px 14px",
                    cursor: "pointer",
                  }}
                >
                  Use Personal Gemini Key
                </button>
              </div>

              <div
                style={{
                  padding: "9px 14px",
                  background: "rgba(0, 0, 0, 0.4)",
                  borderRadius: "10px",
                  border: "1px solid rgba(255, 255, 255, 0.1)",
                  fontSize: "13px",
                  letterSpacing: "0.2em",
                  color: "#94a3b8",
                  fontFamily: "monospace",
                  userSelect: "none",
                }}
              >
                ●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●●
              </div>

              <p style={{ margin: 0, fontSize: "11.5px", color: "#94a3b8", lineHeight: 1.45 }}>
                System Settings is enabled by default and securely managed server-side. If you prefer to use your own Google AI Studio key instead, click &quot;Use Personal Gemini Key&quot;.
              </p>

              {/* Video Guide Prompt */}
              <div
                style={{
                  padding: "10px 14px",
                  background: "rgba(239, 68, 68, 0.08)",
                  border: "1px solid rgba(239, 68, 68, 0.25)",
                  borderRadius: "10px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Play size={14} color="#ef4444" fill="#ef4444" />
                  <span style={{ fontSize: "11.5px", color: "#e2e8f0" }}>
                    Want to add your own API key? Watch here how:
                  </span>
                </div>
                <a
                  href={YOUTUBE_TUTORIAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    color: "#f87171",
                    fontSize: "11px",
                    fontWeight: 600,
                    textDecoration: "underline",
                    whiteSpace: "nowrap",
                  }}
                >
                  <span>Watch Video Guide</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Personal Google AI Studio Key Configuration */}
        {aiConfig.provider === "gemini" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px", marginBottom: "18px" }}>
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                border: "1px solid rgba(255, 255, 255, 0.12)",
                borderRadius: "14px",
                padding: "14px 16px",
                display: "flex",
                flexDirection: "column",
                gap: "10px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                <label style={{ fontSize: "12.5px", fontWeight: 600, color: "#cbd5e1", display: "flex", alignItems: "center", gap: "6px" }}>
                  <Key size={14} color="#2dd4bf" />
                  <span>Your Personal Google Gemini API Key</span>
                </label>
                <button
                  type="button"
                  onClick={handleRevertToSystemSettings}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#2dd4bf",
                    fontSize: "11.5px",
                    fontWeight: 500,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                >
                  <RefreshCw size={12} />
                  Back to System Settings
                </button>
              </div>

              <div style={{ position: "relative" }}>
                <input
                  type={showKey ? "text" : "password"}
                  value={aiConfig.apiKey}
                  maxLength={200}
                  onChange={(e) => {
                    setAiConfig({ ...aiConfig, apiKey: e.target.value });
                    setAiTestResult(null);
                  }}
                  placeholder={
                    hasExistingVaultSecret
                      ? "Sealed in protected HttpOnly vault (paste new key to replace)"
                      : "Paste your Google AI Studio key (AIzaSy... or AQ....)"
                  }
                  style={{
                    width: "100%",
                    padding: "10px 40px 10px 14px",
                    background: "rgba(0, 0, 0, 0.4)",
                    border: "1px solid rgba(255, 255, 255, 0.16)",
                    borderRadius: "12px",
                    color: "#ffffff",
                    fontSize: "13px",
                    fontFamily: "inherit",
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowKey(!showKey)}
                  style={{
                    position: "absolute",
                    right: "10px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "transparent",
                    border: "none",
                    color: "#94a3b8",
                    cursor: "pointer",
                    padding: "4px",
                  }}
                  title={showKey ? "Hide key" : "Show key"}
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>

              {aiConfig.apiKey.trim().length > 0 && !keyValidation.isValid && (
                <div style={{ fontSize: "11.5px", color: "#fca5a5", display: "flex", alignItems: "center", gap: "6px" }}>
                  <AlertCircle size={13} />
                  <span>{keyValidation.reason}</span>
                </div>
              )}

              <div
                style={{
                  padding: "10px 14px",
                  background: "rgba(239, 68, 68, 0.08)",
                  border: "1px solid rgba(239, 68, 68, 0.25)",
                  borderRadius: "10px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "8px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Play size={14} color="#ef4444" fill="#ef4444" />
                  <span style={{ fontSize: "11.5px", color: "#e2e8f0" }}>
                    Want to add your own API key? Watch here how:
                  </span>
                </div>
                <a
                  href={YOUTUBE_TUTORIAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    color: "#f87171",
                    fontSize: "11px",
                    fontWeight: 600,
                    textDecoration: "underline",
                    whiteSpace: "nowrap",
                  }}
                >
                  <span>Watch Video Guide</span>
                  <ExternalLink size={11} />
                </a>
              </div>

              <p style={{ margin: 0, fontSize: "11px", color: "#94a3b8", lineHeight: 1.45 }}>
                🔒 When entered, your personal key stays in memory while sent over HTTPS to the /gemini proxy and sealed into a protected HttpOnly cookie vault — it is never written to browser localStorage or Supabase profile metadata.
              </p>
            </div>

            <div>
              <label style={{ display: "block", fontSize: "12.5px", fontWeight: 600, color: "#cbd5e1", marginBottom: "6px" }}>
                Gemini Model
              </label>
              <select
                value={GEMINI_CUSTOM_MODELS.includes(aiConfig.model as any) ? aiConfig.model : GEMINI_DEFAULT_MODEL}
                onChange={(e) => {
                  setAiConfig({ ...aiConfig, model: e.target.value });
                  setAiTestResult(null);
                }}
                style={{
                  width: "100%",
                  padding: "9px 14px",
                  background: "#161c18",
                  border: "1px solid rgba(255, 255, 255, 0.16)",
                  borderRadius: "12px",
                  color: "#ffffff",
                  fontSize: "13px",
                  fontFamily: "inherit",
                  outline: "none",
                  cursor: "pointer",
                }}
              >
                {GEMINI_CUSTOM_MODELS.map((modelId) => (
                  <option key={modelId} value={modelId}>
                    {GEMINI_MODEL_LABELS[modelId]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* AI Test Status */}
        {aiTestResult && (
          <div
            style={{
              padding: "10px 14px",
              borderRadius: "10px",
              marginBottom: "16px",
              display: "flex",
              alignItems: "flex-start",
              gap: "10px",
              background: aiTestResult.success ? "rgba(16, 185, 129, 0.14)" : "rgba(239, 68, 68, 0.14)",
              border: `1px solid ${aiTestResult.success ? "rgba(16, 185, 129, 0.35)" : "rgba(239, 68, 68, 0.35)"}`,
              fontSize: "12.5px",
              color: aiTestResult.success ? "#6ee7b7" : "#fca5a5",
            }}
          >
            {aiTestResult.success ? (
              <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
            ) : (
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
            )}
            <div>
              <div style={{ fontWeight: 600 }}>{aiTestResult.success ? "AI Verified" : "Verification Notice"}</div>
              <div style={{ marginTop: "2px", opacity: 0.9 }}>{aiTestResult.message}</div>
            </div>
          </div>
        )}

        {/* Diagnostic History & Ping Latency Log */}
        <div
          style={{
            marginTop: "16px",
            marginBottom: "16px",
            padding: "12px 14px",
            background: "rgba(0, 0, 0, 0.4)",
            borderRadius: "12px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "8px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 600, color: "#e2e8f0" }}>
              <Activity size={14} color="#2dd4bf" />
              <span>Connection Diagnostics &amp; Latency History</span>
            </div>
            {diagnosticHistory.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDiagnosticHistory([]);
                  try {
                    sessionStorage.removeItem("campuscue_diag_history");
                  } catch {}
                }}
                style={{
                  background: "none",
                  border: "none",
                  color: "rgba(255, 255, 255, 0.4)",
                  fontSize: "11px",
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                Clear Log
              </button>
            )}
          </div>

          {diagnosticHistory.length === 0 ? (
            <div style={{ fontSize: "11.5px", color: "rgba(255, 255, 255, 0.35)", fontStyle: "italic" }}>
              Click &quot;Test AI Connection&quot; below to benchmark live connection latency.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {diagnosticHistory.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "6px 10px",
                    borderRadius: "6px",
                    background: "rgba(255, 255, 255, 0.03)",
                    border: "1px solid rgba(255, 255, 255, 0.05)",
                    fontSize: "11.5px",
                    fontFamily: 'var(--font-mono, "JetBrains Mono", monospace)',
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span
                      style={{
                        width: "6px",
                        height: "6px",
                        borderRadius: "50%",
                        background: item.status === "success" ? "#34d399" : "#f87171",
                      }}
                    />
                    <span style={{ color: "#ffffff", fontWeight: 500 }}>{item.type}</span>
                    <span style={{ color: "rgba(255, 255, 255, 0.45)", fontSize: "10.5px" }}>{item.timestamp}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <span style={{ color: item.latencyMs < 400 ? "#34d399" : "#fbbf24" }}>
                      {item.latencyMs}ms
                    </span>
                    <span
                      style={{
                        color: item.status === "success" ? "#34d399" : "#f87171",
                        fontSize: "10px",
                        textTransform: "uppercase",
                        fontWeight: 600,
                      }}
                    >
                      {item.status === "success" ? "PASS" : "FAIL"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Global Security Notice */}
        <div
          style={{
            background: "rgba(255, 255, 255, 0.03)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: "12px",
            padding: "10px 14px",
            marginBottom: "18px",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            fontSize: "12px",
            color: "#94a3b8",
          }}
        >
          <ShieldCheck size={16} color="#2dd4bf" style={{ flexShrink: 0 }} />
          <span>
            System AI credentials remain server-side only. Personal Gemini keys entered here are kept only in active memory, sealed into an HttpOnly proxy cookie over HTTPS, and never stored in plaintext in localStorage or account metadata.
          </span>
        </div>

        {/* Modal Actions */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <div>
            {aiConfig.provider !== "builtin" && (
              <button
                type="button"
                className="chip"
                onClick={handleAiTest}
                disabled={isAiTesting || !canUseGeminiConfig}
                style={{ padding: "8px 16px", fontSize: "13px" }}
              >
                {isAiTesting ? "Testing AI..." : "Test AI Connection"}
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              type="button"
              className="chip"
              onClick={handleResetToDefault}
              style={{ padding: "8px 16px", fontSize: "13px" }}
            >
              Reset to System Settings
            </button>
            <button
              type="button"
              className="chip"
              onClick={onClose}
              style={{ padding: "8px 16px", fontSize: "13px" }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={!canUseGeminiConfig}
              style={{
                background: !canUseGeminiConfig ? "#334155" : "#2dd4bf",
                color: !canUseGeminiConfig ? "#94a3b8" : "#000000",
                border: "none",
                borderRadius: "999px",
                padding: "8px 22px",
                fontSize: "13px",
                fontWeight: 600,
                cursor: !canUseGeminiConfig ? "not-allowed" : "pointer",
              }}
            >
              Save &amp; Sync Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
