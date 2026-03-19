import { useState, useEffect } from "react";

export function useAuth() {
  const [user, setUser] = useState(undefined); // undefined = loading, null = not authed
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setUser(data?.user ?? null))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  function logout() {
    fetch("/api/auth/logout", { method: "POST", credentials: "include" }).then(
      () => setUser(null)
    );
  }

  return { user, loading, logout };
}
