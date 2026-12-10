"use client";

export default function LogoutButton({ lang, label }: { lang: string; label: string }) {
  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = `/${lang}`;
  }
  return (
    <button type="button" className="link-button" onClick={logout}>
      {label}
    </button>
  );
}
