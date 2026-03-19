import { useState } from "react";

export default function DashboardPage({ user, onLogout }) {
  const [driveTest, setDriveTest] = useState(null);
  const [driveLoading, setDriveLoading] = useState(false);

  async function testDriveAccess() {
    setDriveLoading(true);
    setDriveTest(null);
    try {
      const res = await fetch("/api/auth/drive-test", {
        credentials: "include",
      });
      const data = await res.json();
      setDriveTest({ ok: res.ok, data });
    } catch (err) {
      setDriveTest({ ok: false, data: { error: err.message } });
    } finally {
      setDriveLoading(false);
    }
  }

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        {/* Header */}
        <div style={styles.header}>
          <h1 style={styles.logo}>DocFlow</h1>
          <button onClick={onLogout} style={styles.logoutBtn}>
            Logout
          </button>
        </div>

        {/* User card */}
        <div style={styles.card}>
          <h2 style={styles.sectionTitle}>Authenticated User</h2>
          <div style={styles.userRow}>
            {user.avatar_url && (
              <img
                src={user.avatar_url}
                alt="avatar"
                style={styles.avatar}
                referrerPolicy="no-referrer"
              />
            )}
            <div>
              <p style={styles.userName}>{user.name || "—"}</p>
              <p style={styles.userEmail}>{user.email}</p>
              <p style={styles.userId}>ID: {user.id}</p>
            </div>
          </div>
        </div>

        {/* Drive access test */}
        <div style={styles.card}>
          <h2 style={styles.sectionTitle}>Drive Access Test</h2>
          <p style={styles.description}>
            Tests whether the app can list files it created via the{" "}
            <code>drive.file</code> scope. Should only see DocFlow files — not
            your personal Drive.
          </p>
          <button
            onClick={testDriveAccess}
            disabled={driveLoading}
            style={styles.testBtn}
          >
            {driveLoading ? "Testing..." : "Run Drive Test"}
          </button>

          {driveTest && (
            <div
              style={{
                ...styles.result,
                borderColor: driveTest.ok ? "#22c55e" : "#ef4444",
                background: driveTest.ok ? "#f0fdf4" : "#fef2f2",
              }}
            >
              <p
                style={{
                  fontWeight: "600",
                  color: driveTest.ok ? "#16a34a" : "#dc2626",
                  marginBottom: "8px",
                }}
              >
                {driveTest.ok ? "✓ Success" : "✗ Failed"}
              </p>
              <pre style={styles.json}>
                {JSON.stringify(driveTest.data, null, 2)}
              </pre>
            </div>
          )}
        </div>

        {/* Session debug */}
        <div style={styles.card}>
          <h2 style={styles.sectionTitle}>Session Info</h2>
          <pre style={styles.json}>{JSON.stringify(user, null, 2)}</pre>
        </div>
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "#f5f5f5",
    padding: "24px 16px",
  },
  container: {
    maxWidth: "640px",
    margin: "0 auto",
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "0 4px",
  },
  logo: {
    fontSize: "22px",
    fontWeight: "700",
    letterSpacing: "-0.5px",
  },
  logoutBtn: {
    padding: "8px 16px",
    background: "#fff",
    border: "1px solid #ddd",
    borderRadius: "8px",
    fontSize: "14px",
    color: "#555",
  },
  card: {
    background: "#fff",
    borderRadius: "12px",
    padding: "24px",
    boxShadow: "0 1px 8px rgba(0,0,0,0.06)",
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  sectionTitle: {
    fontSize: "15px",
    fontWeight: "600",
    color: "#1a1a1a",
  },
  userRow: {
    display: "flex",
    alignItems: "center",
    gap: "16px",
  },
  avatar: {
    width: "52px",
    height: "52px",
    borderRadius: "50%",
    flexShrink: 0,
  },
  userName: {
    fontSize: "16px",
    fontWeight: "600",
  },
  userEmail: {
    fontSize: "14px",
    color: "#555",
    marginTop: "2px",
  },
  userId: {
    fontSize: "11px",
    color: "#aaa",
    marginTop: "4px",
    fontFamily: "monospace",
  },
  description: {
    fontSize: "13px",
    color: "#666",
    lineHeight: "1.5",
  },
  testBtn: {
    padding: "10px 20px",
    background: "#1a1a1a",
    color: "#fff",
    border: "none",
    borderRadius: "8px",
    fontSize: "14px",
    fontWeight: "500",
    alignSelf: "flex-start",
  },
  result: {
    border: "1px solid",
    borderRadius: "8px",
    padding: "16px",
    marginTop: "4px",
  },
  json: {
    fontSize: "12px",
    fontFamily: "monospace",
    color: "#333",
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
    lineHeight: "1.5",
  },
};
