"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api, setToken, type ApiError } from "@/lib/api";

interface AuthResponse {
  accessToken: string;
  orgId: string;
  role: string;
}

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [orgs, setOrgs] = useState<Array<{ orgId: string; orgName: string }>>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(orgId?: string) {
    setBusy(true);
    setError("");
    try {
      const body =
        mode === "login"
          ? { email, password, ...(orgId ? { orgId } : {}) }
          : { email, password, name, orgName };
      const path = mode === "login" ? "/auth/login" : "/auth/register-org";
      const res = await api<AuthResponse>(path, { method: "POST", body: JSON.stringify(body) });
      setToken(res.accessToken);
      router.push("/projects");
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "ORG_SELECTION_REQUIRED") {
        const d = err.details as { orgs?: Array<{ orgId: string; orgName: string }> } | undefined;
        setOrgs(d?.orgs ?? []);
        setError("You belong to several organizations — choose one.");
      } else {
        setError(err.message || "Something went wrong");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6">
          <div className="text-2xl font-bold tracking-tight">Nirman One</div>
          <div className="text-sm text-stone-500 mt-1">
            Projects · Orders · Stock · Accounts · Expense — one ledger of truth.
          </div>
        </div>
        <div className="bg-white rounded-xl border border-stone-200 p-5 border-l-4 border-l-amber-400">
          <div className="flex gap-2 mb-4">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                onClick={() => { setMode(m); setError(""); setOrgs([]); }}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
                  mode === m ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600"
                }`}
              >
                {m === "login" ? "Sign in" : "New company"}
              </button>
            ))}
          </div>
          <div className="space-y-3">
            {mode === "register" && (
              <>
                <input className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm" placeholder="Company name"
                  value={orgName} onChange={(e) => setOrgName(e.target.value)} />
                <input className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm" placeholder="Your name"
                  value={name} onChange={(e) => setName(e.target.value)} />
              </>
            )}
            <input className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm" placeholder="Email" type="email"
              value={email} onChange={(e) => setEmail(e.target.value)} />
            <input className="w-full border border-stone-300 rounded-lg px-3 py-2 text-sm" placeholder="Password (10+ characters)" type="password"
              value={password} onChange={(e) => setPassword(e.target.value)} />
            {error && <p className="text-sm text-red-600">{error}</p>}
            {orgs.length > 0 && (
              <div className="space-y-2">
                {orgs.map((o) => (
                  <button key={o.orgId} onClick={() => submit(o.orgId)}
                    className="w-full text-left border border-stone-300 rounded-lg px-3 py-2 text-sm hover:bg-stone-50">
                    {o.orgName}
                  </button>
                ))}
              </div>
            )}
            <button onClick={() => submit()} disabled={busy}
              className="w-full bg-stone-900 text-white rounded-lg py-2.5 text-sm font-medium disabled:opacity-50">
              {busy ? "Working…" : mode === "login" ? "Sign in" : "Create company"}
            </button>
          </div>
        </div>
        <p className="text-xs text-stone-400 mt-4">
          API: set NEXT_PUBLIC_API_URL if not on localhost:4000.
        </p>
      </div>
    </main>
  );
}
