import { Wordmark } from "@/components/shell/parts";
import "./portal.css";

/** A sign-in or sign-up page: one small card. The pill says whose it is; the public chooser has none. */
export function PortalAuth({ children, label = "Brand portal" }: { children: React.ReactNode; label?: string | null }) {
  return (
    <div className="pt-auth">
      <div className="pt-auth-card">
        <div className="row between"><Wordmark href="/" />{label && <span className="pill" style={{ height: 22 }}>{label}</span>}</div>
        {children}
      </div>
      <span className="xs i4">© 2026 Kaviar</span>
    </div>
  );
}
