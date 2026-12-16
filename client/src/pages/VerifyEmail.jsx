import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { verifyEmailToken } from "../api/auth";
import { useAuth } from "../context/AuthContext";

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const { updateUser, user } = useAuth();

  const [status, setStatus] = useState(token ? "verifying" : "error");
  const [error, setError] = useState(token ? "" : "Verification token is missing from the link.");

  useEffect(() => {
    if (!token) return;
    let active = true;

    verifyEmailToken(token)
      .then((res) => {
        if (!active) return;
        setStatus("verified");
        if (user && res?.user) {
          updateUser({ emailVerified: true });
        }
      })
      .catch((err) => {
        if (!active) return;
        setStatus("error");
        setError(err.message || "Invalid or expired verification link.");
      });

    return () => {
      active = false;
    };
    // Only re-run when the token changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="auth-container">
      <div className="auth-card" style={{ textAlign: "center" }}>
        <h1 className="auth-title">
          {status === "verifying"
            ? "Verifying Email..."
            : status === "verified"
            ? "Email Verified"
            : "Verification Failed"}
        </h1>
        <p className="auth-subtitle" style={{ marginTop: "8px" }}>
          {status === "verifying"
            ? "Please wait while we confirm your verification token."
            : status === "verified"
            ? "Your email address has been verified successfully."
            : error}
        </p>

        <div className="auth-footer" style={{ justifyContent: "center", marginTop: "24px" }}>
          <Link to={user ? "/dashboard" : "/login"} className="btn btn-primary">
            {user ? "Go to Dashboard" : "Sign In"}
          </Link>
        </div>
      </div>
    </div>
  );
}
