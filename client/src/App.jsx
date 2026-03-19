import { useAuth } from "./hooks/useAuth";
import LoginPage from "./pages/LoginPage";
import DashboardPage from "./pages/DashboardPage";

export default function App() {
  const { user, loading, logout } = useAuth();

  if (loading) {
    return (
      <div style={styles.center}>
        <p style={{ color: "#666" }}>Loading...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return <DashboardPage user={user} onLogout={logout} />;
}

const styles = {
  center: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: "100vh",
  },
};
